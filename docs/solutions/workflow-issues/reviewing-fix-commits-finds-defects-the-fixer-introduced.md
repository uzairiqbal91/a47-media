---
title: "The reviewer-fixer is the least-reviewed author on the branch"
date: "2026-08-03"
category: "workflow-issues"
module: "code review process; scripts/summarize-sweep.ts; src/lib/content/claim-check-config.ts; src/lib/agent/__tests__/read-image-url.test.ts; __tests__/api/claim-check-override-surfaces.test.ts"
problem_type: "workflow_issue"
component: "development_workflow"
severity: "high"
applies_when:
  - running a second or third adversarial review round over a PR's own review-fix commits, not just the original diff
  - a fix imports a symbol into a module-level const evaluated at import time, in a dependency graph whose tests factory-mock that module
  - an editing tool or scripted patch writes to a .ts or .js source file and the diff needs a byte-level sanity check
  - a review round replaces an existing negative assertion instead of adding a new one alongside it
  - deciding whether a green suite and a clean type-check are enough to merge fix-of-fix commits without another pass
symptoms:
  - "A factory-mocked test file collects 0 tests after an unrelated fix adds an import to the module it mocks"
  - "A .ts source file is reported as binary by git and disappears from the diff view"
  - "The suite still passes after a review round, but the not.toMatch guarding the more dangerous branch was replaced rather than kept"
  - "A fix written to close one review finding re-opens the exact bug it was meant to close, through its own fallback path"
  - "A fix lands at one call site while a structurally identical sibling call site is missed entirely"
tags:
  - code-review
  - adversarial-review
  - multi-agent-review
  - review-fixes
  - regression-guard
  - mutation-testing
  - module-mock
  - vitest
  - git-binary-detection
related_components:
  - testing_framework
  - tooling
---

# The reviewer-fixer is the least-reviewed author on the branch

## Context

PR #489 (ENG-171, merged as `4d45aa40`) recalibrated the publish-time claim-check gate — the LLM
judge that decides whether a factual article may reach a client's live WordPress site — and added a
human operator override for an adverse verdict. Review ran as 10 local reviewer personas plus an
independent cross-model adversarial pass (Codex, `independence_verified: true`). Then the *fix
commits* were reviewed, twice more.

| Round | Scope | Outcome | Commit |
|---|---|---|---|
| 1 | The original diff | 26 raw findings -> merged/deduped -> 8 to an independent validation gate -> **6 confirmed, 2 rejected** | `ff53afcf` |
| 2 | Round 1's fix commit | **1 blocker**: a round-1 fix re-opened the exact bug it was written to close, through its own fallback | `ace82b4d` |
| 3 | Round 2's fix commit | No blockers, but round 2 had **replaced** a safety assertion instead of adding one | `d95d9f2c` |

The pattern that matters is not "more rounds find more bugs." It is that **three of the defects
found in rounds 2 and 3 did not exist before review started.** The reviewer-fixer wrote them, while
fixing.

This is a recurrence with a well-documented history in this repo. Three prior multi-round reviews —
PR #468 (ENG-185, 4 rounds), PR #479 (5 rounds), PR #467 (ENG-184, 4 rounds) — each found at least
one real P0/P1 *inside the previous round's own fix* (session history). The existing writeup
[adversarially re-review the fixes](adversarially-re-review-the-fixes-not-just-the-original-diff.md)
covers fixes that **didn't work**. This one covers fixes that **broke something else**.

## Guidance

**Review the fix commit as a diff in its own right, and diff it against the finding it claims to
close.** A fix that touches more than the finding asked for is the signal. The P3 in round 1 asked
only for a *comment* to be corrected; the fix changed an import.

### Three mechanisms seen in this review

**1. Widening a module's import surface breaks every exhaustive mock of it.**
To fix a P3 about an inaccurate comment, the fixer imported `HAIKU_MODEL` from `@/lib/ai/openrouter`
into `src/lib/content/claim-check-config.ts`. That module's `CLAIM_CHECK_CONFIGS` is a module-level
const evaluated at **import time**, and `claim-check.ts` imports it.
`src/lib/agent/__tests__/read-image-url.test.ts:20-22` replaces `@/lib/ai/openrouter` with a factory
declaring exactly one export:

```ts
vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouterVision: (...a: unknown[]) => visionMock(...a),
}))
```

The suite failed at module load with `No "HAIKU_MODEL" export is defined on the
"@/lib/ai/openrouter" mock` and **collected 0 tests** — a whole file silently gone, on a change whose
entire purpose was a comment. Reverted to the literal, with the reason recorded at the site
(`src/lib/content/claim-check-config.ts:426-430`).

The rule: adding an import to a module transitively imported by tests that *factory-mock* that
dependency is a breaking change to those tests. It costs nothing when the mock uses
`importOriginal`; it is fatal when the mock is exhaustive. And zero-collected is not a red
assertion — it can read as "suite passed" in a summary line.

**2. A NUL byte in a text file makes the file invisible to review.**
While writing round 2's fix, an editing tool wrote a literal `0x00` into `scripts/summarize-sweep.ts`
— caught by a repo-wide scan in the working tree, so it never reached `ace82b4d`. The same defect had
already reached git once inside this PR: `scripts/remutate-corpus.ts` carried two NULs from feature
commit `12c888c1` until round 1's fix `ff53afcf` stripped them. Git classifies such a file as binary,
so it drops out of every diff and cannot be reviewed at all — which is how it survived from `12c888c1`
to review in the first place. Detect it mechanically, on the fix commit and not just the original
diff, and scan the working tree before committing rather than the commit after:

```python
import subprocess
files = subprocess.run(['git','ls-files','-z'], capture_output=True).stdout.split(b'\0')
bad = [p for f in files if f and (p := f.decode()).endswith(('.ts','.tsx','.md','.json'))
       and b'\x00' in open(p,'rb').read()]
```

**3. Replacing a negative assertion is a silent deletion.**
Round 2 swapped the judge-outage branch's `not.toMatch(/publish it anyway/i)` for a *different*
negative. The suite stayed green and the coverage number did not move, but the outage message could
have regained the forbidden phrase — the branch where a fail-open is most dangerous, because a judge
outage is exactly what fail-closed exists to prevent. Round 3 restored it; both negatives now sit on
that branch (`__tests__/api/claim-check-override-surfaces.test.ts:499-508`):

```ts
expect(String(result.error)).toMatch(/not overridable by anyone/i)
expect(String(result.error)).not.toMatch(/only a person may overrule it/i)
expect(String(result.error)).not.toMatch(/publish it anyway/i)
```

On a safety branch, negatives are **additive**. If a fix removes one, the removal needs its own
justification, and "I replaced it with a better one" is not one.

### Three more, from prior reviews in this repo (session history)

**4. The fix lands at one call site and misses a structurally identical sibling.** PR #468 fixed
LinkedIn's caption-truncation-after-the-guard in round 1; X's caption-*splitting* sibling was missed
entirely until round 2, where the disclaimer landed in the second tweet — never the one carrying the
image.

**5. The fix regresses an unrelated happy path.** PR #468 round 2's caption-extraction addition
broke the ordinary "post an image with no caption" flow.

**6. The fixer reproduces the very defect class an earlier round already caught.** PR #479 round 2
found a render budget checked between `await`s but never threaded into the bounded call. Round 4
found the *same* defect, in the WordPress upload loop, in a different file — with the correct
pattern sitting one file away in the same PR. Now a standing convention:
[a budget checked between awaits does not bound the call](../conventions/a-budget-checked-between-awaits-does-not-bound-the-call.md).

### Mutation-test every guard the fix adds — per guard, not per batch

After adding assertions that `overridable` is true only for a completed adverse verdict, the fixer
flipped `overridable: false` -> `true` on the judge-failure branches and confirmed exactly **3 tests
went red**, then restored. The count is part of the claim: "the suite went red" only proves
*something* bound.

