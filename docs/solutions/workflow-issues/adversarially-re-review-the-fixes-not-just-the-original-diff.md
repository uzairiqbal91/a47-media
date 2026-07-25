---
title: "Adversarially re-review the fixes, not just the original diff — every round found a defect in the previous round's fixes"
date: "2026-07-25"
category: "workflow-issues"
module: "code review process"
problem_type: "workflow_issue"
component: "development_workflow"
severity: "high"
applies_when:
  - a code review produced a substantial set of fixes and the branch is about to merge
  - a reviewer-driven fix touches an authorization boundary, a compliance path, or a regression guard
  - deciding whether one review round is enough before merging
  - writing a commit message that claims a fix was verified
symptoms:
  - "Fixes applied from a review are merged without the fixes themselves being reviewed"
  - "A commit message asserts a guard was negative-controlled when the control proved something weaker"
  - "A later round discovers the previous round's fix was dead code or bound to the wrong thing"
tags:
  - code-review
  - multi-agent-review
  - adversarial-review
  - regression-guard
  - process
related_components:
  - testing_framework
  - documentation
---

# Adversarially re-review the fixes, not just the original diff — every round found a defect in the previous round's fixes

## Context

PR #438 (ENG-89) went through six review rounds before merging. The distribution of what each round found is the finding:

| Round | Scope | Outcome |
|---|---|---|
| 1 | The original diff (8 reviewers) | 20 findings; 2 dropped by validation |
| 2 | Round 1's fixes | 2 of those fixes were **wrong**; 3 more defects |
| 3 | Round 2's fixes | The gate was bypassable; 3 more |
| 4 | Round 3's fixes | A sixth publish surface was never gated at all |
| 5 | Round 4's fixes | The new regression guard was **vacuous** |
| 6 | Round 5's fixes | Clean — 4 P3 test-hardening items only |

The initial review found the most *items*. Rounds 2 through 5 found the most *severe* ones — including the only issue that let an explicitly rejected client piece publish live, and two fixes that changed nothing while appearing to work.

Had the loop stopped after round 1 (the normal stopping point), the branch would have merged with: a dead-code "fix" for the compliance-takedown bug, an approval gate bypassable by omitting one request field, one entirely ungated publishing surface, and a regression guard that could never fire.

## Guidance

**Treat reviewer-driven fixes as new, unreviewed code.** They are written fast, under the framing of the finding rather than the system, usually by whoever just absorbed a critique. That is not a state associated with careful work. A fix to an authorization boundary deserves at least the scrutiny the original code got.

**Run the loop until a round comes back clean, not until the finding list is empty.** The stopping condition is a round that finds nothing severe in the *previous round's changes*. Convergence here looked like: 20 items → 5 → 6 → 8 → 5 → 4-all-P3.

**Re-run the audit from scratch each round, do not diff against the previous round's conclusions.** Round 4 found the ungated WordPress route only because it re-enumerated every publishing surface rather than trusting round 3's list of five. An incremental reviewer inherits the previous round's blind spot; that is precisely the thing that needs re-deriving.

**Be specific about what a negative control must prove.** Rounds 4 and 5 both shipped a guard whose commit message claimed it was negative-controlled. The control deleted the guard *and* its now-unused import together, so red-on-delete proved only that *something* mattered. The instruction that actually worked was mechanical: *"keep the import, replace only the call with a hardcoded pass, run the full suite, it must fail."* Independent verification beats a self-attested claim, and prescribing the exact experiment beats asking for "a negative control."

**Ask the reviewer to refute, not to review.** The rounds that found the severe issues were framed as *"refute the claim that these fixes are safe to merge; only report what you can ground in quoted code or a reproduced result."* That framing produced reproductions rather than opinions — including a throwaway test proving a rejected piece published live with HTTP 200.

**Verify claims against production data where it is cheap.** Several findings were sized correctly only because production was queried: 73 of 87 unapproved workspace outputs satisfied the bypass precondition; 5 stored LinkedIn tokens made a "dead" code path live; zero regulated workspaces made a scary-looking finding latent. The same queries also *cleared* two findings that looked severe in the abstract.

## Why This Matters

Fixes made under review pressure fail in a specific way: they address the *described* symptom rather than the underlying condition, and they carry the reviewer's framing as an unexamined premise. Both wrong fixes here have that shape — one keyed on token presence because the finding said "no stored token," the other keyed on the request field the finding happened to mention.

They are also the changes least likely to be caught later. They arrive after the careful reading of the PR, they are small, and they are labeled "review fix," which reads as *already vetted*.

## When to Apply

Not every PR. The cost here was six rounds on a change touching authorization, compliance, and live client publishing.

Apply it when a review produced fixes that:

- touch an authorization or compliance boundary,
- add or modify a regression guard (a guard that does not bind is invisible),
- were written quickly in response to a finding rather than designed,
- or are numerous enough that they constitute a second diff in their own right.

For a small fix set with no security surface, one round plus the test suite is proportionate.

## Examples

The two wrong fixes, both from round 1, both caught by round 2:

**Dead-code fix.** The compliance-takedown fix added a `if (!access_token) return manualTakedown(...)` branch. `downloadTokenData` *throws* on a missing token, so the branch was unreachable — it replaced one dead branch with another and changed nothing, while leaving the genuinely dangerous with-token path untouched. See
[compliance takedown reported a post deleted that was still live](../logic-errors/compliance-takedown-404-as-already-gone-reports-false-deletion.md).

**Guard bound to the wrong input.** The approval gate keyed on the request body's `workspaceId`, so omitting that one field routed around it entirely. See
[every publish surface must enforce the approval gate](../conventions/publish-surfaces-must-all-enforce-the-approval-gate.md).

And the guard that could not fire, from round 4, caught by round 5:
[a structural test guard that greps for a helper name matches the import](../best-practices/structural-test-guards-that-match-the-import-not-the-call.md).
