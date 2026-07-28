---
title: "A third compliance-gate bypass: an edit voids the regulated approval store but not the legacy review_status the publish gate actually reads"
date: "2026-07-22"
category: "security-issues"
module: "src/lib/compliance"
problem_type: "security_issue"
component: "service_object"
symptoms:
  - "An approved non-regulated article is edited in place and stays review_status='approved', so it publishes with one click and no re-review"
  - "onContentEdited returns { voided: false, reason: 'no_piece' } for a non-regulated workspace and changes nothing"
  - "The AE4 'edit voids approval' unit test is green while the real approval store is untouched — the test mocks onContentEdited to return { voided: true }"
root_cause: "missing_validation"
resolution_type: "code_fix"
severity: "high"
related_components:
  - "background_job"
tags:
  - "compliance-gate"
  - "approval-void"
  - "review-status"
  - "guard-bypass"
  - "two-column-drift"
  - "content-outputs"
  - "publish-chokepoint"
---

# A third compliance-gate bypass: an edit voids the regulated approval store but not the legacy review_status the publish gate actually reads

## Problem

A content-mutation route (`edit-text`, added in PR #422) called `onContentEdited` to "void approval on edit" — and it does, but only on the **regulated** approval store (`compliance_pieces.status`). The **publish** chokepoint for **non-regulated** workspaces gates on a *different* column, the legacy `content_outputs.review_status`, which `onContentEdited` never touches. Because a non-regulated workspace has no `compliance_pieces` row at all, `onContentEdited` is a complete no-op there — so an already-`approved` article could be rewritten in place and remain `approved`, one click from publish with content nobody re-reviewed.

This is the **third** bypass class in the same fail-closed compliance family (see [`fail-closed-compliance-guards-two-bypass-classes.md`](./fail-closed-compliance-guards-two-bypass-classes.md)), and it has a distinct shape from the first two. Those were *guard-reads-a-steerable-proxy* bugs. This one is a **two-store drift**: the write path voids approval in store A while the gate that matters reads store B, and store A doesn't even exist for the common (non-regulated) case. Caught in the multi-agent review of PR #422 (cross-model agreement: the in-house `api-contract` reviewer and the Codex adversarial pass flagged it independently) and fixed in the same PR.

## Symptoms

- An `approved` **non-regulated** article is edited in place through the new WYSIWYG editor and keeps `content_outputs.review_status = 'approved'`, so `POST .../publish` accepts it immediately with no re-review.
- `onContentEdited(client, id, userId)` returns `{ voided: false, reason: 'no_piece' }` and mutates nothing, because there is no `compliance_pieces` row for a non-regulated workspace.
- The route's own "edit voids approval" test (AE4) passes while proving nothing about the real store — it mocks `onContentEdited` to unconditionally return `{ voided: true }`, so a green test coexisted with a live bypass.

## Root cause

Approval lives in **two disjoint stores**, and only regulated content uses the newer one:

- **Regulated** workspaces (a configured jurisdiction): the binding decision is `compliance_pieces.status`, advanced by an independent human approver through the compliance gate. `gate-intake.ts` creates a `compliance_pieces` row **only** for a regulated workspace — `if (!cfg?.jurisdiction) return { created: false, reason: 'not_regulated' }` (`src/lib/compliance/gate-intake.ts:49`). Non-regulated runs are a strict no-op.
- **Non-regulated** workspaces (the common/default case): approval is the legacy `content_outputs.review_status`, set to `'approved'` by the legacy review route — `review_status: action === 'approve' ? 'approved' : 'rejected'` (`src/app/api/content-feed/[id]/review/route.ts:88`; that route explicitly refuses to decide *regulated* content, `:69`).

`onContentEdited` only ever reads and writes `compliance_pieces`:

```ts
// src/lib/compliance/gate.ts:647 (line refs current at 824e563c)
export async function onContentEdited(client, contentOutputId, userId) {
  const { data } = await client
    .from('compliance_pieces')                         // :653 — the ONLY store it touches
    .select('...status...')
    .eq('content_output_id', contentOutputId)
    .maybeSingle();
  if (!data) return { voided: false, reason: 'no_piece' };   // :657 — non-regulated: no-op
  // ... EDIT_VOIDABLE_STATES.has(status) -> voidApprovalForEdit ...
}
```

The publish route's own approval gate for non-regulated content reads the *other* column (this check sits in the route, ahead of `assertPublishAllowed`, which is a strict no-op for non-regulated content):

```ts
// src/app/api/content-feed/[id]/publish/route.ts:93
if (co.review_status !== 'approved' && co.review_status !== 'published') {
  return NextResponse.json({ error: 'This content must be approved before it can be published.' }, { status: 400 })
}
```

So the void hits store A (`compliance_pieces`, absent), the gate reads store B (`review_status`, still `'approved'`), and the edited-but-unreviewed piece sails through. The plan's own requirements (R11/AE4) stated the void unconditionally, with no regulated-only carve-out — so this was a real contract violation, not just a theoretical gap.

## What didn't work

- **Relying on `onContentEdited` alone to "void approval."** It is correct for the regulated track, and its name invites the assumption that it is the whole story. It is not: it is silent (`no_piece`) for every non-regulated workspace, which is the majority path.
- **Trusting the AE4 unit test.** It mocked `onContentEdited` to return `{ voided: true }` and asserted it was *called* — proving the wiring, not the effect. A route test that mocks the very function whose real-world no-op is the bug cannot catch the bug. This is the "green-while-red verification path" the reviewers named.

## Solution

Void **both** approval representations at the single write path, in the same `content_outputs` update that persists the edit — never depend on `onContentEdited` to reach the legacy column it cannot see:

```ts
// src/app/api/content-feed/[id]/edit-text/route.ts (added in PR #422)
const VOIDABLE_REVIEW_STATES = new Set(['approved', 'pending_review', 'rejected'])

const contentUpdate: Record<string, unknown> = { content: nextContent }
if (typeof co.review_status === 'string' && VOIDABLE_REVIEW_STATES.has(co.review_status)) {
  contentUpdate.review_status = 'draft'   // legacy non-regulated void, in the SAME write
}
await service.from('content_outputs').update(contentUpdate).eq('id', co.id).eq('is_current', true).select('id')
// then, for the regulated track:
await onContentEdited(service, co.id, user.id)   // voids compliance_pieces.status when a piece exists
```

`'draft'` is a valid `review_status` — the CHECK constraint is `draft | pending_review | approved | rejected | published` (`supabase/baseline/0001_public_schema.sql:2289`). Only *decided/in-queue* states are reset; `'published'` and `'draft'` are deliberately left untouched (un-publishing on edit is a separate product decision). The regression test asserts the real column moves `approved -> draft` **without** mocking `onContentEdited`'s internals — the mock-hides-the-bug trap the original test fell into.

## Why this works

Two independent approval stores mean a void is only complete when it clears **every** store a publish gate might read. `onContentEdited` owns the regulated store; the route now owns the legacy store directly, in the same write that made the edit, so there is no window and no dependency on a helper that is blind to non-regulated rows. Writing `review_status` in the same statement (rather than a follow-up) also keeps it atomic with the content change and with the `is_current` compare-and-swap guarding concurrent supersede.

## Prevention

**Rule — when approval/authorization state is represented in more than one store, a "void" must clear every store the enforcement gate can read, and the void must live at the write path, not be delegated to a helper scoped to only one store.** Delegating to a well-named helper (`onContentEdited`) *feels* complete; verify which column the *gate* actually reads and confirm the void reaches it for every tenant class (here: regulated vs non-regulated).

Smell test, applied at any new content-mutation route: *"After my edit, which exact column does the publish/authorization gate read for a **non-regulated** workspace — and did my void write that column?"* If the void goes through a compliance helper, remember that helper returns `no_piece` (a silent no-op) for the entire non-regulated majority.

**Test at the real seam, not the mock.** A route test that mocks `onContentEdited` to return `{ voided: true }` asserts the call happened, not that approval was actually cleared. Assert the persisted `review_status` transition (`approved -> draft`) directly, with the compliance helper unmocked or its `no_piece` path exercised — otherwise the test is green precisely when the bypass is live.

```ts
// The assertion that would have caught this — no mock of the store under test:
contentRow = rowWith({ content: { body: WITH_SOURCES } }, /*is_current*/ true, /*review_status*/ 'approved')
await POST(req({ body: edited }), ctx)
expect(updates[0].vals.review_status).toBe('draft')   // the REAL legacy void, not onContentEdited's return
```

**Latent sibling — `regenerate-slide` shares the same gap, and as of 2026-07-27 it is STILL OPEN.** `src/app/api/content-feed/[id]/regenerate-slide/route.ts:86` calls `onContentEdited(service, co.id, null)` with the identical single-store void and no `review_status` reset. It was out of scope for PR #422 (it mutates carousel slides, a narrower surface), and no issue or plan tracks the follow-up.

Its blast radius has since widened. When this was written the only consumer of the stale `'approved'` was the content-feed publish route (an internal dry run). ENG-89 then shipped `blockedByApprovalGate`, which reads **the same legacy column** — `src/lib/social/verify-ownership.ts:57`: `if (output.review_status === 'approved' || output.review_status === 'published')`. All six outward-posting publish surfaces now gate on it (see [`publish-surfaces-must-all-enforce-the-approval-gate.md`](../conventions/publish-surfaces-must-all-enforce-the-approval-gate.md)). So a regenerated slide on an approved non-regulated carousel is one click from a client's live social accounts, not just from an internal status flip. Apply the same `review_status -> draft` reset there.

## Related Issues

- **Sibling (same family):** [`fail-closed-compliance-guards-two-bypass-classes.md`](./fail-closed-compliance-guards-two-bypass-classes.md) — bypass classes one and two (derived-classification precedence; detection-without-enforcement). This is class three: **two-store drift** — the void and the gate read different approval columns. Shared lesson across all three: verify the guard/void reads or writes the *actual* enforced state, not a proxy (class 1), a log (class 2), or the wrong store (class 3).
- **Class four (different directory):** [`../conventions/a-publish-gate-must-judge-the-string-that-actually-ships.md`](../conventions/a-publish-gate-must-judge-the-string-that-actually-ships.md) — post-guard transformation: the gate judges the right value about the right piece, but a truncation/split/substitution between the gate and the wire means the platform receives a different string. Filed under the conventions category rather than this one. Its shape is *temporal* (right value, wrong moment) where classes 1-3 are all *identity* (wrong label, wrong signal, wrong store).
- **Predecessor:** [`compliance-gate-ungated-social-caption-bypass.md`](./compliance-gate-ungated-social-caption-bypass.md) — the original "a field outside the guarded artifact carries content past the gate" bypass in this pipeline.
- **Source:** PR #422 (text content editing surface, ENG-31/32/33) — this was one of 10 P1s found in review and fixed before merge; the multi-agent review comment on that PR has the full set.
