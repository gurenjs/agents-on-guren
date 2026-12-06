"""Sweep one-token mutations of each Stage 2 reference and count which checks separate them."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET

from run import CASES, ENV, HERE, ROOT, commit, run

HUNK = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@")
NUMBER = re.compile(r"(?<![\w.$])\d+(?![\w.])")
SWAPS = {"<": "<=", "<=": "<", ">": ">=", ">=": ">", "===": "!==", "!==": "===",
         "asc": "desc", "desc": "asc", "true": "false", "false": "true", "&&": "||", "||": "&&"}


def swap(match):
    return SWAPS[match.group()]


# Each operator yields one mutant per match. `strings` is whether a match inside a literal counts.
OPERATORS = [
    ("number-1", NUMBER, lambda m: str(int(m.group()) - 1) if int(m.group()) > 0 else None, False),
    ("number+1", NUMBER, lambda m: str(int(m.group()) + 1), False),
    # Spaces on both sides keep generics (`Array<string>`) and arrows (`=>`) out.
    ("comparison", re.compile(r"(?<= )(<=|>=|<|>)(?= )"), swap, False),
    ("equality", re.compile(r"===|!=="), swap, False),
    ("direction", re.compile(r"(?<=['\"])(asc|desc)(?=['\"])"), swap, True),
    ("operands", re.compile(r"([\w.]+) - ([\w.]+)"), lambda m: f"{m.group(2)} - {m.group(1)}", False),
    ("boolean", re.compile(r"\b(true|false)\b"), swap, False),
    ("logical", re.compile(r"&&|\|\|"), swap, False),
    # A postfix `!` (non-null assertion) follows a name or a bracket, so it is not matched.
    ("negation", re.compile(r"(?<![\w)\]])!(?=[A-Za-z_(])"), lambda m: "", False),
]


def added_lines(patch):
    """Line numbers the patch adds, per file, counted in the patched file."""
    added, path, line, in_hunk = {}, None, 0, False
    for text in patch.splitlines():
        if text.startswith("diff --git "):
            in_hunk = False
        elif not in_hunk and text.startswith("+++ "):
            path = text[6:] if text.startswith("+++ b/") else None
        elif HUNK.match(text):
            line, in_hunk = int(HUNK.match(text).group(1)), True
        elif in_hunk and text.startswith("+"):
            if path:
                added.setdefault(path, set()).add(line)
            line += 1
        elif in_hunk and not text.startswith(("-", "\\")):
            line += 1
    return added


def code_mask(text):
    """True per character outside a string literal and before a line comment."""
    mask, quote, index = [], None, 0
    while index < len(text):
        char = text[index]
        if quote:
            mask.append(False)
            if char == "\\":
                mask.append(False)
                index += 1
            elif char == quote:
                quote = None
        elif char in "'\"`":
            quote = char
            mask.append(False)
        elif text.startswith("//", index):
            break
        else:
            mask.append(True)
        index += 1
    return mask + [False] * (len(text) - len(mask))


def mutants_of(app, task):
    """Every one-token mutant of a server-side line the reference patch adds."""
    case, found = CASES[task], []
    patch = (ROOT / "tasks" / task / "reference.patch").read_text()
    for path, lines in sorted(added_lines(patch).items()):
        if not (path.startswith(("app/", "src/")) and path.endswith(".ts")):
            continue
        original = (app / path).read_text()
        source = original.split("\n")
        known = original.replace(case.before, case.after) if path == case.file else None
        for number in sorted(lines):
            text = source[number - 1]
            if text.lstrip().startswith(("//", "*", "/*", "import ")):
                continue
            mask = code_mask(text)
            for name, pattern, replace, strings in OPERATORS:
                for match in pattern.finditer(text):
                    after = replace(match)
                    if after is None or (not strings and not mask[match.start()]):
                        continue
                    changed = text[:match.start()] + after + text[match.end():]
                    mutated = "\n".join(source[:number - 1] + [changed] + source[number:])
                    found.append({"id": f"{path}:{number}:{match.start() + 1}:{name}", "file": path,
                                  "operator": name, "before": text.strip(), "after": changed.strip(),
                                  "known": mutated == known, "source": mutated})
    if sum(m["known"] for m in found) != 1:
        raise ValueError(f"{task}: the sweep does not reproduce the hand-made mutation exactly once")
    return found


def select(mutants, limit):
    """The hand-made mutant, then the rest taken one operator at a time until the limit."""
    chosen = [m for m in mutants if m["known"]]
    queues = {}
    for mutant in mutants:
        if not mutant["known"]:
            queues.setdefault(mutant["operator"], []).append(mutant)
    while len(chosen) < limit and any(queues.values()):
        for queue in queues.values():
            if queue and len(chosen) < limit:
                chosen.append(queue.pop(0))
    return sorted(chosen, key=lambda m: m["id"])


def call(cwd, *args, timeout):
    """Like run(), but a timeout kills the whole process group and is a result, not an error."""
    process = subprocess.Popen(args, cwd=cwd, env=ENV, text=True, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, start_new_session=True)
    try:
        out, err = process.communicate(timeout=timeout)
        return process.returncode, out, err
    except subprocess.TimeoutExpired:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        try:
            out, err = process.communicate(timeout=30)
        except subprocess.TimeoutExpired:
            # A descendant that left the group still holds a pipe open and may write to the next version.
            process.wait()
            raise RuntimeError(f"a process outlived its group after {' '.join(args)} timed out in {cwd}")
        return None, out, err


def checkout(app, source, task):
    fixture = ROOT / "tasks" / task
    run(app.parent, "git", "clone", "-q", "--no-local", "--no-checkout", str(source), str(app))
    run(app, "git", "checkout", "-q", "--detach", json.loads((fixture / "task.json").read_text())["baseline"])
    return fixture


def prepare(app, source, task, plan_tests=False):
    """The steps of run.py's cell() up to the reference commit, done once per task."""
    fixture = checkout(app, source, task)
    run(app, "git", "apply", str(HERE / "toolchain.patch"))
    shutil.copytree(fixture / "plan", app, dirs_exist_ok=True)
    run(app, "bun", "install", "--frozen-lockfile")
    shutil.copyfile(app / ".env.example", app / ".env")
    run(app, "bun", "node_modules/.bin/guren", "key:generate", "--write")
    run(app, "bun", "run", "codegen")
    commit(app, "Prepare frozen application, generated files and approved plan")
    run(app, "git", "apply", str(fixture / "reference.patch"))
    if plan_tests:
        shutil.copytree(fixture / "plan-tests", app, dirs_exist_ok=True)
    run(app, "bun", "run", "codegen")
    run(app, "bun", "run", "db:migrate")
    case = CASES[task]
    return commit(app, f"{case.step}\n\n{case.other_step}")


