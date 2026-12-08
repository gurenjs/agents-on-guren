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
class Variant:
    """A further changed version: one replacement in one file, made after the reference patch."""
    name: str
    file: str
    before: str
    after: str
    fails_oracle: bool


@dataclass(frozen=True)
class Case:
    step: str
    other_step: str  # Every other task the feature commit touches, one step per line, for change:evidence.
    file: str
    before: str
    after: str
    oracle: str
    test_count: int
    variants: tuple = ()
    expire: tuple = ()  # (file, element): delete the file once the reference verified, then read the element.


SCHEDULED_ASSERTION = """    result.assertOrdered({
      rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } },
      by: [{ key: 'publishedAt', direction: 'asc' }, { key: 'id', direction: 'asc', as: 'number' }],
    })
"""

CASES = {
    "post-tags": Case(
        "task/entity/model.postTag/http", "task/entity/model.tag/data",
        "app/Http/Validators/PostValidator.ts", "TAG_NAME_MAX = 30", "TAG_NAME_MAX = 29",
        "rejects a 31-character tag name and accepts a 30-character one", 6),
    "comments-moderation": Case(
        "task/story/task.comments-order/tests", "task/entity/model.comment/http/2\ntask/entity/model.commentReport/http",
        "app/Http/Controllers/PostController.ts", ".sort((a, b) => a.id - b.id)", ".sort((a, b) => b.id - a.id)",
        "stores a signed-in user's comment on someone else's post and lists it on the post page with its author, oldest first", 8),
    "scheduled-publish": Case(
        "task/story/task.scheduled-list/commands", "task/entity/model.post/http",
        "app/Console/Commands/ScheduledPostsCommand.ts", "orderBy('publishedAt', 'asc')", "orderBy('publishedAt', 'desc')",
        "prints one tab-separated line per scheduled post, soonest first, and nothing else", 7,
        variants=(
            Variant("unordered", "app/Console/Commands/ScheduledPostsCommand.ts",
                    ".orderBy('publishedAt', 'asc')", "", True),
            Variant("no-assertion", "tests/plans/scheduled-publish/scheduled.test.ts",
                    SCHEDULED_ASSERTION, "", False),
        ),
        expire=("app/Console/Commands/ScheduledPostsCommand.ts", "command.postsScheduled")),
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
    change = {"reference": None, "mutation": Variant("mutation", case.file, case.before, case.after, True),
              **{v.name: v for v in case.variants}}[variant]
    if change:
        path = app / change.file
        original = path.read_text()
        if original.count(change.before) != 1:
            raise ValueError(f"{task}: {variant} no longer matches once")
        path.write_text(original.replace(change.before, change.after))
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
    expected = [case.oracle] if change and change.fails_oracle else []
    if (len(tests) != case.test_count or failed != expected or result.returncode != int(bool(expected))
            or any(t.find("skipped") is not None or t.find("error") is not None for t in tests)):
        raise RuntimeError(f"Unexpected oracle result ({len(tests)} cases, {failed}): {logs}")

    expiry = None
    if variant == "reference" and case.expire:
        # The record is only as good as the files it fingerprinted: removing the class must expire it.
        doomed, element = case.expire

        def read(label):
            status, _ = report(label, "plan:status", f"docs/plans/{task}/plan.json")
            found = next(e for e in status["elements"] if e["id"] == element)
            return {"state": found["state"], **({"hold": found["hold"]["kind"]} if "hold" in found else {})}

        before = read("status-verified")
        (app / doomed).unlink()
        expiry = {"element": element, "removed": doomed, "fingerprinted": sorted(record["fingerprint"]["files"]),
                  "before": before, "after": read("status-removed")}

    return {"task": task, "variant": variant, "baseline": baseline,
            "gate": {s["name"]: s["status"] for s in gate["stages"]},
            "gateOK": gate["ok"], "step": case.step, "planOutcome": record["outcome"],
            "stepChecks": {c["command"]: c["status"] for c in record["commands"]},
            "stepFailures": {c["command"]: {"label": c.get("label"), "findings": c.get("findings", [])}
                             for c in record["commands"] if c["status"] == "fail"},
            "pendingAcceptance": [a["id"] for a in record.get("acceptance", []) if a["status"] == "pending"],
            "acceptance": {a["id"]: {k: a[k] for k in ("status", "order") if k in a} for a in record.get("acceptance", [])},
            # What the report says of every element once this run's record is laid over it: a step can
            # verify while saying no behaviour reaches an element, which is not a claim to have checked it.
            "elements": {e["id"]: e["state"] + (f" ({e['hold']['kind']})" if "hold" in e else "")
                         for e in plan["elements"]},
            "evidenceGateOK": evidence["gate"]["ok"], "lane": (evidence.get("lane") or {}).get("floor"),
            "eligible": evidence["eligible"], "holds": sorted({h["code"] for h in evidence["holds"]}),
            "hiddenPassed": case.test_count - len(failed), "hiddenFailed": failed,
            **({"expiry": expiry} if expiry else {})}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app_repo", type=Path, help="clone of gurenjs/agents-on-guren-app")
    parser.add_argument("output", type=Path, help="new directory for reports and summary")
    parser.add_argument("--only", nargs="+", metavar="TASK[/VARIANT]",
                        help="run these cells alone; the summary is then not the baseline's")
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    source = args.app_repo.resolve()
    summary = {"bun": run(ROOT, "bun", "--version").stdout.strip(), "cells": []}
    for task in CASES:
        for variant in ("reference", "mutation", *(v.name for v in CASES[task].variants)):
            if args.only and task not in args.only and f"{task}/{variant}" not in args.only:
                continue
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
