# What Guren catches on the Stage 2 references

Three Stage 2 tasks ship an approved plan. This experiment asks whether Guren's
own checks distinguish each reference implementation from a one-line error
that contradicts that plan. Each pair uses the same app, approved plan, public
tests, commit message and toolchain. Its independent oracle is the original
Stage 2 hidden suite.

| Feature and single change | Hidden tests passed, reference → changed | Ordinary gate | Targeted plan step | PR evidence |
| --- | --- | --- | --- | --- |
| Post tags accept 29 characters at most instead of the approved 30 | 6/6 → 5/6 | Both pass | Both fail the same way: every behaviour pending | Both high, held |
| The post page lists comments newest first instead of oldest first | 8/8 → 7/8 | Reference passes, changed fails | Reference verifies, changed fails on `AC-comments-11` | Both high, held |
| The scheduled-posts command lists the latest publication first instead of the soonest | 7/7 → 6/7 | Reference passes, changed fails | Reference verifies, changed fails on `AC-scheduled-publish-14` | Both high, held |
| The scheduled-posts command lists the posts in no stated order | 7/7 → 6/7 | Reference passes, changed fails | Reference verifies, changed fails on `AC-scheduled-publish-14` | Both high, held |

The comments and scheduled-posts plans were revised for RFC 0046 of Guren
(see [Command behaviours and an order](#command-behaviours-and-an-order)).
Each gained one behaviour that states the order of its list, in a task of its
own, and each reference gained the one test that behaviour needs. The
targeted step is now that task's judging step. Before the revision, the
scheduled-posts step ran code generation and the typecheck, both of which
pass with the comparison reversed, so the step verified on both sides. The
comments step failed on both sides, since its behaviours had no tests.

For tags, the reference patch ships feature code without the plan-linked
acceptance cases the HTTP step expects. Those cases are pending even on the
reference, so the step fails on both sides for the same reason and does not
tell them apart. PR evidence also reports missing browser coverage and unobserved
red runs on every change. The gate's test stage now runs the plan tests the
comments and scheduled-posts references carry, so its `test` stage (and only
that stage) fails on their changed versions and PR evidence adds `gate-failed`; the lane stays high on both
sides. The sample measures four chosen regressions and supplies no general
defect detection rate.

### What each element reads

The summary also keeps every element's state as `plan:verify` reports it once
the cell's record is laid over the plan (`elements`). A step can verify while
saying that no behaviour reaches one of its elements, and that is not a claim
to have checked it. On the pinned toolchain:

- The scheduled-posts reference lifts `command.postsScheduled` to `verified`.
  On the three changed versions it stays `wired`: the command exists and is
  registered, and nothing verified it.
- The comments step verifies on the reference and lifts no element. Its task
  owns no element of its own, only the behaviour.
- The tags step lifts no element on either side, and the two sides read the
  same element by element.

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
2.46.1, `@guren/testing` 1.18.0 and the matching application packages before
either side is measured. The eight cells read the same under 2.46.1 as under
2.44.0, except that the revised scheduled-posts plan names the `User` model
its rows need, which adds two elements to that plan's four cells.
Bun installs from the resulting frozen lockfile. The evaluator commits the
approved plan and regenerated baseline, then applies the reference patch,
optionally changes one literal or comparison, regenerates, and commits the
feature. That commit names a step of every task the feature touches. The
single feature commit cannot reproduce the test-first history of a
development PR, so it shows nothing about red runs.

The evaluator runs the following checks before copying in any hidden tests.

- `gate --json` reports all six stages.
- `change:evidence` compares the prepared base with the feature commit. The
  dependency advisory scan and GitHub merge-approval lookup are disabled to
  keep the behavioural comparison reproducible. The local audit stays enabled.
  The summary records the gate, lane, holds and eligibility separately.
- `plan:verify --step … --ci --json` judges the relevant step of the approved
  plan. Its individual checks, the findings of a failed check, and each
  acceptance id's state appear in the summary, with the order failure a
  behaviour recorded (`acceptance[id].order`) and every element's state
  once the record is laid over the plan (`elements`).

The runner then copies the task's hidden suite and shared helpers into the
clone and runs it. It checks the expected case count and requires every
reference case to pass. On the mutation exactly the case named in the runner
must fail. An unexpected exit, missing report or broken oracle stops the run.
Each output directory contains the full CLI reports, stderr, test log and JUnit
XML. The checked-in baseline contains the compact verdicts from all eight
cells, and two consecutive runs gave the same `summary.json`. `--only TASK` or
`--only TASK/VARIANT` runs some cells alone; such a summary is not the
baseline's.

## Command behaviours and an order

RFC 0046 of Guren lets a plan behaviour run a console command and state the
order of a list (`expect.order`), and has `plan:verify` read that the test
asserts it with `assertOrdered()`. The RFC measures it here against five
criteria. All five hold on the pinned toolchain.

| Criterion | Cell | Result |
| --- | --- | --- |
| The scheduled-posts reference verifies the step, and the reversed version fails it on `AC-scheduled-publish-14` with the two rows; the comments pair does the same through `prop` | `reference`, `mutation` of both tasks | Both references verify. The reversed command fails as `violated`, `publishedAt asc`, at rows 1 and 2 (`Later` before `Sooner first`). The reversed comments fail as `violated`, `id asc`, rows `{"id":8}` and `{"id":7}` |
| The version with no ordering fails on the same behaviour as `violated` | `scheduled-publish/unordered` | `violated`, `publishedAt asc`, the same two rows: the test inserts the later post first, so id order is not the expected order |
| Deleting the `assertOrdered()` call fails the step without a run, naming the behaviour | `scheduled-publish/no-assertion` | The `tests` check fails as `not run`, with "[AC-scheduled-publish-14] no test carrying it asserts its order with assertOrdered() on the result of console('posts:scheduled')". The behaviour stays `pending`; the gate and the hidden suite pass |
| Deleting the command's class after its step verified expires the record | `scheduled-publish/reference`, `expiry` | The step's record fingerprints the class, `src/console.ts` and the test, so removing the class expires it. `plan:status` reads `command.postsScheduled` as `verified`, then as `planned` with an `incomplete` hold |
| The tags plan, which gains nothing, keeps its hash, its approval and its derived steps | `post-tags` | Under CLI 2.42.0, 2.43.0 and 2.44.0 the plan reads approved at the same hash with the same seven steps, and both cells match the previous baseline |

How the plans were changed:

- The scheduled-posts command lands in the story task `task.scheduled-list`.
  Its judging step is `task/story/task.scheduled-list/commands`. A task
  naming `Post` would have merged into the Post slice, whose step must pass
  all thirteen behaviours the reference ships no test for. The derivation
  prints `command-reads-unstated` for the plan, and the Post slice comes
  first by document order.
- The comments order sits in the story task `task.comments-order`, whose only
  step is `task/story/task.comments-order/tests`. The route already exists, so
  that step runs `tests`, not `tests:fail`.
- Both were revised with `plan:revise --edited` (to `planVersion` 4, recorded
  under `revisions/`) and approved at the new hash with `plan:approve`. The
  comments plan was revised once more for RFC 0047 (see
  [The rows a behaviour expects](#the-rows-a-behaviour-expects)), and both
  for RFC 0048 (see
  [The rows a behaviour starts from](#the-rows-a-behaviour-starts-from)).
- The test of `AC-scheduled-publish-14` inserts a post for 2 March 2099, then
  two for 1 March, so the rows are out of the expected order and the tie on
  `publishedAt` exercises the `id` key. Fixed instants keep the printed rows
  the same on every run.
- The test of `AC-comments-11` inserts its two comments in id order, which is
  the expected order: ids are assigned on insert, so "out of order" cannot be
  followed without setting them. It catches the reversed sort but would pass
  with the sort removed, and the plan's checks did not warn about its prose
  `given`. That is a data point for the RFC's Open Question 3. With the rows
  as a seed, `plan:order-storage` warns about it.

`toolchain.patch` also drops the lockfile's nested `@guren/core/@guren/server`
entry. `bun install` kept it at 2.41.0 while the top-level copy moved to
2.42.0, and the two copies broke the typecheck of every `TestApp.fromApp()`
call.


## A sweep of one-token mutations

Both sweeps below were measured with CLI 2.46.1 and the steps `run.py`
names, on the plans as revised for RFC 0048. Both give the summaries measured
under 2.44.0, before that revision. Earlier summaries, with CLI 2.42.0 and
2.43.0, are in the history of this directory.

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
| Comments | 16 | 1 | 5 | 10 | 1 | 1 |
| Scheduled posts | 4 | 1 | 2 | 1 | 1 | 1 |
| Total | 45 | 4 | 22 | 19 | 2 | 2 |

The two versions both checks separate are the reversed orders of the comments
and of the scheduled posts, the hand-made changes of the table at the top. The
comments and scheduled-posts references carry the one test their order
behaviour needs, the gate's test stage runs it, and the targeted step fails on
it. The other 17 versions are not separated. The tags reference carries no
test of its plan, so its gate runs the two test files of the baseline
application and its step fails on the reference for missing acceptance cases.
The other two references carry no test but the order one. The sweep therefore
measures implementations that ship at most one of their plan's tests. It is
the number to compare against the second sweep, where they carry them all.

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
versions.

Two full runs gave the same summary.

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
  all three stay the same would not be seen. In the first sweep only the two
  order behaviours have a test, and either failing changes the step's
  outcome, so this cannot happen there. The second sweep compares every
  acceptance id.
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
one. The tests are one case per behaviour of the approved plan (8, 15 and
14), titled with its id and requesting its route or running its command through
a `TestApp`. Each
asserts what the behaviour's `expect` states and nothing else: the status,
the redirect, the page an Inertia response names, the keys of the validation
errors, the database rows, and the rows a page prop holds or leaves out
(`assertRows()`). The comments and scheduled-posts tests are the ones
`plan:scaffold` writes from the plans' seeds, with the few calls it leaves
filled in (see
[The rows a behaviour starts from](#the-rows-a-behaviour-starts-from)). They
include the two order behaviours, whose files take the place of the
references' own. What only a description says ("oldest first") is not
asserted outside those two, so the result is what the plan's structured
expectations catch, whoever writes the tests. A step reads a version differently when its outcome, a command's
status or the state of one of its acceptance ids differs from the reference.

| Feature | Hidden suite fails | Gate, no plan tests | Targeted step, no plan tests | Gate, plan tests | Any step, plan tests |
| --- | --- | --- | --- | --- | --- |
| Post tags | 8 | 0 | 0 | not comparable | 5 |
| Comments | 10 | 1 | 1 | 9 | 9 |
| Scheduled posts | 1 | 1 | 1 | 1 | 1 |
| Total | 19 | 2 | 2 | 10 | 15 |

Two things change between the sweeps: the tests, and how many steps are
read. Of the 15 versions, 7 differ on the step the first sweep targets. The
other 8 (the report action, five changes to the comment policy, and two
changes to the report threshold) differ only on the steps of the comment and
comment-report tasks, which the first sweep does not read.

The post-tags reference fails one of its own plan's cases. `AC-post-tags-5`
expects a validation error under `tags`, and the reference answers `tags.0`,
since its length rule sits on the array's elements. The case is kept as the
scaffold would write it. The gate's test stage therefore fails on that
reference and on every version of it, which is why its gate column is not
comparable, and the steps are compared by acceptance id.

The four versions no step separates:

| Version | Why no case fails |
| --- | --- |
| The report threshold at 2 | No behaviour describes a comment with two reports, and the comment `AC-reports-4` seeds with three is hidden either way |
| Tags left on a post after an edit removes them | `AC-post-tags-2` expects a status only; a `database.missing` row could have said it |
| Tag names of at most 29 characters | The plan has a case for 31 characters and none for 30 |
| Tag names of at most 31 characters | `AC-post-tags-5` would fail on its status, and already fails on the reference |

Six more versions pass the hidden suite and are separated by a step. Three
fail a validation case (a comment of no characters accepted, one of 2001
accepted, one-character tags dropped). One reverses the scheduled-posts
command's tie-break on `id`, which the hidden suite does not check and
`AC-scheduled-publish-14` does, since its test holds two posts at the same
time. Two tighten a bound of the comment
validator (at least 2 characters, at most 1999), which no case fails:
`plan:verify` reads the validator's rule against the planned one and leaves
the step `incomplete`. It reads a tighter bound as a difference and a looser
one as unknown, so the two looser versions are caught by their cases alone.

The post-tags tests were written by an agent given the plan and the
application with the reference applied, and neither the hidden suite nor the
list of versions. Nothing enforces that. The other two tasks' tests were
written the same way until RFC 0048, and gave the same summary. Two full runs
gave the same summary.

```sh
python3 harness/verification/sweep.py ../agents-on-guren-app ./sweep-plan-run --jobs 3 --plan-tests
diff -u harness/verification/sweep-plan-tests.json ./sweep-plan-run/summary.json
```

## The rows a behaviour expects

RFC 0047 of Guren lets a plan behaviour state which rows a page, a JSON body
or a command's output holds or leaves out (`expect.rows`), and has
`plan:verify` read that the test asserts each entry with `assertRows()`. The
RFC measures it here against four criteria. All four held on CLI 2.44.0, with
the tests an agent wrote.

| Criterion | Where | Result |
| --- | --- | --- |
| The comments reference reads on every step as in the previous sweep, and the steps separate at least 8 of the 10 versions the hidden suite fails, with `AC-reports-4` failing as `violated` and naming the row | `sweep.py --plan-tests` | The reference reads exactly as before (the gate passes, the two `tests` steps read `failed`). The steps separate 9 of 10. A comment with three reports still listed (`<=` for `<`) and the threshold at 4 both fail `AC-reports-4` as `violated`, `missing {"body":"Spam"}`, at row 1 of 2 |
| Deleting an `assertRows()` call fails its step without a run, naming the behaviour | The reference with the plan's tests, `task/entity/model.commentReport/http` | The step verifies with the call. Without the `missing` call, the `tests` check fails as `not run` in 13 ms, with "[AC-reports-4] no test carrying it asserts expect.rows[1] on GET /posts/:id with assertRows(…)". The behaviour stays `pending` |
| A copy of the `AC-reports-4` test whose post holds no other comment fails on the reference as `unexercised` | The same application, `bun test` on the copy | The copy drops the comment "Still here" and the `has` call naming it. The `missing` call fails as `unexercised`: `comments` holds no rows, so an implementation that lists nothing would pass |
| The tags and scheduled-posts plans keep their hashes, their approvals and their derived steps, and their counts do not move | All three scripts | Both plans read approved at their hashes under 2.44.0. Their tasks in both sweeps, and all eight `run.py` cells, give the same summary as under 2.43.0 |

How the plan was changed:

- `AC-comments-5` gained a `has` for each of its two comments, and its
  `given` names them ("First comment" and "Second comment").
- `AC-reports-4` gained a `has` for a comment nobody reported ("Still here")
  and a `missing` for the reported one ("Spam"), beside the database row it
  already stated. Its `given` names both comments.
- The plan was revised with `plan:revise --edited` (to `planVersion` 6,
  recorded as `revisions/0002.json`) and approved at the new hash.
- The comments tests were written again by an agent given only the
  application with the reference applied and the revised plan. It translated
  each entry into one `assertRows()` call and asserted nothing the
  descriptions say beyond `expect`.

The two `has` entries of `AC-comments-5` separate no further version: none of
the sweep's versions drops a comment from the page. The version left over,
the threshold at 2, needs a behaviour for a comment with two reports, which
the RFC's rule on a bound would ask a producer to write. The rule is in the
prompt, and this plan was not drafted again.

The second and third criteria were checked by hand in a prepared copy of the
application (`sweep.py`'s preparation with `--plan-tests`), since `run.py`
reads only the references, which carry no test of `AC-reports-4`.

## The rows a behaviour starts from

RFC 0048 of Guren lets a plan behaviour state its setup as rows
(`acceptance.seed`), which `plan:scaffold` writes as inserts. The RFC
measures it here against six items. They hold on CLI 2.46.1, with the limits
listed below the table.

| Item | Where | Result |
| --- | --- | --- |
| 1. Each of the 30 non-empty `given`s of the three plans is rewritten as a seed | The comments and scheduled-posts plans here (25), and a copy of the tags plan that is not checked in (5) | 30 of 30: 29 seeds, and "no tags exist", which needs no row. `plan:render` fails no check on the three plans |
| 2. The scaffold's test of `AC-scheduled-publish-14`, with nothing written by hand, passes on the reference and fails as `violated` on the reversed and the unordered versions | `plan:verify` of `task/story/task.scheduled-list/commands`, on an empty test database | The reference verifies. Both versions fail as `violated`, `publishedAt asc`, at row 1 (`Later` before `Sooner first`) |
| 3. `AC-comments-11` with a seed gets `plan:order-storage`. Ordered by `createdAt` and then `id`, with times out of insertion order, its scaffolded test fails with the sort removed | A copy of the comments plan revised once more, and four versions of the controller | The warning is there with the order by `id`, and gone with the order by `createdAt`. A controller that sorts by both keys verifies. With the sort removed the test fails as `violated`, `createdAt asc`; with ties reversed, as `violated`, `id asc`. The test of the order by `id` passes with the sort removed |
| 4. The tags plan, which gains no seed, keeps its hash, its approval and its derived steps | `post-tags` in all three scripts | Unchanged. The tasks derived from the three plans as they were before the seeds are the same under 2.44.0 and 2.46.0 |
| 5. The sweep with the plan's tests is run again with setup the scaffold wrote from the seeds | `sweep.py --plan-tests` | The same summary as with the setup an agent wrote: 9 of 10 comments versions and 1 of 1 scheduled-posts versions, and the same checks read each one differently |
| 6. Rows with ids 8, 7, 9 are selected on Postgres with no `ORDER BY` | Postgres 16.16, in a container | A table scan, a scan through an index on another column and a bitmap scan all return 8, 7, 9, where SQLite returns them by id. A listed order that differs from the expected one shows a missing sort there, so the RFC's Open Question 3 stays closed |

How the plans were changed:

- Each `given` became the rows its sentence names, with the values an insert
  needs. Times relative to now became fixed instants: tomorrow is
  2 January 2099 and "an hour ago" is the start of 2000.
- Five behaviours whose actor is a signed-in user no sentence described also
  gained that user as a row: `AC-scheduled-publish-5`, `AC-comments-1` to
  `AC-comments-3` and `AC-reports-1`. Without it the scaffold requested
  `AC-scheduled-publish-5` as a guest, since the post page takes no sign-in,
  and did not say so.
- The scheduled-posts plan gained `User` as an existing model, since a seed
  names a model of the plan. Both plans were revised with
  `plan:revise --edited` (to `planVersion` 7) and approved at the new hashes.
- The checked-in comments plan keeps the order by `id`. The reference sorts by
  `id`, so it fails the behaviour of item 3, as it should.

What the scaffold left to write by hand in the 29 tests of the two plans:

- The `:id` of the request, in 22. A plan does not say which row a path
  parameter is, so the call stays a `given()` even where one seeded row is of
  the model the route binds.
- The signed-in user of the 3 behaviours with no setup, whose plans have no
  seed.
- 4 expectations: two database rows on a column the plan does not declare, and
  two 404s, where the test now reads that the post exists.
- One hook per file that resets the test database before each case. Every seed
  writes fixed emails, and `users.email` is unique, so a second case or a
  second run fails at its insert. This includes the test of item 2, which
  holds for one run on an empty database. The RFC leaves the reset to the
  implementer, and the file's header says so.

Items 2 and 3 were checked by hand in prepared copies of the application
(`sweep.py`'s preparation). `run.py` still reads the test each reference
ships.
