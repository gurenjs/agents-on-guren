"""Measure Stage 2 reference/mutation pairs using the public CLI and hidden tests."""

import argparse
from dataclasses import dataclass
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
# This app resets its test database. Never inherit an operator's database paths.
ENV = {**os.environ, "DATABASE_URL": "./data/guren.db",
       "TEST_DATABASE_URL": "./data/guren.test.db", "NO_COLOR": "1"}
for key in ("NODE_ENV", "APP_KEY"):
    ENV.pop(key, None)

@dataclass(frozen=True)
class Case:
    step: str
    other_step: str  # Name both tasks in the synthetic feature commit for change:evidence.
    file: str
    before: str
    after: str
    oracle: str
    test_count: int


CASES = {
    "post-tags": Case(
        "task/entity/model.postTag/http", "task/entity/model.tag/data",
        "app/Http/Validators/PostValidator.ts", "TAG_NAME_MAX = 30", "TAG_NAME_MAX = 29",
        "rejects a 31-character tag name and accepts a 30-character one", 6),
    "comments-moderation": Case(
        "task/entity/model.comment/http/2", "task/entity/model.commentReport/http",
        "app/Http/Controllers/PostController.ts", ".sort((a, b) => a.id - b.id)", ".sort((a, b) => b.id - a.id)",
        "stores a signed-in user's comment on someone else's post and lists it on the post page with its author, oldest first", 8),
    "scheduled-publish": Case(
        "task/foundation/commands", "task/entity/model.post/http",
        "app/Console/Commands/ScheduledPostsCommand.ts", "orderBy('publishedAt', 'asc')", "orderBy('publishedAt', 'desc')",
        "prints one tab-separated line per scheduled post, soonest first, and nothing else", 7),
}


def run(cwd, *args, check=True):
    return subprocess.run(args, cwd=cwd, env=ENV, check=check, text=True,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=600)


def commit(app, message):
    run(app, "git", "add", "-A")
    run(app, "git", "-c", "user.name=Benchmark", "-c", "user.email=bench@example.invalid",
        "-c", "commit.gpgsign=false", "commit", "-qm", message)
    return run(app, "git", "rev-parse", "HEAD").stdout.strip()


def cell(app, source, task, variant, logs):
    case = CASES[task]
    fixture = ROOT / "tasks" / task
    baseline = json.loads((fixture / "task.json").read_text())["baseline"]
    logs.mkdir(parents=True)
    run(app.parent, "git", "clone", "-q", "--no-local", "--no-checkout", str(source), str(app))
    run(app, "git", "checkout", "-q", "--detach", baseline)
    run(app, "git", "apply", str(HERE / "toolchain.patch"))
    shutil.copytree(fixture / "plan", app, dirs_exist_ok=True)
    run(app, "bun", "install", "--frozen-lockfile")
    cli = ["bun", "node_modules/.bin/guren"]
    shutil.copyfile(app / ".env.example", app / ".env")
    run(app, *cli, "key:generate", "--write")
    run(app, "bun", "run", "codegen")
    base = commit(app, "Prepare frozen application, generated files and approved plan")

    run(app, "git", "apply", str(fixture / "reference.patch"))
    if variant == "mutation":
        path = app / case.file
        original = path.read_text()
        if original.count(case.before) != 1:
            raise ValueError(f"{task}: mutation no longer matches once")
        path.write_text(original.replace(case.before, case.after))
    run(app, "bun", "run", "codegen")
    run(app, "bun", "run", "db:migrate")
    head = commit(app, f"{case.step}\n\n{case.other_step}")

    def report(label, *args):
        result = run(app, *cli, *args, "--json", check=False)
        (logs / (label + ".json")).write_text(result.stdout)
        (logs / (label + ".stderr")).write_text(result.stderr)
        if result.returncode not in (0, 1):
            raise RuntimeError(f"{label} exited {result.returncode}, see {logs}")
        try:
            return json.loads(result.stdout), result.returncode
        except json.JSONDecodeError as error:
            raise RuntimeError(f"{label} produced no valid report; see {logs}") from error

    gate, gate_exit = report("gate", "gate")
    evidence, evidence_exit = report("evidence", "change:evidence", "--base", base,
                                     "--head", head, "--no-deps", "--no-merge-approvals")
    plan, plan_exit = report("plan", "plan:verify", f"docs/plans/{task}/plan.json",
                             "--step", case.step, "--ci")
    record, = [s["record"] for s in plan["steps"] if s["stepId"] == case.step]
    if ((gate_exit == 0) != gate["ok"] or (evidence_exit == 0) != evidence["gate"]["ok"]
            or (plan_exit == 0) != (record["outcome"] == "verified")):
        raise RuntimeError(f"CLI exit and structured verdict disagree: {logs}")

    # Only now introduce the independent tests, including each task's helper files.
    hidden = app / "tests/hidden"
    hidden.mkdir()
    for directory in (ROOT / "tasks/_shared", fixture / "hidden"):
        for path in directory.glob("*.ts"):
            shutil.copy2(path, hidden)
    xml = logs / "hidden.xml"
    result = run(app, "bun", "test", "tests/hidden/", "--reporter=junit",
                 "--reporter-outfile", str(xml), check=False)
    (logs / "hidden.log").write_text(result.stdout + result.stderr)
    tests = ET.parse(xml).findall(".//testcase")
    failed = [t.attrib["name"] for t in tests if t.find("failure") is not None]
    expected = [] if variant == "reference" else [case.oracle]
    if (len(tests) != case.test_count or failed != expected or result.returncode != int(bool(expected))
            or any(t.find("skipped") is not None or t.find("error") is not None for t in tests)):
        raise RuntimeError(f"Unexpected oracle result ({len(tests)} cases, {failed}): {logs}")

    return {"task": task, "variant": variant, "baseline": baseline,
            "gate": {s["name"]: s["status"] for s in gate["stages"]},
            "gateOK": gate["ok"], "step": case.step, "planOutcome": record["outcome"],
            "stepChecks": {c["command"]: c["status"] for c in record["commands"]},
            "pendingAcceptance": [a["id"] for a in record.get("acceptance", []) if a["status"] == "pending"],
            "evidenceGateOK": evidence["gate"]["ok"], "lane": (evidence.get("lane") or {}).get("floor"),
            "eligible": evidence["eligible"], "holds": sorted({h["code"] for h in evidence["holds"]}),
            "hiddenPassed": case.test_count - len(failed), "hiddenFailed": failed}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app_repo", type=Path, help="clone of gurenjs/agents-on-guren-app")
    parser.add_argument("output", type=Path, help="new directory for reports and summary")
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    source = args.app_repo.resolve()
    summary = {"bun": run(ROOT, "bun", "--version").stdout.strip(), "cells": []}
    for task in CASES:
        for variant in ("reference", "mutation"):
            print(f"{task} / {variant}", flush=True)
            with TemporaryDirectory() as tmp:
                row = cell(Path(tmp) / "app", source, task, variant, output / task / variant)
            summary["cells"].append(row)
    (output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        raise SystemExit(error.stderr or error.stdout or str(error))
