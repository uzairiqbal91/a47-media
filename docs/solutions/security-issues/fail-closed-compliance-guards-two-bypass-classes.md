---
title: "Fail-closed compliance guards have two bypass classes: derived-classification precedence and detection-without-enforcement"
date: "2026-06-24"
category: "security-issues"
module: "src/lib/compliance"
problem_type: "security_issue"
component: "service_object"
symptoms:
  - "A regulated piece carrying both carousel_copy and video_url passes submit/approve/publish despite the fail-closed video guard"
  - "After approval the served video bytes can be swapped in place with no hash_mismatch at the publish chokepoint"
  - "A tampered audit row at/below the trusted checkpoint logs a P0 on the anchor cron but publishes for that workspace keep succeeding"
  - "regulated_video_unsupported returns HTTP 400 from submit/approve but 403 from publish for the identical condition"
root_cause: "logic_error"
resolution_type: "code_fix"
severity: "critical"
related_components:
  - "background_job"
tags:
  - "fail-closed"
  - "compliance-gate"
  - "audit-chain"
  - "derived-classification"
  - "regulated-video"
  - "checkpoint-invalidation"
  - "guard-bypass"
---

# Fail-closed compliance guards have two bypass classes: derived-classification precedence and detection-without-enforcement

## Problem

Two "fail-closed" guards in the Clients-section regulated-content pipeline were structurally *open*. Both followed the same anti-pattern: the guard observed a **proxy** for the dangerous condition rather than the condition itself, so the proxy could be steered (by a dual-populated row, or by a detected tamper that was only logged) and the guard slipped. Found in code review and fixed in PR #279 (closes #264, #265, #266).