def step_row(record):
    return {"outcome": record["outcome"], "checks": {c["command"]: c["status"] for c in record["commands"]},
            "acceptance": {a["id"]: a["status"] for a in record.get("acceptance", [])}}


def measure(app, task, head, mutant, logs, whole=False, data=None):
    """One variant from the reference commit: Guren's checks first, the hidden suite after.

    A run that cannot be judged (a timeout, a report that will not read, a hidden suite that lost
    cases) is `broken`, with the reason, and is counted neither as failing nor as separated.
    """
    case, fixture, cli = CASES[task], ROOT / "tasks" / task, ["bun", "node_modules/.bin/guren"]
    logs.mkdir(parents=True)
    run(app, "git", "reset", "-q", "--hard", head)
    run(app, "git", "clean", "-fdq")
    shutil.rmtree(app / "tests/hidden", ignore_errors=True)
    for state in (app / ".guren/plans").glob("*.state.json"):
        state.unlink()
    if data:
        # The database is git-ignored, so a reset leaves the rows an interrupted variant wrote.
        shutil.rmtree(app / "data", ignore_errors=True)
        shutil.copytree(data, app / "data")
    row = {}

    def broken(reason):
        return {**row, "class": "broken", "broken": reason}

    if mutant:
        (app / mutant["file"]).write_text(mutant["source"])
        # A codegen that fails is left to the gate's own codegen stage, which reports it.
        if call(app, "bun", "run", "codegen", timeout=300)[0] is None:
            return broken("codegen timed out")
        commit(app, f"{case.step}\n\n{case.other_step}")

    def report(label, *args, timeout=600):
        code, out, err = call(app, *cli, *args, "--json", timeout=timeout)
        (logs / (label + ".json")).write_text(out)
        (logs / (label + ".stderr")).write_text(err)
        try:
            return json.loads(out) if code in (0, 1) else None
        except json.JSONDecodeError:
            return None

    gate = report("gate", "gate")
    if not isinstance(gate, dict) or not isinstance(gate.get("stages"), list):
        return broken("the gate report could not be read")
    stages = {s.get("name"): s for s in gate["stages"]}
    row["gate"] = {name: s.get("status") for name, s in stages.items()}
    row["gateOK"] = bool(gate.get("ok"))
    if mutant and row["gate"].get("codegen") == "fail":
        return {**row, "class": "invalid"}
    if row["gate"].get("typecheck") == "fail" and mutant:
        # The gate also fails the stage when the compiler could not be started; only a compiler error makes a version invalid.
        if any("error TS" in str(f) for f in stages["typecheck"].get("findings", [])):
            return {**row, "class": "invalid"}
        return broken("the gate's typecheck failed without a compiler error")
    if row["gate"].get("typecheck") != "pass":
        return broken("the gate did not run the typecheck")

    target = [] if whole else ["--step", case.step]
    # plan:verify allows each command its own ten minutes, so even one step can need more than ten.
    plan = report("plan", "plan:verify", f"docs/plans/{task}/plan.json", *target, "--ci",
                  timeout=1800)
    if not isinstance(plan, dict):
        return broken("the plan:verify report could not be read")
    try:
        steps = {s["stepId"]: s["record"] for s in plan["steps"]}
        rows = {name: step_row(record) for name, record in steps.items()}
    except (KeyError, TypeError):
        return broken("the plan:verify report could not be read")
    if len(steps) != len(plan["steps"]) or case.step not in steps:
        return broken("the plan:verify report holds no single record of the targeted step")
    read = rows if whole else {case.step: rows[case.step]}
    # plan:verify reports a command it could not run (a timeout, a missing tool) as blocked, inside a valid report.
    if any("blocked" in (r["outcome"], *r["checks"].values()) for r in read.values()):
        return broken("plan:verify could not run a command")
    if whole:
        row["steps"] = rows
    else:
        record = steps[case.step]
        row["planOutcome"] = record["outcome"]
        row["stepChecks"] = rows[case.step]["checks"]
        row["pendingAcceptance"] = [a for a, status in rows[case.step]["acceptance"].items() if status == "pending"]

    hidden = app / "tests/hidden"
    hidden.mkdir()
    for directory in (ROOT / "tasks/_shared", fixture / "hidden"):
        for path in directory.glob("*.ts"):
            shutil.copy2(path, hidden)
    xml = logs / "hidden.xml"
    code, out, err = call(app, "bun", "test", "tests/hidden/", "--reporter=junit",
                          "--reporter-outfile", str(xml), timeout=300)
    (logs / "hidden.log").write_text(out + err)
    try:
        tests = ET.parse(xml).findall(".//testcase") if code is not None and xml.exists() else []
    except (ET.ParseError, OSError):
        tests = []
    failures = [f for t in tests for f in (*t.findall("failure"), *t.findall("error"))]
    failed = [t.get("name", "") for t in tests if t.find("failure") is not None or t.find("error") is not None]
    skipped = any(t.find("skipped") is not None for t in tests)
    row["hiddenFailed"] = failed
    row["hiddenComplete"] = len(tests) == case.test_count and code in (0, 1) and not skipped
    # A suite that hung, crashed, skipped or lost cases judges nothing, and neither does a report its exit code contradicts.
    if not row["hiddenComplete"] or (code == 0) == bool(failed):
        return broken("the hidden suite did not finish, or its report and its exit code disagree")
    # Bun reports a case or hook that ran out of time as a failure, and an error between tests only on its output.
    if any("Timeout" in f.get("type", "") for f in failures) or "between tests" in out + err:
        return broken("the hidden suite timed out in a case, or failed between tests")
    return {**row, "class": "killed" if failed else "undetermined"}


