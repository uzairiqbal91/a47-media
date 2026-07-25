---
title: "A structural test guard that greps for a helper name matches the import, so deleting the call still passes"
date: "2026-07-25"
category: "best-practices"
module: "__tests__, src/lib/social"
problem_type: "best_practice"
component: "testing_framework"
severity: "high"
applies_when:
  - writing a structural test that asserts every file in a discovered set references some guard
  - adding a regression guard for a rule that must hold across several routes or modules
  - negative-controlling a test by deleting the thing it is supposed to catch
  - mocking a module with a factory in Vitest
symptoms:
  - "A guard is deleted from a route and the full test suite stays green"
  - "A negative control appears to prove a test binds, but it removed two things at once"
  - "A route 500s in tests instead of hitting the branch under test"
tags:
  - testing
  - regression-guard
  - negative-control
  - vitest
  - module-mock
  - vacuous-test
  - structural-test
related_components:
  - service_object
---

# A structural test guard that greps for a helper name matches the import, so deleting the call still passes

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

## Why This Matters

A vacuous guard is worse than no guard, because it is *believed*. Both wrong versions here shipped with a commit message asserting they were negative-controlled. The rule they protect — that no publish surface can post a client's rejected content — is one where the failure is silent and client-visible.

This generalizes past tests. The same shape appears wherever a check observes a proxy instead of the thing itself; see
[fail-closed compliance guards have two bypass classes](../security-issues/fail-closed-compliance-guards-two-bypass-classes.md)
and
[a server-managed column guard must cover every write verb](../security-issues/server-managed-column-guard-must-cover-every-write-verb.md).
"The identifier appears in the file" is a proxy for "the guard runs."

## When to Apply

Whenever you write a test whose failure mode is *not catching something*, rather than *asserting a wrong value*. Those tests do not fail loudly when they stop working — they just quietly pass forever.

The check: **delete the thing the test exists to catch, change nothing else, and confirm the suite goes red.** If you had to delete more than one thing to make it red, the control did not prove what you think.

## Examples

Both guards, working together, live in:

- `__tests__/lib/content/approval-gate-wiring.test.ts` — behavioral, partial mock, drives all six handlers, plus the completeness assertion
- `__tests__/lib/content/publish-surface-coverage.test.ts` — the backreferencing structural marker as the discovery backstop

Verifying the tightened marker rejects the false positive that defeated the loose one:

```
unenforced route matches marker (must be FALSE): false
enforced route matches marker (must be TRUE):  true
```