**Instance A — regulated-video guard bypassed by derived-format precedence.** A regulated video piece must not be approvable/publishable until content-addressed video identity (#264) lands, because `video_url` is intentionally excluded from the approved-artifact hash (it legitimately swaps provider-CDN -> permanent Supabase reupload), so the hash cannot bind the served bytes — a post-approval byte swap is undetectable. The guard keyed on a *derived classification*, `format === 'video'`, where `format` is chosen by precedence in `loadPieceArtifact`:

```ts
// as of PR #279. The ladder has since gained a `graphic` branch — see the 2026-07-27 addendum
// under Rule 1, where the SAME expression produced a second instance of this exact bug.
const format = isCarousel ? 'carousel' : data.video_url ? 'video' : data.audio_file ? 'audio' : 'text';
```

A `content_outputs` row populated with BOTH `carousel_copy` AND `video_url` resolves to `format === 'carousel'`, so a guard reading `format === 'video'` never fires — yet the row still ships unhashed video bytes through approval and publish.

**Instance B — audit-chain checkpoint: detection without enforcement.** The publish hot path (`assertChainHealthyForPublish`) was made cheap by verifying only the chain *tail* past a trusted checkpoint `{seq, entry_hash}` that the hourly anchor cron advances after a clean verify. When the cron's full genesis->head re-walk detected a break it logged a P0 and skipped advancing — but **left the existing checkpoint pinned**. Because publish trusts everything at/below the checkpoint and only re-HMACs the tail, a tamper *at or below* the checkpoint stayed detectable (the P0 log) but not *blocking*: every publish kept trusting the stale checkpoint and never re-walked the tampered region.

A smaller defect rode along: `regulated_video_unsupported` mapped to inconsistent HTTP statuses — 400 on submit/approve (the `STATUS_BY_CODE[e.code] ?? 400` fallback) and 403 on publish (absent from the publish-guard `conflictCodes` set).

## Symptoms

- A regulated piece carrying both `carousel_copy` and `video_url` passes submit, approve, and publish despite the "fail-closed" video guard.
- After approval the served video bytes can be swapped in place with no `hash_mismatch` at the publish chokepoint.
- A tampered audit row at/below the trusted checkpoint produces a P0 log on the anchor cron, but publishes for that workspace keep succeeding.
- `regulated_video_unsupported` returns HTTP 400 from submit/approve but 403 from publish for the identical condition.

## What Didn't Work

- **Keying the video guard on `format`.** `format` is a derived label chosen by column-precedence; any higher-precedence column (`carousel_copy`) silently overrides it. The classification is not the hazard.
- **Excluding `video_url` from the hash and relying on `hash_mismatch` as the backstop.** By design `video_url` is not in the hash (legitimate CDN->Supabase swap), so `hash_mismatch` can never catch a video byte swap — the very thing that made a video-specific guard necessary.
- **Logging the broken chain and refusing to advance the checkpoint.** Not advancing stops the checkpoint moving *forward* over the bad region, but it leaves the *previous* checkpoint trusted, so the hot path still skips the tampered rows. Detection alone changed nothing on the enforcement path.

## Solution

**Instance A — gate on the condition, not the label.** Derive a `hasVideo` signal directly from byte presence, independent of the format precedence, and OR it into every guard site (submit, approve, publish backstop):

```ts
// loadPieceArtifact — src/lib/compliance/gate.ts:208 (current)
const hasVideo = data.video_url != null;   // independent of the format precedence below
// ...returned on PieceArtifact alongside format (gate.ts:163)

// submit (gate.ts:420) + approve (gate.ts:520) AND publish backstop (publish-guard.ts:138) — same predicate
if (isRegulatedVideoUnsupported(art.format) || art.hasVideo) {
  throw new GateError('regulated_video_unsupported', REGULATED_VIDEO_BLOCK_MESSAGE); // publish: PublishBlockedError
}
```

Map the code to one status everywhere — 409 (state conflict): add it to `STATUS_BY_CODE` (was falling through to `?? 400`) and to the publish-guard `conflictCodes` set (was 403).

**Instance B — wire detection to enforcement: invalidate the trust artifact on break.** Add `invalidateWorkspaceCheckpoint` (resets `checkpoint_seq=0`, `checkpoint_entry_hash=null`) and call it from the cron's `!result.ok` branch instead of merely logging:

```ts
// audit-store.ts — new
export async function invalidateWorkspaceCheckpoint(client, workspaceId) {
  const { error } = await client
    .from('compliance_audit_chain_head')
    .update({ checkpoint_seq: 0, checkpoint_entry_hash: null })
    .eq('client_workspace_id', workspaceId);
  // best-effort: on write failure log + return false; the cron re-detects + re-invalidates next run
}

// compliance-audit-anchor/route.ts — the !result.ok branch
console.error(`[P0][compliance-audit] BROKEN chain for ${workspaceId} ... invalidating checkpoint to force fail-closed full verify`);
await invalidateWorkspaceCheckpoint(client, workspaceId); // was: log + continue, checkpoint left pinned
```

With the checkpoint reset to seq 0, `loadWorkspaceCheckpoint` returns `{seq:0}`, so `verifyWorkspaceChainFrom` (and therefore `assertChainHealthyForPublish`) degrades to a full genesis verify, re-detects the break, throws `AuditChainBrokenError`, and blocks the publish.

## Why This Works

- **A condition cannot be steered; a label can.** `hasVideo = video_url != null` reads the exact hazard — "unhashable video bytes are present." No other column's value can change that boolean, so no precedence trick (carousel+video, text+video) reaches a guard site. The same predicate at submit, approve, AND publish closes the bypass at every door; the publish backstop additionally catches pieces approved before the guard existed.
- **Resetting the checkpoint converts a trusted-region tamper into a tail tamper.** The hot path's cheapness rests on trusting `seq <= checkpoint`. The only safe response to "the trusted region is compromised" is to stop trusting it. seq=0 forces full genesis verification — exactly the cold-path behavior, just slower until the chain is repaired — which re-detects and fail-closes. It is self-healing: a failed invalidate write is re-detected and re-invalidated on the next cron run.
- **Consistent 409** lets every caller treat the regulated-video refusal as one state-conflict contract instead of branching on which route returned it.

## Prevention

**Rule 1 — A fail-closed guard keys off the actual dangerous CONDITION, never a derived CLASSIFICATION another field can steer.** If a label is computed by precedence (`a ? x : b ? y : z`), do not gate safety on the label; gate on the underlying field that makes the situation dangerous. Smell test: *"Could populating an unrelated higher-precedence field flip this label and disarm the guard?"*

```ts
// A dual-populated output (carousel_copy AND video_url) must still trip the video guard,
// even though it derives format='carousel'.
const art = await loadPieceArtifact(client, dualCarouselPlusVideoOutputId);
expect(art.format).toBe('carousel');   // classification is steered...
expect(art.hasVideo).toBe(true);       // ...but the guard signal reads the real hazard
await expect(approvePiece(client, { pieceId, userId })).rejects.toMatchObject({ code: 'regulated_video_unsupported' });
await expect(assertPublishAllowed(client, dualCarouselPlusVideoOutputId, actor)).rejects.toMatchObject({ code: 'regulated_video_unsupported' });
```

> **Update (2026-07-27, PR #468 / ENG-185) — Rule 1 fired a SECOND time, on this same expression.**
> ENG-185 added three caption controls for regulated **graphics** (submit-inject, approve-refuse,
> publish-refuse) and keyed all three on `format === 'graphic'`. A graphic row that also carried
> `audio_file` took the graphic branch but derived `format='audio'` — the label and the branch
> disagreed — so all three controls silently disarmed while the caption still shipped
> (`extractBestText` returns `infographic_image.caption` first, unconditionally). A dual-populated
> `carousel_copy` row had the same effect through the carousel branch, which handed back
> `graphicCaption: null`.
>
> The fix is Rule 1 applied verbatim: `PieceArtifact.isGraphic` (`gate.ts:174`, derived at `:198`
> from the sentinel OR a populated stored caption) is now the guard signal, explicitly mirroring
> `hasVideo` one field up; `isCarousel` became `!isGraphic && …` (`:204`); and `format` was demoted
> to the ruleset dimension only. Enforcement sites: `gate.ts:434`/`:447` (submit), `gate.ts:534`
> (approve), `publish-guard.ts:233` (publish). Regression tests:
> `__tests__/lib/compliance/gate-graphic-caption-disclaimer.test.ts:385` and
> `__tests__/lib/compliance/gate-graphic-caption.test.ts:76`.
>
> **`loadPieceArtifact`'s format ladder is now a named recurrence site.** Two of its five branches
> have produced this bug. Treat any new guard that reads `art.format` as a defect until proven
> otherwise: add a presence field to `PieceArtifact` instead. The ladder is ordered so the label
> agrees with the branch taken, but that ordering is a comfort, not the guarantee — the guarantee is
> that no safety check reads the label at all.

**Rule 2 — Detection must be wired to ENFORCEMENT: a witness that detects tampering must revoke the trust artifact, not merely alert.** Any hot-path optimization that trusts a cached/checkpointed result is only safe if the process that can discover the cache is poisoned also *invalidates* it. A P0 log does not change what the hot path trusts.

```ts
// The anchor cron must reset the checkpoint on a detected break so the publish path
// degrades to full genesis verify (re-detects + blocks), not just log a P0.
const ok = await invalidateWorkspaceCheckpoint(client, WS);
expect(calls.updates).toContainEqual({ checkpoint_seq: 0, checkpoint_entry_hash: null });
// then: with seq=0, assertChainHealthyForPublish does a full verify and throws on the still-broken chain
```

**Tests added** (`__tests__/lib/compliance/`): `gate-orchestration.test.ts` asserts `loadPieceArtifact` flags `hasVideo` on a dual carousel+video output while `format` stays `'carousel'`, and that `approvePiece` + `assertPublishAllowed` both refuse it; `audit-store.test.ts` asserts `invalidateWorkspaceCheckpoint` resets `checkpoint_seq=0`/`entry_hash=null` and that a broken chain with no checkpoint still fail-closes via full verify.

## Residual Risks

- The regulated-video block is a *temporary* fail-closed posture (no video pieces ship at all) pending #264 folding content-addressed video identity into the hash. Until then, legitimate regulated video is unpublishable by design.
- `invalidateWorkspaceCheckpoint` is best-effort; a persistent write failure leaves the stale checkpoint. The 6h `FULL_REVERIFY_INTERVAL_MS` forced re-walk bounds, but does not eliminate, the window for a sub-checkpoint tamper to go un-re-walked between cron runs if invalidation keeps failing.

## Related Issues

- **Predecessor:** [`compliance-gate-ungated-social-caption-bypass.md`](./compliance-gate-ungated-social-caption-bypass.md) — that fix made `loadPieceArtifact` pass the *real* format; this learning shows the real format (`'carousel'` winning precedence) still wasn't enough for the video guard — you must gate on `hasVideo`, a presence signal independent of format precedence.
- **Family index (this doc is class 1 and 2; the numbering is self-declared, not a taxonomy):**
  class 3 — [`approval-void-wrong-column-legacy-review-status.md`](./approval-void-wrong-column-legacy-review-status.md),
  two-store drift: the void writes store A while the gate reads store B.
  class 4 — [`../conventions/a-publish-gate-must-judge-the-string-that-actually-ships.md`](../conventions/a-publish-gate-must-judge-the-string-that-actually-ships.md),
  post-guard transformation: the gate judges the right value at the wrong *moment*, and the platform
  receives a different string. Note class 4 lives under the conventions category, not this one.
- **Adjacent:** [`social-media-posting-idor-cross-platform-hardening.md`](./social-media-posting-idor-cross-platform-hardening.md) — same publish chokepoint/routes; shared lesson that publish-time input must be validated server-side.
- **Issues:** #264 (video-swap hash gap), #265 (full-chain re-verify hot-path), #266 (anchor cron genesis re-verify) — all closed by PR #279.
- **Design:** `docs/plans/2026-06-19-001-feat-gcc-finance-content-platform-plan.md`.
