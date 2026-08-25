---
title: "Compliance gate bypass: approved-artifact hash didn't cover the social caption"
date: 2026-06-23
last_updated: 2026-07-27
category: security-issues
module: compliance / publish-guard
problem_type: security_issue
component: service_object
symptoms:
  - "A regulated piece with approved-clean carousel slides could still publish a caption containing prohibited claims (e.g. guaranteed-returns language)"
  - "The social caption shipped to LinkedIn/X/PostForMe was read from the request body and never run through the advisory prohibited-phrase checker"
  - "The approved-artifact SHA-256 hash matched at publish, the gate reported the piece compliant, and the prohibited claim shipped with no block and no audit flag"
  - "The mandatory disclaimer was never applied to the caption surface"
root_cause: missing_validation
resolution_type: code_fix
severity: high
related_components:
  - "src/lib/compliance/publish-guard.ts"
  - "src/lib/compliance/check.ts"
  - "src/lib/compliance/gate.ts"
  - "src/app/api/social/post + linkedin/* + x/post routes"
tags:
  - compliance
  - gate-bypass
  - publish-chokepoint
  - caption-validation
  - approved-artifact-hash
  - prohibited-phrase
  - regulated-content
  - toctou
---

# Compliance gate bypass: approved-artifact hash didn't cover the social caption

## Problem

A fail-closed compliance gate for regulated finance content (UAE/DFSA) pinned the approved **editorial artifact** — carousel slides/copy plus image media — by SHA-256 hash at approval time and re-validated that hash at a single publish chokepoint (`assertPublishAllowed`). The hash guaranteed the *document* shipped exactly as the human approver signed it. But the social **caption** that actually goes out the door (LinkedIn `text`, X `tweet_text`, PostForMe `text`) is supplied fresh in the publish request body, after approval — and it was never hashed, never scanned by the prohibited-phrase checker, and never carried the disclaimer. A regulated piece with approved-clean slides could therefore publish a caption with prohibited claims, fully bypassing the gate.

## Symptoms

