# What Guren catches on the Stage 2 references

Three Stage 2 tasks ship an approved plan. This experiment asks whether Guren's
own checks distinguish each reference implementation from a one-line error
that contradicts that plan. Each pair uses the same app, approved plan, public
tests, commit message and toolchain. Its independent oracle is the original
Stage 2 hidden suite.

| Feature and single change | Hidden tests passed, reference → mutation | Ordinary gate | Targeted plan step | PR evidence |
| --- | --- | --- | --- | --- |
| Post tags accept 29 characters at most instead of the approved 30 | 6/6 → 5/6 | Both pass | Both fail | Both high, held |
| The post page lists comments newest first instead of oldest first | 8/8 → 7/8 | Both pass | Both fail | Both high, held |
| The scheduled-posts command lists the latest publication first instead of the soonest | 7/7 → 6/7 | Both pass | Both verify | Both high, held |

The scheduled command isolates a gap. Its approved plan specifies ascending
publication time. The command step runs code generation and typechecking. Both
succeed with the comparison reversed. The hidden test inserts two posts and
compares their printed publication times. Only that test fails on the mutation.

For tags and comments, the reference patches ship feature code without the
plan-linked acceptance cases the HTTP step expects. Those cases are pending
even on the reference. PR evidence also reports missing browser coverage and
unobserved red runs on the feature changes. Within each pair the lane,
eligibility and hold codes match. All six changes require review. The sample
measures three chosen regressions and supplies no general defect detection rate.

## Reproduce

Use Git, Python 3.8+ and Bun 1.4.5. Run from the evaluation repository with a
clone of the app whose history contains the Stage 2 baseline. The output path
must be new. The default temporary directory needs room for one installed app.

```sh
git clone https://github.com/gurenjs/agents-on-guren-app ../agents-on-guren-app
python3 harness/verification/run.py ../agents-on-guren-app ./verification-run
diff -u harness/verification/baseline.json ./verification-run/summary.json
```

Each cell starts in a fresh disposable clone at the commit in the task's
`task.json`. Stage 2 pinned CLI 2.27.0. The shared `toolchain.patch` pins CLI
2.42.0 and its matching application packages before either side is measured.
Bun installs from the resulting frozen lockfile. The evaluator commits the
approved plan and regenerated baseline, then applies the reference patch,
optionally changes one literal or comparison, regenerates, and commits the
feature. That commit names steps from both tasks in the plan. The single
feature commit cannot reproduce the test-first history of a development PR.

The evaluator runs the following checks before copying in any hidden tests.

- `gate --json` reports all six stages.
- `change:evidence` compares the prepared base with the feature commit. The
  dependency advisory scan and GitHub merge-approval lookup are disabled to
  keep the behavioural comparison reproducible. The local audit stays enabled.
  The summary records the gate, lane, holds and eligibility separately.
- `plan:verify --step … --ci --json` judges the relevant step of the approved
  plan. Its individual checks and pending acceptance IDs appear in the summary.

The runner then copies the task's hidden suite and shared helpers into the
clone and runs it. It checks the expected case count and requires every
reference case to pass. On the mutation exactly the case named in the runner
must fail. An unexpected exit, missing report or broken oracle stops the run.
Each output directory contains the full CLI reports, stderr, test log and JUnit
XML. The checked-in baseline contains the compact verdicts from all six cells.