def separated(row, reference):
    """Which of Guren's checks read this variant differently from the reference."""
    by = [f"gate:{name}" for name, status in reference["gate"].items() if row["gate"].get(name) != status]
    if "steps" in reference:
        by += [f"step:{name}" for name, record in reference["steps"].items() if row["steps"].get(name) != record]
    elif any(row.get(key) != reference.get(key) for key in ("planOutcome", "stepChecks", "pendingAcceptance")):
        by.append("step")
    return by


def sweep(source, task, limit, output, plan_tests):
    with TemporaryDirectory() as tmp:
        app = Path(tmp) / "app"
        head = prepare(app, source, task, plan_tests)
        candidates = mutants_of(app, task)
        chosen = select(candidates, limit)
        data = Path(tmp) / "data" if (app / "data").exists() else None
        if data:
            shutil.copytree(app / "data", data)
        reference = measure(app, task, head, None, output / task / "reference", plan_tests, data)
        # With the plan's tests added, a reference may already fail one of them; that is part of the reading.
        if reference["class"] != "undetermined" or not (reference["gateOK"] or plan_tests):
            raise RuntimeError(f"{task}: the reference does not pass its own oracle: {output / task}")
        rows = []
        for index, mutant in enumerate(chosen):
            row = measure(app, task, head, mutant, output / task / f"{index:02d}", plan_tests, data)
            entry = {k: v for k, v in mutant.items() if k != "source"}
            judged = row["class"] in ("undetermined", "killed")
            if judged and (row["gate"].keys() != reference["gate"].keys()
                           or row.get("steps", {}).keys() != reference.get("steps", {}).keys()):
                row = {**row, "class": "broken", "broken": "the reports name other stages or steps than the reference's"}
                judged = False
            by = separated(row, reference) if judged else []
            # A variant the checks read as they read the reference repeats nothing of the reference's row.
            same = judged and not by
            entry.update({k: row[k] for k in ("class", "hiddenFailed", "hiddenComplete")} if same else row,
                         separatedBy=by)
            rows.append(entry)
            print(f"{task} {index + 1}/{len(chosen)} {entry['id']} {entry['class']} {entry['separatedBy']}", flush=True)
            (output / task / "mutants.json").write_text(json.dumps(rows, indent=2) + "\n")
        again = measure(app, task, head, None, output / task / "reference-again", plan_tests, data)
    if again != reference:
        raise RuntimeError(f"{task}: the reference read differently at the end of the run: {output / task}")
    known, = [r for r in rows if r["known"]]
    if known["class"] != "killed" or known["hiddenFailed"] != [CASES[task].oracle]:
        raise RuntimeError(f"{task}: the hand-made mutation no longer fails its one hidden case: {output / task}")
    killed = [r for r in rows if r["class"] == "killed"]
    return {"task": task, "step": CASES[task].step, "candidates": len(candidates), "measured": len(rows),
            "referenceStable": again == reference, "reference": reference,
            "counts": {"invalid": sum(r["class"] == "invalid" for r in rows),
                       "broken": sum(r["class"] == "broken" for r in rows),
                       "undetermined": sum(r["class"] == "undetermined" for r in rows),
                       "killedByHidden": len(killed),
                       "separatedByGate": sum(any(s.startswith("gate:") for s in r["separatedBy"]) for r in killed),
                       "separatedByStep": sum(any(s.startswith("step") for s in r["separatedBy"]) for r in killed),
                       "separatedByNeither": sum(not r["separatedBy"] for r in killed)},
            "mutants": rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app_repo", type=Path, help="clone of gurenjs/agents-on-guren-app")
    parser.add_argument("output", type=Path, nargs="?", help="new directory for reports and summary")
    parser.add_argument("--tasks", nargs="+", choices=list(CASES), default=list(CASES))
    parser.add_argument("--limit", type=int, default=30, help="mutants measured per task")
    parser.add_argument("--jobs", type=int, default=1, help="tasks measured at once")
    parser.add_argument("--plan-tests", action="store_true",
                        help="add each task's plan-tests/ to the reference and judge every step of the plan")
    parser.add_argument("--list", action="store_true", help="print the selected mutants and measure nothing")
    args = parser.parse_args()
    source = args.app_repo.resolve()
    if args.list:
        for task in args.tasks:
            with TemporaryDirectory() as tmp:
                app = Path(tmp) / "app"
                run(app, "git", "apply", str(checkout(app, source, task) / "reference.patch"))
                candidates = mutants_of(app, task)
            print(f"{task}: {len(candidates)} candidates")
            for mutant in select(candidates, args.limit):
                print(f"  {'*' if mutant['known'] else ' '} {mutant['id']}\n      {mutant['before']}\n      {mutant['after']}")
        return
    if not args.output:
        parser.error("output is required unless --list is given")
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    with ThreadPoolExecutor(args.jobs) as pool:
        tasks = list(pool.map(lambda task: sweep(source, task, args.limit, output, args.plan_tests), args.tasks))
    summary = {"bun": run(ROOT, "bun", "--version").stdout.strip(), "limit": args.limit,
               **({"planTests": True} if args.plan_tests else {}), "tasks": tasks}
    (output / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        raise SystemExit(error.stderr or error.stdout or str(error))