- A regulated carousel passes human approval — slides clean, disclaimer present (it rides in the rendered slides, which *are* hashed via the artifact's `media` field).
- At publish, the caller posts `{ content_output_id, text: "Guaranteed returns, zero risk!" }`.
- The chokepoint validates: status approved, artifact hash matches, ruleset fresh → publish proceeds.
- The prohibited claim ships in the live post. No audit flag, no block — the gate reported the piece compliant because the caption was outside everything it inspected.

## What Didn't Work

- **Fold the caption into the approved-artifact hash.** Freezes the caption at approval time and breaks the legitimate per-channel commentary workflow (LinkedIn caption != X caption, both written *after* approval). Wrong control for a post-approval field.
- **Derive the caption server-side from the artifact.** There is no caption in a carousel artifact — the slides carry the disclaimer and the caption is separate commentary. Nothing to derive.
- **Pass `format: null` to the advisory dimension.** `ruleAppliesTo` treats a null `dim.format` as matching *every* rule, so a null caption-check dimension would over-inject every format's rules (carousel-only rules firing on text pieces, etc.). The fix required deriving the *actual* artifact format.

## Solution

Gate the one field the approval can't cover — the caption — at the chokepoint, with a publish-time pre-screen using the same advisory checker, scoped to the artifact's real format. This is a pre-screen, not a second approval gate: only `fail`-severity phrases block (`warn` still ships), and the binding control remains the human approval over the artifact.

**Before** — `assertPublishAllowed` had no caption awareness; routes passed only IDs:

```ts
// publish-guard.ts
export async function assertPublishAllowed(
  client: DbClient, contentOutputId: string, actorId: string,
): Promise<PublishClearance> {
  // ...status / approval / hash / ruleset-stale checks only — caption never inspected...
}
const conflictCodes = new Set(['hash_mismatch', 'ruleset_stale', 'not_approved']);

// x/post/route.ts
await assertPublishAllowed(serviceClient, String(content_output_id), user.id)
```

**After** — a caption param + a `fail`-only prohibited-phrase pre-screen, scoped to the real format:

```ts
// publish-guard.ts
export async function assertPublishAllowed(
  client: DbClient, contentOutputId: string, actorId: string,
  captionText?: string | null,                       // NEW
): Promise<PublishClearance> {
  // ...status / approval / hash checks...
  let resolved: ResolvedRuleset | null = null;
  if (jurisdiction) resolved = await loadResolvedRuleset(client, effWorkspaceId, jurisdiction);

  // The caption is supplied at publish time and is NOT in the approved-artifact hash — without this
  // a regulated piece can ship a non-compliant caption alongside approved-clean slides.
  if (captionText && captionText.trim() && jurisdiction && resolved) {
    const report = runAdvisoryCheck(captionText, resolved,
      { jurisdiction, format: art.format, category: null });   // real format, NOT null
    if (report.status === 'fail') {
      const phrases = Array.from(new Set(
        report.flags.filter((f) => f.severity === 'fail').map((f) => f.match)));
      throw new PublishBlockedError('caption_prohibited',
        `the social caption contains a prohibited phrase (${phrases.join(', ')}) — cannot publish`);
    }
  }
  // ...ruleset-stale re-queue check...
}
const conflictCodes = new Set(['hash_mismatch', 'ruleset_stale', 'not_approved', 'caption_prohibited']);
```

The real format comes from `loadPieceArtifact`, derived from which columns are populated (no single format column exists on `content_outputs`):

```ts
// gate.ts — loadPieceArtifact
const isCarousel = data.content === 'CAROUSEL_FORMAT' || data.carousel_copy != null;
const format = isCarousel ? 'carousel' : data.video_url ? 'video' : data.audio_file ? 'audio' : 'text';
```

> **Update (2026-06-24, PR #279):** this same `format` precedence later proved unsafe to *gate* on — a row with both `carousel_copy` and `video_url` derives `'carousel'`, slipping past the video guard. `loadPieceArtifact` now also returns a `hasVideo = video_url != null` signal, and safety guards key off that, not the derived `format`. The caption pre-screen above still uses the derived format correctly (rule selection, not a safety gate). See [`fail-closed-compliance-guards-two-bypass-classes.md`](./fail-closed-compliance-guards-two-bypass-classes.md).

Caption threaded from the **five** chokepoint callers that supply a request-body caption. Do not read
"five" as the total: `assertPublishAllowed` has **seven** non-test callers — the content-feed dry run
(`src/app/api/content-feed/[id]/publish/route.ts`) and the agent's `publish_content`
(`src/lib/agent/agent-tools.ts`) pass no caption and fall back to the stored one. And the **six**
surfaces enumerated in
[`publish-surfaces-must-all-enforce-the-approval-gate.md`](../conventions/publish-surfaces-must-all-enforce-the-approval-gate.md)
are a *different* set, keyed on `blockedByApprovalGate`: it includes the WordPress route, which
deliberately never calls this chokepoint at all.

```ts
// social/post/route.ts — derive the actual to-publish caption
const baseCaption = extractCaption(output, payload)
const sourced = applyCaptionSources(output, baseCaption, platform)   // 422s a source-less derived piece
const captionToPublish = sourced.caption
clearance = await assertPublishAllowed(serviceClient, contentOutputId, user.id, captionToPublish)

// linkedin/post-{text,image,multi-image}/route.ts
await assertPublishAllowed(serviceClient, String(content_output_id), user.id, String(text ?? ''))

// x/post/route.ts
await assertPublishAllowed(serviceClient, String(content_output_id), user.id, String(tweet_text ?? ''))
```

> **⚠️ Update (2026-07-27, PR #468 / ENG-185): the two `String(… ?? '')` lines above are the exact
> expressions a P0 rode — do NOT copy them into a new route.** They were correct for a
> prohibited-phrase pre-screen and wrong the moment the chokepoint also had to judge *required* text.
> Two defects, one shape: the guard read one string and the platform received another.
>
> - **LinkedIn** truncated inside the poster, after the gate cleared. `truncateCommentaryForLinkedIn`
>   is a **tail** cut and the disclaimer is appended last, so the gate confirmed text LinkedIn then
>   removed. All three routes now truncate *before* the call
>   (`src/app/api/linkedin/post-text/route.ts` lines 142 and 161, and the image/multi-image siblings):
>
>   ```ts
>   const captionToPublish = truncateCommentaryForLinkedIn(sourced.caption)
>   const clearance = await assertPublishAllowed(serviceClient, String(content_output_id), user.id, captionToPublish)
>   ```
>
> - **X** splits the caption into a thread and attaches `body.media` to segment 1 only, so a
>   disclaimer in segment 2 is a *reply to* the picture. The call now takes a **fifth** argument
>   (`src/app/api/x/post/route.ts`, lines 183 and 187-193) — two inputs, not a narrowed one, because the
>   prohibited-phrase pre-screen must still see the whole thread:
>
>   ```ts
>   const shippedFirstSegment = splitIntoTweetSegments(sourcedTweet)[0] ?? sourcedTweet
>   const clearance = await assertPublishAllowed(
>     serviceClient, String(content_output_id), user.id,
>     sourcedTweet,         // whole thread — the prohibited-phrase pre-screen must see all of it
>     shippedFirstSegment,  // …but the disclaimer has to be on the tweet the picture rides
>   )
>   ```
>
> The full class — including the truthiness-fallback P0 inside the guard itself — is
> [`a-publish-gate-must-judge-the-string-that-actually-ships.md`](../conventions/a-publish-gate-must-judge-the-string-that-actually-ships.md).

Verified: `tsc --noEmit` clean, full Vitest suite 1048 pass, 15 new gate-orchestration tests. Shipped in PR #279. (The original commit SHA cited here was rebased away on merge — cite PRs, not SHAs.)

## Why This Works

- The chokepoint now inspects **every field that reaches the published output** — the artifact (via hash) *and* the caption (via the advisory checker) — closing the divergence between "approved" and "published."
- Reusing `runAdvisoryCheck` with the resolved in-force ruleset holds the caption to the *same* prohibited-phrase rules as the editorial copy, with no separate rule store to drift.
- Passing the real `art.format` (not `null`) keeps rule selection format-correct: `ruleAppliesTo` matches every rule on a null format, so the derived format prevents both under- and over-enforcement.
- It preserves the advisory model and the per-channel workflow: `warn` still ships, the caption is never frozen at approval, and the binding control stays the human approval over the artifact — the caption check is a fail-closed pre-screen for the one field approval can't cover. `caption_prohibited → 409` slots into the existing publish-blocked conflict semantics.

## Prevention

- **Enumerate the full published surface for every sign-off gate.** A hash over "the document" is insufficient the moment a channel adds fields at send time. For any approval/sign-off control, list *every* field that reaches the output (caption, title, commentary, thumbnail, alt text, link preview) and ensure the approved-artifact identity either **covers** it (in the hash) or **explicitly gates** it at the chokepoint. A field that is neither is a bypass.
- **Every new publish route that composes its own caption must pass it to `assertPublishAllowed` — and must pass the string that actually ships.** The param is optional for non-regulated no-op compatibility, so omitting it silently reopens the hole. A blanket "no 3-arg calls" CI grep would now be *wrong*: two callers (the content-feed dry run and the agent's `publish_content`) pass no caption **by design** and rely on the stored-caption fallback. The guards that exist instead are behavioral and route-specific: `__tests__/lib/compliance/linkedin-caption-truncation-order.test.ts` (the guard's string is byte-identical to the poster's) and `__tests__/lib/compliance/x-media-caption-guard-arg.test.ts` (args 4 and 5 are two *different* values).
- **Never let a transformation sit between the gate and the wire.** Truncation, thread splitting, template wrapping and appended sources all belong *before* the chokepoint call, or must be passed in as an explicit extra argument. And a fallback inside a gate must discriminate on argument **presence**, never truthiness — `''` is "this surface posts an empty caption", not "this surface passed none".
- **Watch "matches everything" defaults in dimension/scope filters.** A null/wildcard dimension that means "match all rules" is an over-enforcement footgun — derive the concrete value instead of passing null.

## Related Issues

- `docs/solutions/security-issues/social-media-posting-idor-cross-platform-hardening.md` — same publish routes and `content_outputs`→`runs` ownership model; different vulnerability class (cross-user IDOR), but the shared lesson is "untrusted publish-time input must be validated server-side." Its Known-Gap #4 (server-side caption validation) is now partially addressed *for regulated content* at this chokepoint (prohibited-phrase screening, not length).
- `docs/solutions/security-issues/fail-closed-compliance-guards-two-bypass-classes.md` — the **successor** to the Issue #264 sibling noted here. `video_url` is excluded from the approved-artifact hash for the same "hash doesn't cover everything that publishes" reason, so #264 added a fail-closed video guard (fixed in PR #279). That guard then revealed a deeper bug: keying on the *derived* `format` (see the snippet above) was bypassable because `'carousel'` wins precedence over `'video'` when both columns are populated — so the real fix gates on a `hasVideo` presence signal, not the format label. Read that doc when touching the format-derivation logic below.
- `docs/plans/2026-06-19-001-feat-gcc-finance-content-platform-plan.md` — the originating design (single publish chokepoint + pinned ruleset version + artifact hash) this learning hardens.
- `docs/solutions/conventions/a-publish-gate-must-judge-the-string-that-actually-ships.md` — the **successor** (2026-07-27, PR #468 / ENG-185). It generalizes this learning's remaining half: gating the caption is necessary but not sufficient, because the gate must judge the *byte-identical* string the platform receives. The `String(text ?? '')` call-site snippets above are the exact expressions its P0/P1s rode. Read it before adding a publish surface or any per-platform payload transformation.
