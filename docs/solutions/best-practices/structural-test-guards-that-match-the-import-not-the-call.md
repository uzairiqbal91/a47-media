---
title: "Vacuous guards: a structural grep matches the import, and a guard with no test is invisible to the negative control"
date: "2026-07-25"
last_updated: "2026-09-08"
category: "best-practices"
module: "__tests__, src/lib/social, src/lib/clients, src/components/clients"
problem_type: "best_practice"
component: "testing_framework"
severity: "high"
applies_when:
  - writing a structural test that asserts every file in a discovered set references some guard
  - adding a regression guard for a rule that must hold across several routes or modules
  - negative-controlling a test by deleting the thing it is supposed to catch
  - mocking a module with a factory in Vitest
  - reviewing a diff that adds a defensive line whose whole purpose is that it usually does nothing
  - asserting that code STOPPED writing a key, rather than that it writes a new value
  - new behavior reaches the component under test only through a stubbed child's callback prop
  - writing the non-vacuity or selftest gate for a measurement instrument whose output licenses a decision
  - adding a component that fails open to a code path an existing suite already exercises end-to-end
  - writing a check for an artifact that a party outside this repo also validates
  - asserting what state a screen is left in after a failure, a cancel, or a retry
  - asserting the request payload sent to a mocked vendor client, SDK or actor runner
symptoms:
  - "A guard is deleted from a route and the full test suite stays green"
  - "A negative control appears to prove a test binds, but it removed two things at once"
  - "A route 500s in tests instead of hitting the branch under test"
  - "A defensive line can be deleted outright and every test in its file stays green — there was never a test to loosen"
  - "A mocked child stub destructures an onSaved/onChange prop but never invokes it"
  - "A schema, payload or request passes every local validator and is refused by the external service that receives it"
  - "An assertion built on expect.objectContaining passes whether or not the extra key is still written"
  - "A self-test gate passes every planted change and the instrument it certifies still reports a zero it cannot see past"
  - "A suite stays green after a change introduced a real network call, and nothing timed out"
  - "A test is emphatically non-vacuous — fixing the bug turns it red — because its expected value was transcribed from a run of the broken code"
  - "A vendor call's input assertion passes, and the only reader of that input is the vi.fn() the assertion reads it back from"
tags:
  - testing
  - regression-guard
  - negative-control
  - vitest
  - module-mock
  - vacuous-test
  - structural-test
  - callback-stub
  - object-containing
  - test-coverage
  - non-vacuity-probe
  - measurement-instrument
  - fail-open
related_components:
  - service_object
---

# Vacuous guards: a structural grep matches the import, and a guard with no test is invisible to the negative control

## Context

PR #438 needed a rule enforced across six routes: every publish surface must call the editorial approval gate. The natural guard is a structural test — discover the routes, assert each references the helper:

```ts
const APPROVAL_GATE_MARKER = /blockedByApprovalGate/
const offenders = platformRoutes.filter((f) => !APPROVAL_GATE_MARKER.test(fs.readFileSync(f, 'utf8')))
expect(offenders).toEqual([])
```

This is vacuous. Every gated route imports the helper, so the regex matches the **import statement**. Delete the call and the file still contains the identifier; the test stays green. It also matches a mention in a comment.

The failure survived a negative control, which is the part worth internalizing. The control deleted the gate *and* its now-unused import together — a natural edit, since leaving an unused import looks untidy — so the test went red and the guard looked proven. It took an independent reviewer running the control differently (keep the import, neutralize only the call) to show the suite stayed green with the gate genuinely gone from a live route.

The same shape recurred one round later on the tightened marker: `/blockedByApprovalGate\s*\([\s\S]{0,400}?\.blocked/` still passed for a route that called the gate and ignored the result, because every caption route already has an unrelated `sourced.blocked` in scope within that window.

## Guidance

**A structural marker must bind the call to its own use, not merely to a name in the file.** Backreference the bound variable:

```ts
const APPROVAL_GATE_MARKER =
  /const\s+(\w+)\s*=\s*await\s+blockedByApprovalGate\s*\([\s\S]{0,400}?if\s*\(\s*\1\.blocked\s*\)/
```

The `\1` is what makes it bind: an unrelated `.blocked` no longer satisfies it.

**Treat a structural marker as a discovery backstop, not the proof.** Its job is to fail loudly when a *new* surface appears without the rule. The binding proof should be behavioral — drive each handler and assert the refusal:

```ts
const res = await handler(reqWithRejectedPiece)
expect(res.status).toBe(400)
expect(tryClaimPostUpload).not.toHaveBeenCalled()
```

**Pair the two with a completeness assertion**, or a new route satisfies only the cheap grep:

```ts
// the handlers the behavioral suite drives must BE the discovered set
expect(discovered).toEqual(COVERED_ROUTES.slice().sort())
```

