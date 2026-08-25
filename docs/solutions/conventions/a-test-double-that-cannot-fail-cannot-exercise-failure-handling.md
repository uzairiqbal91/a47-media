---
title: "A test double that cannot express a failure makes that failure's handler untestable"
date: 2026-07-26
category: conventions
module: content/graphics-queue
problem_type: convention
component: testing_framework
severity: high
applies_when:
  - "writing or extending a hand-rolled in-memory double for a database or external client"
  - "a double's reads hand back the same objects its writes later mutate"
  - "a double's write path has no way to return an error — every insert/update always succeeds"
  - "reviewing a fix whose new test covers a race, a lost write, or an error-handling branch"
  - "mutation-testing a fix (revert the source change, confirm the test goes red) as the proof a test is meaningful"
  - "hand-writing a fixture value that some production function is responsible for producing (a rendered snapshot, a serialized payload, a derived or cached column)"
  - "writing or simplifying a `vi.mock` factory that declares a module's return shape rather than calling it"
tags: [test-doubles, fakes, mutation-testing, toctou, compare-and-set, anti-rot-guard, graphics-queue, eng-179]
---

# A test double that cannot express a failure makes that failure's handler untestable

## Context

The graphics queue (ENG-179, PR #462) moved infographic rendering off the request onto a cron worker. Its
correctness is almost entirely about *races and lost writes*: a compare-and-set claim so two ticks never pay
for one image, an approval void that must fire for an approval granted during a three-minute render, and
terminal writes that may simply not land.

None of that is testable against canned stub returns, so the suite uses a hand-written in-memory database,
`src/lib/content/__tests__/graphics-queue-db.ts`. Its header states the reasoning plainly (lines 1-9): a stub
returning a canned "claimed" row "would pass every claim test while the production predicate did nothing", so
`.eq('status', …)` genuinely gates the update. The `.in()` method carries the same note (lines 76-85), because
the approval void depends on its predicate being evaluated *at write time*.

That instinct was right and the CAS modelling was real. The double still had two gaps that no amount of
reading the assertions would reveal:

1. **Reads handed back live row references.** `matched()` (lines 116-128) filters `this.db[table]` and
   returned those very objects.
2. **No write could fail.** The update branch unconditionally returned `{ data: hits, error: null }`.

Both are fixed in PR #462, and both were found the same way — by mutation, not by reading.

**This is the third recorded instance of the same genus in this repo,** which is the reason it is written up as
a convention rather than a one-off (session history):

- The integration harness's `asRole` helper always `ROLLBACK`s by design, so a post-hoc "and the row is still
  locked" re-read returned the seeded value whether or not the trigger blocked the write — "that assertion
  passed with the trigger physically disabled"
  ([server-managed-column-guard-must-cover-every-write-verb.md](../security-issues/server-managed-column-guard-must-cover-every-write-verb.md),
  Prevention).
- During PR #443's review, a route test's Supabase mock ignored the table and the `.eq()` column, so a route
  reading the wrong table — or keying on `publisher_id`, the bug `CLAUDE.md` warns about — would have kept all
  six of its privilege tests green. Fixed in that PR by making the mock record what was asked for and pin the
  query. Surfaced here by session history, then confirmed against that PR's commits; it has no write-up of its
  own, so this doc is where the pattern is recorded.

## Guidance

**A test double must be able to express every state the production code branches on.** Two expressiveness
properties are easy to miss, because neither shows up as a missing assertion.

### 1. A read returns a snapshot, not the stored row

`src/lib/content/__tests__/graphics-queue-db.ts:139-141`:

```ts
  private snapshot(rows: FakeRow[]): FakeRow[] {
    return rows.map((r) => structuredClone(r))
  }
```

Every read path goes through it — `run()` returns `this.snapshot(...)` for select, insert-returning, and
update-returning alike — while the *write* still mutates the stored objects
(`for (const row of hits) Object.assign(row, this.payload)`, with the comment "The WRITE still lands on the
stored rows; only what we hand back is a copy").

Handing back the live object makes every read implicitly current. Code that reads a row, awaits three minutes
of rendering, and branches on the old value observes the *new* value under test. Time-of-check/time-of-use
becomes unreachable by construction.

### 2. A write can fail — and a failed write changes nothing

`src/lib/content/__tests__/graphics-queue-db.ts:34` adds an opt-in hook to the `FakeDb` shape:

```ts
  failWrites?: (table: string, payload: FakeRow) => string | null
```

consulted in the update branch:

```ts
    if (this.mode === 'update') {
      const injected = this.db.failWrites?.(this.table, this.payload as FakeRow) ?? null
      // A failed write changes NOTHING — that is the property under test. A double that logged an
      // error but still mutated the row would make every "the write was lost" assertion vacuous.
      if (injected) return { data: null, error: { message: injected } }
```

The second half matters as much as the first: a double that reported the error but still applied the mutation
would let `expect(db.runs[0].status).toBe(RUN_STATUS_RENDERING)` pass for the wrong reason.

It is opt-in (`db.failWrites = …` per test, `undefined` by default), so happy-path tests are unaffected and
each test declares the exact write it is sinking, by table and payload shape.

### 3. Prove it by mutation, not by reading

Revert the production change the test was written for and expect the test to go **red**. A test that stays
green under its own mutation is reporting on the double, not on the code.

### 4. A double must not express a state production CANNOT produce

The two gaps above are a double that says too little. The third is one that says too much: a fixture
asserting a row the system could never have written. ENG-241's approve-path test held a hand-typed
`rendered_generation_markdown` beside a `json_payload` from which the real renderer produces
something else entirely
([a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md](../logic-errors/a-proxy-predicate-becomes-a-silent-no-op-when-the-schema-grows.md)).
The row was unreachable from production, so the test silently exercised a different branch than the
one in its name — and §3 does not catch this one: that test *was* sensitive to the predicate and
still could not see the bug, because the precondition it pinned never occurs.

**A fixture holding a string some function in `src/` is responsible for producing is a defect unless
that function produced it.** Call the real renderer in the test and feed it the same input the
fixture row claims to hold. Same for a `vi.mock` factory: a shape production no longer has is
invisible until the production signature moves, and then it fails for the wrong reason.

Producible is not the same as produced: a fixture the renderer *could* have written still names no
path that writes it, so a reproduction claim, a frequency estimate, or a runbook drawn from it needs
a write-site grep instead —
[`a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md`](a-fixture-that-constructs-a-state-never-names-the-path-that-produces-it.md).

## Why This Matters

Neither gap is visible to assertion review. The tests looked correct, named the right race, and passed.

**Gap 1 — the double answered, but always with the present.** The production void is a *conditional write*
(`src/lib/content/graphics-queue.ts`, `voidLegacyApproval`) —
`.update({ review_status: 'draft' }).eq('id', outputId).in('review_status', VOIDABLE_REVIEW_STATES)` —
precisely so the database evaluates the predicate against the row as it is at that instant. The test pinning
it flips `review_status` to `'approved'` inside the render mock, simulating an operator approving mid-render.
Mutating the source back to the buggy shape (decide the void from the row read *before* the render) and
toggling only the double's `snapshot()`:

| `snapshot()` in the double | Production decides the void from a pre-render row | Test result |
|---|---|---|
| `structuredClone` (as shipped) | mutated (stale read) | **RED** — bug caught |
| `return rows` (live references) | mutated (stale read) | **GREEN** — bug hidden |

The "stale" snapshot the production code held *was the same JS object* the test mutated, so the stale read
observed the operator's approval and voided correctly. The test asserted the right thing about the wrong world.

**Gap 2 — a different blindness: not a wrong answer but an inexpressible question.** Without `failWrites`, no
write in that database could ever fail, so an entire class of behaviour was asserted by argument only: the
`unresolved` counter (kept separate from `skipped` because "another worker owned this row" is healthy while
"the queue is losing writes" is not), moving the completion write *out* of the render's `try`, and the
CAS-confirmed requeue and terminal write.

The bug behind that middle item is a real double-spend: with the completion write inside the render's `try`, a
rejecting write is caught by the render's own `catch`, misread as a *failed render*, and the graphic — picture
already attached — is requeued and rendered a second time, paying twice for one image. That is the exact
failure the CAS claim exists to prevent, arriving through the error handler. Before `failWrites` existed, the
test that now catches it could not have been written at all.

The two gaps are worth naming separately because they fail differently:

- **Identity / aliasing** — a snapshot that is not a snapshot. Every TOCTOU test silently becomes a no-op.
- **Absent failure mode** — a happy-path-only double. The error-handling code has no reachable caller, so its
  tests are written against arguments instead of behaviour.

Assertion review catches neither. Mutation testing catches both.

## When to Apply

- **Writing or extending a hand-rolled in-memory double.** Snapshot on read; provide a failure-injection seam
  for writes; make a failed write a true no-op.
- **Any test whose subject is a race** — read → `await` → decide. If the double returns live references, the
  test cannot fail. Check this before trusting it.
- **Any test whose subject is a lost or rejected write** — retry budgets, CAS confirmation, reconciliation
  sweeps, "counted only when the write landed" counters.
- **Any review of a fix that ships a new test.** Revert the source change and run the test. Green means the
  test is measuring the harness. This is the cheap step that found both gaps here.

Not needed for pure functions, or for doubles standing in for something with no interior state to go stale.

## Examples

**Sinking one specific write, by table and payload** — the double-spend guard:

```ts
    db.failWrites = (table, payload) =>
      table === 'runs' && payload.status === 'completed' ? 'connection reset' : null

    const first = await drainGraphicsQueue(makeClient(db))

    expect(first.unresolved).toBe(1)
    expect(first.rendered).toBe(0)
    // Not requeued — a requeue is what would buy the second image.
    expect(first.requeued).toBe(0)
    expect(db.runs[0].status).toBe(RUN_STATUS_RENDERING)
```

The last assertion only means something because a failed write mutates nothing. Clearing the hook mid-test
(`db.failWrites = undefined`) then hands the row to the next actor, so the stranded-render sweep can be shown
reconciling that same run to `completed` rather than `failed`.

**A race the snapshot makes reachable:**

```ts
    renderMock.mockImplementation(async () => {
      // The operator approves mid-render, after the worker has already read this row once.
      db.content_outputs[0].review_status = 'approved'
      return OK_RENDER
    })
```

## Related Issues

- [structural-test-guards-that-match-the-import-not-the-call.md](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md)
  — the repo's taxonomy of vacuity mechanisms, all of which are about an *assertion or marker* bound too
  loosely to what it checks. This learning is a distinct mechanism: the assertion can be perfectly written and
  still never see red, because the **double** cannot represent the failure. That doc's enumeration predates
  this one.
- [server-managed-column-guard-must-cover-every-write-verb.md](../security-issues/server-managed-column-guard-must-cover-every-write-verb.md)
  — Prevention section: "a guard test that passes proves nothing until you have shown it can fail", and the
  `asRole` ROLLBACK harness that made a guard assertion unfalsifiable. The nearest prior instance.
- [a-harness-that-mirrors-production-inherits-the-bug-it-measures.md](./a-harness-that-mirrors-production-inherits-the-bug-it-measures.md)
  — the harness-level analog of the same genus: the measuring instrument reproducing the defect it exists to
  catch.
- [adversarially-re-review-the-fixes-not-just-the-original-diff.md](../workflow-issues/adversarially-re-review-the-fixes-not-just-the-original-diff.md)
  — sibling on method rather than content; both gaps here surfaced during exactly that kind of multi-round
  re-review of the fixes.
- [a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md](a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md)
  — the same shape one layer down: there a *field* structurally could not carry the signal; here a *double*
  structurally could not represent the failure. Note the recurrence — ENG-184 (PR #467) hit this doc's exact
  failure twice more, in a *different* hand-rolled double (`src/app/api/cron/reap-stranded-tasks/route.test.ts`),
  which now cites this doc by name in its header.
- PR #462 — "Graphics off the request: render on the cron queue (ENG-179)", merged 2026-07-26. Both fixes
  landed in its review-hardening commits.
