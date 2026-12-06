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

## A sweep of one-token mutations

The three pairs above were chosen by hand. `sweep.py` makes the changed
versions mechanically, so the same set can be measured again after Guren
changes. It reads the lines each reference patch adds under `app/` and `src/`
and changes one token at a time: a number by one, a comparison, an equality, a
sort direction, a boolean, `&&` and `||`, a leading `!`. One operator moves
two: it swaps the operands of a subtraction. Every candidate is measured (45
across the three tasks).

Each task is prepared once, as `run.py` prepares a cell. Each version is then
committed on top of the reference and read by `gate` and by the targeted
`plan:verify` step. The hidden suite is copied in only after both have run. A
version counts when the hidden suite fails on it. A version the hidden suite
passes is left out, since nothing here can tell whether it is wrong.

| Feature | Versions | Fail the typecheck | Hidden suite passes | Hidden suite fails | Gate reads it differently | Plan step reads it differently |
| --- | --- | --- | --- | --- | --- | --- |
| Post tags | 25 | 2 | 15 | 8 | 0 | 0 |
| Comments | 16 | 1 | 5 | 10 | 0 | 0 |
| Scheduled posts | 4 | 1 | 2 | 1 | 0 | 0 |
| Total | 45 | 4 | 22 | 19 | 0 | 0 |

Neither check separates any of the 19 versions from its reference. The reason
is the one the table at the top shows. The reference patches add no tests, so
the gate's test stage runs the two test files of the baseline application, and
the plan step of the first two tasks fails on the reference for the same
missing acceptance cases. The third task's step runs code generation and the
typecheck. The sweep therefore measures an implementation that ships without
the plan's tests. It is the number to compare against once the references
carry them.

Three checks stop a run that has gone wrong. Each hand-made mutation above
must appear exactly once among the candidates, and it must fail exactly its
one hidden case. The reference is measured first and again last, and the two
readings must be equal (`referenceStable`). A failed check writes no
`summary.json`, though tasks running beside it in other jobs finish first.
A process that outlives its group after a timeout also stops the run, since
it could write to the next version.

A version that cannot be judged is `broken`, with the reason, and is counted
neither as failing nor as read differently:

- code generation that times out
- a `gate` or `plan:verify` report that cannot be read, holds no record of
  the targeted step, or names other stages or steps than the reference's
- a typecheck the gate did not run, or failed without a compiler error
- a `plan:verify` command reported `blocked` (a timeout or a missing tool)
- a hidden suite that timed out, crashed, skipped or lost cases, failed a case
  on Bun's timeout or between tests, or whose report and exit code disagree

A version is `invalid` only when the gate's code generation fails or its
typecheck reports a compiler error. The reference must pass the typecheck too.
The application's database is restored before each version, since it is
git-ignored and a reset leaves it. Both checked-in summaries count 0 broken
versions, and replaying these rules over the logs of the last two runs gives
the same verdict for every version.

Four full runs gave the same verdict for all 45 versions.

What the sweep does not show:

- A version changes a file that the targeted step may not own. The runner
  judges one step per task, the one `run.py` names.
- 22 versions pass the hidden suite. Some change nothing a caller can observe
  and some are limits the suite checks from one side only. They are not
  counted for or against Guren.
- The operators are textual. A change of meaning that needs more than one
  token (a dropped `authorize()` call, a missing scope) is not generated.
- The operators read one line at a time and leave string literals alone, the
  sort direction aside. The comparison a query passes as `'<='` is therefore
  not changed, and neither is code inside the `${}` of a template literal.
- The targeted step is compared by its outcome, its commands' statuses and
  its pending acceptance ids. A case that goes from passing to failing while
  all three stay the same would not be seen. With no plan tests every case
  is pending, so this cannot happen in the first sweep, and the second sweep
  compares every acceptance id.
- `change:evidence` is not run, since both sides of every pair above read the
  same lane and holds.

```sh
python3 harness/verification/sweep.py ../agents-on-guren-app ./sweep-run --jobs 3
diff -u harness/verification/sweep-baseline.json ./sweep-run/summary.json
```

A full run takes three to four minutes with three tasks at once. `--list`
prints the versions and measures nothing.

## The same sweep with the plan's tests

`--plan-tests` adds `tasks/<task>/plan-tests/` to the reference before it is
committed, and judges every step of the plan where the first sweep judged
one. The tests are one case per behaviour of the approved plan (8, 14 and
13), titled with its id and requesting its route through a `TestApp`. Each
asserts what the behaviour's `expect` states and nothing else: the status,
the redirect, the page an Inertia response names, the keys of the validation
errors, the database rows. That is the form the plan scaffold of the pinned
CLI writes. What only a description says ("oldest first") is not asserted, so
the result is what the plan's structured expectations catch, whoever writes
the tests. A step reads a version differently when its outcome, a command's
status or the state of one of its acceptance ids differs from the reference.

| Feature | Hidden suite fails | Gate, no plan tests | Targeted step, no plan tests | Gate, plan tests | Any step, plan tests |
| --- | --- | --- | --- | --- | --- |
| Post tags | 8 | 0 | 0 | not comparable | 5 |
| Comments | 10 | 0 | 0 | 6 | 6 |
| Scheduled posts | 1 | 0 | 0 | 0 | 0 |
| Total | 19 | 0 | 0 | 6 | 11 |

Two things change between the sweeps: the tests, and how many steps are
read. Of the 11 versions, 9 differ on the step the first sweep targets. The
other 2 (the report action and its policy) differ only on the steps of the
comment-report task, which the first sweep does not read.

The post-tags reference fails one of its own plan's cases. `AC-post-tags-5`
expects a validation error under `tags`, and the reference answers `tags.0`,
since its length rule sits on the array's elements. The case is kept as the
scaffold would write it. The gate's test stage therefore fails on that
reference and on every version of it, which is why its gate column is not
comparable, and the steps are compared by acceptance id.

The eight versions no step separates:

| Version | Why no case fails |
| --- | --- |
| Comments in the reverse order | `expect.inertia` names the page and says nothing of what it is handed |
| A comment with three reports still listed (`<=` for `<`), and the threshold at 2 and at 4 (three versions) | The same: which comments the page lists is not in `expect` |
| The command's order reversed | No behaviour can name a console command |
| Tags left on a post after an edit removes them | `AC-post-tags-2` expects a status only; a `database.missing` row could have said it |
| Tag names of at most 29 characters | The plan has a case for 31 characters and none for 30 |
| Tag names of at most 31 characters | `AC-post-tags-5` would fail on its status, and already fails on the reference |

Five more versions pass the hidden suite and are separated by a step. Three
fail a validation case (a comment of no characters accepted, one of 2001
accepted, one-character tags dropped). Two tighten a bound of the comment
validator (at least 2 characters, at most 1999), which no case fails:
`plan:verify` reads the validator's rule against the planned one and leaves
the step `incomplete`. It reads a tighter bound as a difference and a looser
one as unknown, so the two looser versions are caught by their cases alone.

The plan's tests were written by one agent per task, given the plan and the
application with the reference applied, and neither the hidden suite nor the
list of versions. Nothing enforces that. Three full runs gave the same verdict
for all 45 versions.

```sh
python3 harness/verification/sweep.py ../agents-on-guren-app ./sweep-plan-run --jobs 3 --plan-tests
diff -u harness/verification/sweep-plan-tests.json ./sweep-plan-run/summary.json
```