The established recipe (session history): back the file up, apply a mutation that reverts exactly the
property the new test claims to check, run that test and confirm it fails, restore, confirm green.
PR #467 built a small reusable mutation-runner and proved all 19 guards across two rounds. This is
not ceremony — it has repeatedly found guards that never bound:

- an assertion on the wrong object key (`report` vs the real `advisoryReport`), so `undefined !== 'fail'` passed regardless;
- an input value that makes the mutated and unmutated code produce identical output;
- fixtures that always hit a fallback path (4-byte image buffers that always failed real decoding);
- a filter condition made structurally unreachable by pagination order — found *only* because mutating it produced no failure.

Note *why* a guard is needed where it sits: the route-level suite mocks `@/lib/content/claim-check`
wholesale, so it pins how a surface *reacts* to the bit and says nothing about how the bit is
produced. The derivation assertions therefore live at the derivation
(`src/lib/content/__tests__/claim-check.test.ts:518-636`).

**A verification step that checks a proxy rather than the property is itself a vacuous guard**
(session history) — a staged-file check that counted file *names* passed while a concurrent session's
edits rode along in the same `git add`, because it never diffed content.

### Send contested findings to an independent validation gate, and count the rejections as output

Two of eight were rejected, and both rejections were load-bearing:

- *Peer finding:* partial vote-failures could unlock the operator override. **Rejected** —
  unreachable under the shipped configuration, which is `judgeTrials: 1`
  (`src/lib/content/claim-check-config.ts:297`), and the behavior was documented and tested anyway.
- *Security finding:* a client-supplied `title` escaped the acknowledged body hash. **Rejected** —
  byte-identical to base (pre-existing), and no shipped client sends the field.

Fixing either would have been churn on the branch that carried the real risk. When a validator
rejects a finding, re-verify and downgrade honestly rather than arguing or silently complying — PR
#467's agent traced a rejected P0 itself, found the validator right in the common case but not in one
edge case, and recorded the downgrade with its reasoning (session history).

## Why This Matters

Fixes written under review pressure arrive with three properties that make them uniquely dangerous:
they are framed by the finding rather than the system, they are labeled "review fix" (which reads as
*already vetted*), and they land after the careful reading of the PR is over. Nobody is assigned to
them.

The round-2 blocker is the sharpest illustration. Sweep rows used to be keyed on `configName` alone,
but a name points into a registry that moves — `shipped` meant Sonnet 4.5 in one result file and
Opus 5 in another, **changed inside a single PR**. Pooling them printed one row (19/102 false flags,
95% detection) belonging to *neither* configuration, and it looked like an ordinary result. Round 1
fixed it by keying on the resolved configuration (`scripts/summarize-sweep.ts:72-77`). But the
fallback for legacy unstamped files keyed on `basename(file)` — and this repo uses git worktrees, so
two files named `run.json` re-pooled into one averaged row with a single filename above it. **The fix
re-opened its own bug through its own fallback.** Row identity is now the full path; only the printed
label is the basename, and only when it does not collide
(`scripts/summarize-sweep.ts:124-128`, `:152-160`).

That defect lived in the *measurement* apparatus — the mechanism whose entire job is to assert the
gate is good. A phantom row there does not fail loudly; it prints a plausible number that licenses a
publish decision.

**Proving you caused nothing is not proving anything is safe.** `main` was red on 3 of its 4 GitHub
Actions workflows throughout this review (`unit`, `static-guards`, `integration`; only
`migrations-fresh-replay` green). Of 13 failing assertions on `main`, 4 were real problems — one a live
user-facing bug where the agent tells operators a QUEUED graphic was created — 8 were stale, and 1
was a false positive inside the guard itself. Fixes for 6 of them were already open as PRs #486 and
#487 (both still open as of writing) the entire time. Full treatment:
[a red main turns "inherited failure" into a rubber stamp](a-red-main-turns-inherited-into-a-rubber-stamp.md).

Two methodological notes make an attribution claim trustworthy at all:

- **Compare failing test NAMES, not counts.** Extract from CI with `gh run view <id> --log-failed`,
  strip ANSI, regex `×\s+(.+?)\s+\d+ms$`, and `diff` the two sets.
- **Run both sides uncontended.** Several `waitFor`-heavy suites flake under CPU contention: two runs
  of *identical* code produced 8 failures and 12. A count comparison across a contended run is noise
  wearing a number's clothes.

## When to Apply

Not on every PR. Three rounds is the right price for a branch that moves a publish gate on a client's
live site, or one that changes how a system measures itself.

Re-review the fix commit when it:

- touches an authorization, compliance, or publish boundary;
- adds or modifies a regression guard (a guard that does not bind is invisible);
- changes measurement, calibration, or reporting code — a wrong number is quieter than a wrong
  behavior and carries more authority;
- adds an import to a module in a widely-mocked dependency graph;
- was written quickly in response to a finding rather than designed.

**The stopping rule, as practised across PRs #468, #479 and #467** (session history): keep running
adversarial rounds against the previous round's diff for as long as a round finds a real P0/P1; stop
once a round returns clean *and* all gates are green. Remaining P2/P3s found in that final clean round
are still worth fixing before merge — they are cheap — but do not by themselves buy another round.

Stop when a round finds nothing severe **in the previous round's changes** — not when the finding
list empties. For a small fix set with no safety surface, one round plus the suite is proportionate.

A cross-model pass that times out is degraded coverage, not a blocker: proceed on the local team's
findings and report the gap rather than recording the round as fully covered.

## Examples

**A fix that exceeded its finding.** Finding: a comment inaccurately claimed a model id was pinned in
`openrouter.ts`. Correct fix: edit the comment. Actual fix: import the symbol, which broke an
unrelated suite into collecting 0 tests. The reverted state now carries its own reason so the next
person does not re-attempt it (`src/lib/content/claim-check-config.ts:426-430`):

> Haiku is written as a LITERAL rather than imported from `openrouter.ts` on purpose. This registry
> is a module-level const evaluated at import time, and `claim-check.ts` imports it, so importing a
> symbol here forces every test that partial-mocks `@/lib/ai/openrouter` to add that export or fail
> at module load — which is exactly what happened when it was tried (`read-image-url.test.ts`
> collected 0 tests). […]

**A guard proven non-vacuous.** Flip `overridable: false` -> `true` on the judge-failure branches of
`checkClaims`, run the suite, confirm exactly 3 tests go red, restore, confirm green.

**A validation gate that subtracts.** The vote-failure override finding was correct in the abstract
and unreachable in the shipped configuration — `SHIPPED_CLAIM_CHECK_CONFIG` is `judgeTrials: 1`
(`src/lib/content/claim-check-config.ts:294-301`), and `assertConfigSane` refuses an even trial count
outright (`:503-507`). Recording the rejection with its reason is more durable than a silent
"won't fix": the next reviewer will find the same shape.

## Related

- [Adversarially re-review the fixes, not just the original diff](adversarially-re-review-the-fixes-not-just-the-original-diff.md)
  — the prior form of this learning, on fixes that changed nothing.
- [A red main turns "inherited failure" into a rubber stamp](a-red-main-turns-inherited-into-a-rubber-stamp.md)
  — the attribution half, from the same review.
- [A budget checked between awaits does not bound the call](../conventions/a-budget-checked-between-awaits-does-not-bound-the-call.md)
  — the defect class a fixer reproduced twice in one PR.
- [Structural test guards that match the import, not the call](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md)
  — vacuous guards, from an earlier instance of this pattern.
- [A labeled corpus must be frozen before anyone labels it](../best-practices/a-labeled-corpus-must-be-frozen-before-anyone-labels-it.md)
  — the measurement discipline the summarizer bug threatened.
- PR #489 (ENG-171, merged `4d45aa40`); fix commits `ff53afcf`, `ace82b4d`, `d95d9f2c`. PRs #486 and
  #487 remain open.