**Run negative controls by deleting exactly one thing.** If the control removes the call *and* the import *and* tidies the unused variable, a green-to-red transition proves only that *something* mattered. Neutralize the single mechanism under test and leave everything else compiling:

```ts
// keep the import; replace only the call
const approval = { blocked: null as string | null, exemptedAsRegulated: false }
```

**A Vitest factory mock silently drops every export it omits.**

```ts
// route imports { verifyContentOutputOwnership, blockedByApprovalGate, verifyContentOutputWorkspace }
vi.mock('@/lib/social/verify-ownership', () => ({
  verifyContentOutputOwnership: vi.fn(),   // the other two are now undefined
}))
```

The route then calls `undefined(...)`, throws, and returns 500 — which looked like the gate refusing, and masked a real failure for a round. Either list every export the consumers import, or use the partial form:

```ts
vi.mock('@/lib/social/verify-ownership', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/social/verify-ownership')>()),
  verifyContentOutputOwnership: vi.fn(),
}))
```

The partial form has a second benefit: it keeps the guard under test **real**. A suite that stubs the very function whose no-op is the bug goes green exactly when the bypass is live.

## The blind spot: the control starts from a test, so a guard with no test never enters it

*(Added 2026-07-25 from the PRs #456 / #457 review — see [Examples](#examples).)*

Everything above assumes a test **exists** and is merely bound too loosely, so the fix is to tighten the marker. The house probe has the same shape: revert the fix, confirm the new test reddens. That protocol is entered *through a test* — which means **a guard shipped with no test at all is invisible to it.** There is nothing to revert-and-watch, so the probe never runs, and the guard's absence of coverage looks exactly like a guard that was never questioned.

This is not hypothetical, and the timing is the point. PR #438 merged at 00:03Z on 2026-07-25 and this doc was written from it. PRs #456 and #457 merged at 14:29Z the same day — about fourteen hours later — and shipped two guards with zero coverage, past a green suite, a clean type-check, a hand-applied and prod-verified migration, and PR bodies asserting the new tests were verified non-vacuous. Every one of those claims was true. None of them can distinguish "the guard works" from "no test would notice if the guard vanished."

**So run the sweep in the other direction: enumerate the diff's defensive lines first, then ask which test names each one.** Not "is this test bound tightly?" but "does this line have a test at all?" The candidates are the lines whose whole purpose is that they usually do nothing — a `delete`, a null-guard, a fail-closed branch, a strip, a normalization, a newly added conjunct. For each, delete it and run its file:

```bash
cp src/lib/clients/master-lens-saver.ts /tmp/mls.bak
# delete the one guard line
npx vitest run __tests__/lib/clients/master-lens-saver.test.ts   # expect ≥1 red
cp /tmp/mls.bak src/lib/clients/master-lens-saver.ts
npx vitest run __tests__/lib/clients/master-lens-saver.test.ts   # confirm green again
```

If nothing reddens, the guard is unheld — write the test before merging. Targeted file runs are sub-second; the full suite is neither necessary nor sensitive enough.

### Two assertion shapes that cannot catch a removed key

- **`expect.objectContaining({...})` ignores extra keys.** An assertion built from it can never detect "we stopped writing key X" or "we started writing it again" — the property under test is invisible to the matcher. Detecting absence needs `expect(payload).not.toHaveProperty('x')`.
- **Assert the absence on the `true` case.** A `false` copy of a boolean is indistinguishable from an absent key under any truthiness check, so a `false`-case assertion passes either way. Put the absence assertion where the value would be `true` if it came back.

### A module stub is a test surface, not scenery

The Vitest factory-mock trap above is about exports the stub *omits*. Its sibling: a stub that **accepts a callback prop and never calls it**. The component passes `onSaved` in, the stub destructures it and renders a leaf `<div>`, and the entire callback path is unreachable from every test in the file — silently, with nothing red to point at.

The review question that finds this without running anything: **for each new callback prop, which test fires it?** If the answer is "the stub receives it," the answer is "none." The fix is to give the stub a way to fire the callback:

```tsx
// before — onSaved is passed in and dropped on the floor
MasterLensCards: ({ initialMd, isDefinitive }: { initialMd: string; isDefinitive: boolean }) => (
  <div data-testid="master-lens-cards-stub" data-md={initialMd} />
)

// after — still a stub, but the callback path is now reachable
const { cardsSaveResult } = vi.hoisted(() => ({
  cardsSaveResult: { current: { versionNumber: 2, masterLensMd: '# saved', isDefinitive: false } },
}))
MasterLensCards: ({ initialMd, isDefinitive, onSaved }: { /* … */ }) => (
  <div data-testid="master-lens-cards-stub" data-md={initialMd}>
    <button data-testid="cards-save" onClick={() => onSaved?.(cardsSaveResult.current)}>save</button>
  </div>
)
```

## Why This Matters

A vacuous guard is worse than no guard, because it is *believed*. Both wrong versions here shipped with a commit message asserting they were negative-controlled. The rule they protect — that no publish surface can post a client's rejected content — is one where the failure is silent and client-visible.

This generalizes past tests. The same shape appears wherever a check observes a proxy instead of the thing itself; see
[fail-closed compliance guards have two bypass classes](../security-issues/fail-closed-compliance-guards-two-bypass-classes.md)
and
[a server-managed column guard must cover every write verb](../security-issues/server-managed-column-guard-must-cover-every-write-verb.md).
"The identifier appears in the file" is a proxy for "the guard runs."

This repo has now recorded fifteen distinct vacuity mechanisms **in tests, their runners, and the probes that certify them**, and they share no root cause:

1. a grep guard matching the **import** rather than the call (this doc's lead case, PR #438);
2. a fixture asserting a response shape the server never emits — [the ENG-122 post-mortem](../ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md), where the UX fix passed its own tests and shipped inert;
3. an assertion **tautological with respect to the bug** — [deriving from a constant proves provenance, not truth](deriving-from-a-constant-proves-provenance-not-truth.md);
4. a **test double that cannot represent the failure** the test exists to catch, so a correctly written assertion describes a world the double never enters — [a test double that cannot express a failure](../conventions/a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md). The callback-never-fired stub above is one shape of it; the others are a fake whose reads hand back the objects its writes mutate (no stale read is representable, so every check-then-act test is a no-op) and a fake whose writes cannot fail (every error path has no reachable caller);
5. a guard with **no test at all**, plus its enabler above — `objectContaining` blind to a removed key, which leaves the property with no test even though a test file exists;
6. a fixture that satisfies a **different branch** of a multi-branch predicate than the one it names, so the assertion proves only that *something* rejected the input and the branch under test can be deleted with the check still green — [a gate proven non-vacuous by mutation testing can still be vacuous](../conventions/a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md);
7. a **derived or aggregate value left outside the per-field sweep** — every input to it is pinned and the value computed from them is not, so dropping summands passes every check while the aggregate is the number actually published (same doc);
8. a check whose **expected value coincides with what the broken code also returns** — either because the input never enters the path the check names (a negative assertion over an input that never triggers the mechanism is a tautology wearing a test's clothing, same doc), or because the *observable* is not a function of the state while the input is entirely correct ([presence inside an animated tree](a-presence-assertion-cannot-tell-active-from-animating-out.md)); the first is repaired by choosing a different input, the second only by choosing a different observable;
9. different in kind from the eight above, a **check runner** that evaluates its checks eagerly or otherwise lets one uncaught throw abort the batch: it truncates its own result set, and a reader or tool inferring success from the absence of reported failures cannot tell "every check passed" from "no check ran" (same doc);
10. and, different again — this one in *when* it arrives — a **needle hand-spelled from a production string**, emptied later by a rename in a different file. Mechanisms 1-9 are present the moment the check is written; this one was genuinely binding and went hollow afterwards, which is why review passes over it. Only some assertion forms announce the break: a positive match reddens as soon as its needle disappears, while a negative match, or an ordering comparison built on the not-found sentinel `indexOf` returns, quietly begins holding for *every* output. A rename therefore repairs the assertions that shout and leaves the ones that smile — [test needles must derive from the production string](../conventions/test-needles-must-derive-from-the-production-string-except-one-wording-pin.md).
11. and, different once more — this one *upstream* of the check entirely — a **non-vacuity probe whose plants were drawn from the subject's own visible domain**, so passing proves only that the subject sees what it was written to see. Mechanisms 1-10 are properties of a guard, a fixture, a needle, or the runner reporting on them; this one is a property of the *sampling frame the probe planted from*, and every individual plant can be genuinely discriminating while the list as a whole samples the pass region. It bites hardest where the guard is an **instrument** rather than a test — a comparator, extractor or scorer whose number licenses a decision — because the same author writes the matchers and the plants, reasoning from one list both times. The signature is a clean sweep alongside a result that reads as agreement, where the agreement is an empty comparison over a dimension the instrument never populated: an empty set equals an empty set for any input whatsoever — [a non-vacuity gate cannot find a blind spot it was drawn from](../conventions/a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md).
12. and, different in *where the concealment lives* — a **dependency left undoubled beneath a component that fails open**. Like mechanism 5 this is a coverage gap, but it is the inverse of it: there is no shortage of tests, and the suite exercising the path is often the most thorough one in the repo. What is missing is a *double*, and its absence is unobservable because the component under it is deliberately built to keep, mark or degrade when its dependency does not answer — so an unreachable dependency and a clean verdict are the same observable, and the suite asserts the outcomes of a healthy run while taking the degraded path on every execution. Mechanisms 1-11 are concealed by something about the test artifact and can in principle be found by reading it; this one cannot, because the suite looks exactly like every other suite that legitimately does not mock a module. **The concealment is a production semantic, and the more carefully a component is designed to degrade gracefully, the more silently its absence passes** — [a fail-open dependency left unmocked keeps the suite green](../conventions/a-fail-open-dependency-left-unmocked-keeps-the-suite-green.md).
13. and, different in *what the check is aimed at* — a check that **faithfully reproduces the wrong authority**. Mechanisms 1-12 are ways a check fails to bind to the thing it names; this one binds completely and names the wrong thing. The tool-schema harness in ENG-343 serialized every schema exactly as the runtime does and compiled it with the runtime's own validator — 23 tests, mutation-tested, every plant real and discriminating — and a schema it certified was refused outright by the model provider, which validates the same artifact earlier and to a stricter standard. Nothing about the check is hollow: delete what it guards and it reddens. The defect is that the artifact crosses **two** validators and the suite modelled one, so *valid* and *sendable* came apart with no test between them. Its signature is a check whose fidelity is its selling point — the closer it comes to reproducing our half of a contract, the more completely it can miss the half we do not own — [a tool schema that passes ajv can still take chat down](../integration-issues/tool-schema-passes-ajv-and-still-takes-chat-down.md).
14. and, different in *where the expected value came from* — a check whose **expectation was transcribed from a run of the code rather than derived from a requirement**. Mechanisms 1-12 are ways a check fails to bind to the thing it names, and 13 binds completely while naming the wrong authority; this one binds completely, names the right artifact, and takes its answer from the implementation. It is the only member that inverts the census's shared signature from the inside: the other thirteen report green while catching nothing, so repairing the defect leaves them green. This one *defends* the defect — repair the bug and the check goes **red**. That is the strongest evidence of binding the first six checks below can produce, and it is precisely why the mechanism survives all six. In the voice-clone creation sheet, `submit()` closed the sheet before awaiting its own request, so the sheet's cleanup wiped the state every failure branch needed; the covering test asserted the reopened sheet showed an empty name and no sample, under the title `reports a late network ambiguity and reopens with clean state`. The assertion is a faithful description of what the code did. Of what the product *promised* it knows nothing — the failure copy on that same screen instructed the user to retry with the same clone id, which the asserted state makes impossible. Its signature is a test name that editorialises the defect as a virtue: "clean state" after a failure is a claim that the user loses their work — [an optimistic close erases the state its own error path needs](../ui-bugs/an-optimistic-close-runs-the-cleanup-that-erases-its-own-error-path.md).
15. and, different in *whether the thing being asserted has any authority behind it at all* — a **request payload whose only reader is the test's own mock**. It sits between 13 and 14 and is caught by neither. Like 13, the artifact crosses into something this repo does not own; unlike 13, the outside party does not refuse it — `apify/instagram-scraper` accepted a `username` array belonging to its sibling actor `apify/instagram-reel-scraper`, found nothing to crawl, **billed the run**, and returned an empty dataset, so there is no refusal for an authority-first sweep to go looking for. Like 14, the expected value was transcribed from the code rather than derived from a requirement, and repairing the defect turns the check **red**; unlike 14, the assertion is a computed output rather than a screen state, so provenance-first as written does not fire on it. Mocking the vendor client is correct — nobody wants CI spending money — but it converts the input assertion from a claim about the world into a claim about the author's memory: the mock agrees with whatever you wrote, so a green test is evidence of self-consistency and nothing else. The test that shipped the bug was even *named* "asks the POSTS actor for a username, not the reel actor for footage", so it read as though the confusion had been considered and ruled out. The cheapest repair is a paired negative — `expect(input).not.toHaveProperty('username')` — because it is the one assertion that could have failed on the day the bug was written; the second is to keep the real input-builder unmocked via `importOriginal`, since stubbing the helper that produces the value under test makes the assertion a test of the stub — [a sibling actor's input field is accepted, billed, and returns nothing](../integration-issues/a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md).

No single reading heuristic catches all fifteen, and the checks below divide them unevenly. Mutation catches 1-3 because it tests the *test*. Mechanism 4 splits: where a test exists but is unfalsifiable, mutation catches it — the test stays green under the very mutation it was written for — but where the double makes a path unreachable, no test was ever written and only the diff-first sweep finds it. Mechanism 5 is diff-first only, because there is no test for mutation to start from.

Mechanisms 6-8 are mutation's, but only when the mutation is aimed at the *specific* branch, derived value, or code path the check names — mutating the mechanism wholesale reddens the check for the wrong reason and certifies it anyway. Mechanism 9 defeats mutation outright, because the probe reads the runner's output to decide whether a mutation was caught: an aborted run has no failures to count and scores as a clean pass. A runner must therefore report positive evidence that work happened — a check count, an explicit total — not merely the absence of complaint. That is also the general lesson of 6-9: **mutation coverage is evidence of non-vacuity, never of completeness**, so the mutations that survive are worth writing down rather than leaving for a later reader to rediscover as a clean bill of health.

Mechanism 10 evades the first two checks below, and for a reason neither can fix: the check is sound when written, so a probe run at the time correctly certifies it, and the edit that empties it lands in a *different file* in a later change that opens neither the check nor its neighbours. Both of those sweeps are scoped to the diff in front of you, and at rename time the stale needle is not in it. That is what the third check exists for.

Mechanism 11 evades all three of the first checks below, and by a route none of them can close: each ends by asking whether a probe went red, and here it did. The probe reports faithfully — every plant was caught, and every plant was real — but the plants were the wrong population, which is a question about where the list came from rather than about any check on it. A probe cannot audit its own sampling frame, so the fourth check has to be aimed from outside the instrument, at what consumes its output.

Mechanism 12 evades the first four for a reason none of them anticipates: every one of them ends by asking whether *something reddened*, and here nothing can. Test-first deletes the component and no test moves, because the suite was already running the degraded path the deletion produces. Diff-first is the cruel one — it asks "does this line have a test at all?", and the answer is yes: the component's own unit suite covers it thoroughly. Diff-first is satisfied, and the pipeline suite's blindness is untouched by the answer. Rename-first and consumer-first do not apply. What finds it is a question about *posture* rather than about any check: for the component just added, what would its existing callers' suites assert if its dependency were removed entirely — and is that different from what they assert today?

Mechanism 13 evades all five, for the reason that makes it the hardest of the census: every one of them is scoped to artifacts inside this repo. Test-first reddens correctly — delete the guarded shape and the check goes red. Diff-first is satisfied, and honestly: the line has a test, and a thorough one. Rename-first finds no rename. The sampling-frame question is answered cleanly, because the plants were drawn from the validator the harness set out to model and it modelled that validator completely — the frame is not too narrow for its subject, the subject is the wrong one. Posture does not apply. What finds it is a question about **authority**: which parties can reject this artifact in production, which of them does the check reproduce, and what tests the rest.

Mechanism 14 evades all six, and by the route that makes it the quietest of the census: every one of them ends by asking whether *something reddened*, and here everything does, emphatically. Test-first is the trap — delete the state-wipe the test exists to catch and the check reddens at once, which reads as the strongest possible proof that it binds. Diff-first is satisfied honestly: the line has a test, and a precise one. Rename-first finds no rename. Consumer-first and posture-first do not apply. Authority-first is the near miss and the instructive one: it asks which parties can reject the artifact, but it is scoped to parties *outside* this repo, and the authority this check should have consulted is inside it — the product copy on the same screen. Every check confirms the test binds; not one asks what it binds *to*. What finds it is a question about **provenance**: where did this expected value come from — a requirement, or a run of the code?

Mechanism 15 evades all seven, and it does so by falling into the gap between the two newest. Test-first and diff-first are satisfied: the line has a test, and deleting the input literal reddens it. Rename-first, consumer-first and posture-first do not apply. Authority-first is the near miss on one side — it names the parties that can reject the artifact, and here the vendor **accepts** it, bills it, and returns an empty dataset, so the check finds no refusal to reproduce. Provenance-first is the near miss on the other — the expected value was indeed transcribed from the code, but that check is scoped to assertions about screen *state* after a failure, and this is an ordinary computed payload. What finds it is a question about **readership**: who, other than this test, ever reads this value — and if the answer is "a `vi.fn()`", what is the assertion being compared against?

**Read the fifteen as a census of *test* vacuity, not of guard vacuity generally.** Every mechanism above is a property of a test, a fixture, a double, a needle, the runner reporting on them, the probe used to validate one, or the provenance of the value one asserts — which is this doc's subject. (Mechanism 12 is the boundary case and stays inside the census deliberately: the gap is a missing double, which is a test-suite property, even though what *hides* it is a production semantic.) A **guard in production** can be vacuous in the same sense and by mechanisms none of the fourteen describes — a family with at least two members, distinguished by what the emptied logic does instead of what it should. **(a) It permits:** a runtime conditional whose predicate reads state an earlier step in the *same request* already overwrote is unsatisfiable, so the branch it guards runs every time. **(b) It scrambles:** an *ordering* rule — a comparator, a top-N, a cap, a dedupe — keyed on a field no production path writes returns a well-formed answer computed from nothing. `bt - at`, with both sides coalesced to `0`, returns `0` for every pair, so a documented "keep the most recent N" silently becomes "keep whatever order the collection iterates in", the cap still returns N, and the output is plausible and wrong. That family inverts the signature mechanisms 1-13 share. A vacuous test reports green while catching nothing; a vacuous production conditional silently *permits*, and the guarded side effect happens unconditionally — while a vacuous production *ordering* silently reorders, and the result still renders, still respects its own limits, and still carries an accurate overflow note. Both are, from the outside, indistinguishable from the feature working, and (b) is the quieter of the two: (a) at least produces side effects someone can go looking for, while (b) leaves nothing behind but a selection nobody recorded. (Mechanisms 14 and 15 break that shared signature too, but from inside the census rather than outside it: it reports green while catching the *wrong* thing, and reddens the moment the defect is repaired.) All the checks below are aimed at test suites and none of them finds it: there is typically no test on the branch at all, and the conditional and its predicate are each individually correct, so the defect exists only in their ordering. See [a guard that queries state its own request already wrote](../logic-errors/guard-predicate-queries-state-its-own-preceding-write-already-changed.md) for the worked instance of (a) and the two questions that do find it, and [a comparator keyed on a field nothing writes returns a plausible wrong order](../conventions/a-comparator-keyed-on-a-field-nothing-writes-returns-a-plausible-wrong-order.md) for (b) — where the finding question is not about the ordering logic at all, which was correct throughout, but about whether anything in production writes the key it sorts on.

## When to Apply

Whenever you write a test whose failure mode is *not catching something*, rather than *asserting a wrong value*. Those tests do not fail loudly when they stop working — they just quietly pass forever.

Eight checks, running in different directions — the first two on every change, the third only when a change renames something, the fourth only when the guard is an instrument whose output licenses a decision, the fifth only when the change adds a component that degrades instead of throwing, the sixth only when the artifact under test is also validated by something this repo does not own, the seventh only when a test asserts what state a screen is left in, the eighth only when a test asserts the request payload handed to a mocked client:

- **Test-first (does this test bind?):** delete the thing the test exists to catch, change nothing else, and confirm the *predicted test* goes red — a file-level red can come from a sibling failing for its own reasons, so isolate with `-t "<test name>"` ([the probe's own failure modes](../conventions/a-mutation-probe-must-vouch-for-the-tree-it-measured.md)). If you had to delete more than one thing to make it red, the control did not prove what you think.
- **Diff-first (does this guard have a test?):** enumerate the defensive lines the diff adds, and for each one delete it and check that *something* reddens. This is the only one that fires when coverage is missing entirely.
- **Rename-first (did I just empty a check in a file I am not looking at?):** when you change a string that tests can match on — a heading, a prompt marker, a sentinel, an error code, a log prefix — grep the *old* spelling across the test tree before committing. Zero hits is the goal. A surviving hit inside a negative assertion, an `indexOf`, or any comparison against a not-found sentinel is a live silent failure, and the suite will not tell you: those forms pass precisely *because* the needle stopped matching. The durable fix is to stop spelling it twice — export the string and have the test import it — keeping one deliberate literal where the exact wording is itself load-bearing.
- **Consumer-first (where did my plant list come from?):** when the guard is an instrument rather than a test — a comparator, extractor or scorer whose number licenses a merge, an enforcement flip, or a "stage 2 not needed" conclusion — ask of each plant whether it would have failed against the version of the instrument that existed *before the plant list was written*. If not, it is a restatement, not a control. Then ask the harder question: the matchers and the plants came from the same head, so derive a second list from what the *downstream consumer* reads, and pair every planted change the instrument must SEE with a benign transform it must stay QUIET on. Print per-dimension coverage alongside the result, because an empty set compares equal to an empty set for any input and a dimension that matched nothing scores as agreement.
- **Posture-first (what would the existing suites assert if this dependency were dead?):** when the change adds a component that **fails open** — keeps, marks, degrades, returns a neutral value, logs and continues — the usual alarm for a missing double is gone, so ask the question directly instead of running anything. Name the existing suites that reach the new component through a *default* dependency rather than an injected one (grep for the entry points, not for the new symbol — the new symbol does not appear in the file that reaches it), then state what those suites would assert if the dependency were removed outright. **"The same thing" is the finding.** Where the component already records its own degradation, the cheap durable fix is to assert on that record: pinning "the component reached a real verdict" on the happy path converts a silent absence into a red test, and is the same discipline as preferring an explicit flag over an inferred absence.
- **Authority-first (is this check aimed at the party that actually rejects?):** only when the artifact under test crosses into something this repo does not own — a provider API, a partner service, a runtime that validates before we do. Name every party that can reject the artifact, then ask which one the check reproduces and what tests the others. A check that models our half of a contract cannot see the half we do not own, and its fidelity is exactly what hides the gap. Where the other party can be asked cheaply, ask it — a script that submits the real artifact and reads the real refusal beats reasoning about its rules from documentation.
- **Provenance-first (where did this expected value come from?):** only when a test asserts a *state* rather than a computed output — what a screen shows after an error, what survives a cancel, what a retry starts from. For each such expectation, ask whether it was derived from a requirement (a spec, a ticket, the copy the user actually reads) or transcribed from a run of the code. A transcribed expectation binds perfectly and certifies the behaviour it found, so mutation testing endorses it and every check above it passes — the question is the only way in. The tell is a test name that editorialises the outcome as a virtue: **"clean state", "resets", "starts fresh" asserted after a failure are claims that the user loses their work**, and they should be read against what the product told the user would happen. Where the product makes a promise on screen — a retry offer, a preserved draft, a resumable upload — that copy *is* the requirement, and the test should assert the promise rather than the observed state. Where the state is meant to be *locked* rather than gone, assert that it is disabled: an absence assertion cannot tell "locked" from "wiped".
- **Readership-first (who else reads this payload?):** only when a test asserts the *arguments* passed to a mocked vendor client, SDK, or job runner. Ask what, other than the assertion itself, ever validates this shape. If the answer is "the `vi.fn()` I read it back from", the test cannot disagree with you and a green run is self-consistency, not correctness. Two repairs, both cheap. **Name the confusion:** wherever a wrong-but-plausible field exists — a sibling endpoint, an older API version, a neighbouring actor under the same provider — pair the positive matcher with `expect(input).not.toHaveProperty('<sibling field>')`; a positive assertion tracks whatever the code does, while the negative one is a standing statement about the vendor that the code has to keep satisfying. **Keep the builder real:** if the assertion is about a *value* a helper produces (a URL, a signature, a payload), mock only the boundary you must not cross and pull the helper through with `importOriginal`, or the assertion tests the stub's return value. And before writing a new call site, grep for the exact vendor identifier — not "a call to this provider", the same actor or endpoint string — because an existing call site makes the input shape a fact you copy rather than a decision you make.

The first two are scoped to the diff: skip them when the change is a straightforward behavior change whose tests assert the new output directly, since there the assertion and the behavior are the same thing, and keep them inside the diff, because mutating code the PR did not touch is a mutation-testing campaign — a different and much more expensive activity. That scoping is exactly why the third check exists: a rename empties checks that live *outside* the diff, so no amount of diligence within it can find them. The fourth is scoped differently again: it is not about the diff at all but about the provenance of the plant list, so it applies on an instrument's first run and on every re-run after one of its matchers is widened. The fifth is scoped to a *property of the thing added* rather than to the diff or the probe — it fires on any new fail-open component regardless of how well tested that component is in isolation, because isolation is exactly where it always looks covered. The seventh is scoped to a property of the *assertion* rather than of the code — it fires wherever a test pins user-visible state after something went wrong, and it is the only one of the seven that survives a check going red, because a red check is what it is designed to distrust. The eighth is scoped to a property of the *double* rather than of the code or the assertion — it fires wherever the value under assertion is consumed only by a test double, regardless of how tightly the matcher is written, because tightness is not the failing dimension.

## Examples

Both guards, working together, live in:

- `__tests__/lib/content/approval-gate-wiring.test.ts` — behavioral, partial mock, drives all six handlers, plus the completeness assertion
- `__tests__/lib/content/publish-surface-coverage.test.ts` — the backreferencing structural marker as the discovery backstop

Verifying the tightened marker rejects the false positive that defeated the loose one:

```
unenforced route matches marker (must be FALSE): false
enforced route matches marker (must be TRUE):  true
```

### The diff-first sweep, as run against PRs #456 / #457

Two guards in those PRs had no coverage at all. **Both files have since been deleted** — `src/lib/clients/sample-lens-saver.ts` in `50c208b1` and `src/components/clients/MasterLensStep.tsx` in `6b0075f2`, both on 2026-08-26 when the onboarding wizard was retired — so the paths in this section and the table below are a historical record of the sweep, not live pointers. `sample-lens-saver.ts:82`'s `delete priorPayload.is_definitive` defended a wholesale `{ ...priorPayload }` spread (line 76) from carrying forward a key a one-shot migration had just deleted — resurrecting it one save at a time on any row the migration missed. `savedDefinitive` in `MasterLensStep.tsx` (declared line 167, consumed in the `isDefinitive` derivation at 434-437) was unreachable because the `MasterLensCards` stub never fired `onSaved`. The surviving sibling of that first guard lives in `src/lib/clients/master-lens-saver.ts`, which is what the recipe above now mutates.

Each row is one edit, one targeted vitest run, then a restore:

| mutation | red tests |
|---|---|
| replace the whole `isDefinitive` ternary with just `masterLensDefinitiveSet && serverFlagDescribesDisplayed` | 3 of 32 — all three `savedDefinitive` tests |
| drop only `&& savedDefinitive.versionId === displayed.versionId` | 1 of 32 — the version-pin test |
| delete only `setSavedDefinitive(null)` from the `[masterLens]` prop-sync effect | 1 of 32 — the prop-supersede test |
| delete `delete priorPayload.is_definitive` from `sample-lens-saver.ts` | 1 of 7 |
| re-add `is_definitive: current.is_definitive` to `master-lens-saver.ts`'s payload literal | 1 of 8 |

Row 1 alone proves only that the three tests *touch* the mechanism — it is compatible with three tests all asserting the same thing. Rows 2 and 3 are what prove the two tests isolate different behaviors. Before the fix, rows 2-5 reddened nothing, because none of those tests existed.

The `objectContaining` blind spot, from the same review — this passed whether or not the payload still carried the key:

```ts
expect(spies.insert).toHaveBeenCalledWith(
  expect.objectContaining({ lens_id: LENS_ID, version_number: 6, is_definitive: true })
)
```

(ENG-388 has since folded that insert into one RPC, so this exact spy form is gone from the file.) The absence assertion is what actually reddens in row 5, sited in the `true` case where a resurrected `false` could not hide behind a truthiness check — today at `__tests__/lib/clients/master-lens-saver.test.ts:364`:

```ts
expect(rpcArgs(spies).p_json_payload).not.toHaveProperty('is_definitive')
```
 `__tests__/lib/clients/qa-lens-generator.test.ts:225` and `__tests__/lib/clients/master-lens-generator.test.ts` carry the same pairing with a comment explaining why `objectContaining` alone is not enough.

## Related

- [The ENG-122 post-mortem](../ui-bugs/master-lens-definitive-flag-reads-stale-json-payload-not-column.md) — the inert shipped fix whose fixture asserted a shape the server never emits
- [Deriving from a constant proves provenance, not truth](deriving-from-a-constant-proves-provenance-not-truth.md) — the tautological-assertion sibling
- [Adversarially re-review the fixes, not just the original diff](../workflow-issues/adversarially-re-review-the-fixes-not-just-the-original-diff.md) — PRs #456/#457 are a second data point: both untested guards were found in a later review round, after full green suites
- [A server-managed column guard must cover every write verb](../security-issues/server-managed-column-guard-must-cover-every-write-verb.md) — mutation-testing guard tests, one forged column per test
- [A test double that cannot express a failure makes that failure's handler untestable](../conventions/a-test-double-that-cannot-fail-cannot-exercise-failure-handling.md) — the fourth mechanism, where the gap is in the double rather than in the assertion
- [A gate proven non-vacuous by mutation testing can still be vacuous](../conventions/a-gate-proven-non-vacuous-by-mutation-testing-can-still-be-vacuous.md) — mechanisms 6-9, all found in a gate that had already been mutation-tested and declared proven. Mechanism 9 is the one that breaks the probe itself.
- [An optimistic close erases the state its own error path needs](../ui-bugs/an-optimistic-close-runs-the-cleanup-that-erases-its-own-error-path.md) — mechanism 14, the one case in the census where mutation testing *endorses* the defect, because the expectation was read off the implementation.
- [A non-vacuity gate cannot find a blind spot it was drawn from](../conventions/a-non-vacuity-gate-cannot-find-a-blind-spot-it-was-drawn-from.md) — the eleventh mechanism, and the only one upstream of the probe: a self-test that passed 8/8 certified a comparator's blindness rather than detecting it, and the corrected run inverted the merge decision it had licensed.
- [A guard that queries state its own request already wrote](../logic-errors/guard-predicate-queries-state-its-own-preceding-write-already-changed.md) — vacuity in a *production* conditional rather than a test, outside the twelve above: the predicate was unsatisfiable, so the branch it guarded ran unconditionally and no check on this page would have found it.
- [A presence assertion cannot tell an active panel from one animating out](a-presence-assertion-cannot-tell-active-from-animating-out.md) — a *second mechanism* of mechanism 8 above, not a cause of its own: the input does reach the path and the state does change, but the observable (presence in the DOM) is not a function of that state, because `AnimatePresence` defers the unmount. Repaired by changing the observable, never by changing the input.
- [A fail-open dependency left unmocked keeps the suite green](../conventions/a-fail-open-dependency-left-unmocked-keeps-the-suite-green.md) — the twelfth mechanism, and the one the diff-first sweep answers "yes" to while the blindness remains: the component's own unit suite covers it, and a *different* suite runs it inert on every execution.
- [A sibling actor's input field is accepted, billed, and returns nothing](../integration-issues/a-sibling-actors-input-field-is-accepted-billed-and-returns-nothing.md) — mechanism 15, the one that falls between 13 and 14: the outside authority does not refuse the artifact, it accepts it and bills for it, and the assertion's only reader is the test's own `vi.fn()`.
- [A mutation probe must vouch for the tree it measured](../conventions/a-mutation-probe-must-vouch-for-the-tree-it-measured.md) — the instrument's side of the test-first check: a `git checkout` restore silently reverts the uncommitted work under measurement, and a file-level red can be produced by a sibling rather than by the predicted test.
