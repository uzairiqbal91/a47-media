---
title: "Every publish surface must enforce the approval gate, and the gate must key on server state — there are SIX surfaces, not five"
date: "2026-07-25"
category: "conventions"
module: "src/lib/social, src/app/api/social, src/app/api/linkedin, src/app/api/x"
problem_type: "convention"
component: "authentication"
severity: "high"
applies_when:
  - adding a route, agent tool, or server action that can post a content_output to a real platform
  - reviewing a change that touches publish authorization, review_status, or client_workspace_id scoping
  - reasoning about which routes can reach a client's live social account or WordPress site
  - writing a guard whose condition comes from anything the caller supplies
tags:
  - publish-gate
  - approval-gate
  - review-status
  - client-workspace-id
  - chokepoint
  - social-posting
  - wordpress-publish
  - authorization
related_components:
  - service_object
  - documentation
---

# Every publish surface must enforce the approval gate, and the gate must key on server state — there are SIX surfaces, not five

> **Current state (30 Nov 2026, ENG-2486).** The six-route table below is history. The LinkedIn and X routes are gone (ENG-2391), and `/api/social/post` hands its whole stack to `preparePublish` in `src/lib/social/publish-headless.ts`. That function is shared by the agent, MCP `post_it`, `/api/v1/.../publish/social`, the morning sweep and the image social route. Two files now submit editorial pieces: `publish-headless.ts` and the WordPress route. Both call **`checkContentGates`**, which runs the approval gate, the cancelled-plan stamp, pictures pending and carousel QA, in that order. The order in §3 is also out of date: since ENG-536, approval comes **before** the source gate, so a draft never buys a paid claim-check call. `publish-surface-coverage.test.ts` now fails when any file under `src/lib` talks to a posting platform without being listed as a content publisher or named as something else, with the reason.

## Context

PR #438 (ENG-89) added an editorial approval gate: client-workspace content must be `approved` or `published` before it can ship to a real platform. `/api/content-feed/[id]/publish` had enforced this for its internal dry run since it was written, but the routes that actually post to live accounts did not — so a staff operator could post a client's draft, or an explicitly **rejected** piece, to that client's real accounts.

Getting the gate right took four review rounds, and each round failed the same way: the gate existed but did not actually bind. This doc records the three properties a publish guard needs in this repo, because each was learned by shipping a version that lacked it.

## Guidance

### 1. There are SIX platform-submitting surfaces

Enumerate them before claiming a publish-side guard is complete:

| Route | Reaches | Also calls `assertPublishAllowed` |
|---|---|---|
| `src/app/api/social/post/route.ts` | Post for Me -> all six social platforms | yes (`:163`) |
| `src/app/api/linkedin/post-text/route.ts` | LinkedIn (legacy direct) | yes (`:161`) |
| `src/app/api/linkedin/post-image/route.ts` | LinkedIn (legacy direct) | yes (`:237`) |
| `src/app/api/linkedin/post-multi-image/route.ts` | LinkedIn (legacy direct) | yes (`:243`) |
| `src/app/api/x/post/route.ts` | X (legacy direct) | yes (`:187`, with the media-segment 5th arg) |
| `src/app/api/social/wordpress/publish/route.ts` | The **client's own** WordPress site | **no** — see §4 |

**Six is not seven.** These six are the surfaces that must call `blockedByApprovalGate`. The compliance chokepoint has a *different*, overlapping caller set of **seven**: the five above that pass a request-body caption, plus two that pass none — the content-feed dry run (`src/app/api/content-feed/[id]/publish/route.ts:138`) and the agent's `publish_content` (`src/lib/agent/agent-tools.ts:1275`). WordPress is in the six and in neither half of the seven. Comments in `publish-guard.ts:216` and `graphic-caption.ts:109-110` say "five of the six", which conflates the two sets; treat this table as the enumeration.

**The WordPress route is the one that gets missed**, and it is the most consequential. It is the only surface that is *workspace-exclusive* — it refuses content with a NULL `client_workspace_id` outright — so it handles nothing *but* the content class the gate exists to protect, and it publishes with the client's own credentials to the client's own site. It was left ungated through three rounds of review precisely because "social publishing" framing does not evoke it.

The four LinkedIn/X legacy routes are reached only from `XPostModal` (`src/components/library/XPostModal.tsx:150`) and `LinkedInPostModal` (`src/components/library/LinkedInPostModal.tsx:148-151`) — and **no component imports either modal**; `UnifiedPostModal` is the live composer. The routes themselves remain **deployed and callable**. Orphaned-in-the-UI is not the same as unreachable.

A guard on five of six is not a chokepoint: `verifyContentOutputOwnership` admits the run's publisher, and a workspace owner is normally exactly that publisher — so an operator refused on one route can simply use another.

### 2. Key the gate on server state, never on a request field

The first version gated on the request body's `workspaceId`:

```ts
// WRONG — bypassable by omitting one key
if (workspaceId && output.review_status !== 'approved' && ...) { return 400 }
```

Omitting `workspaceId` routed the request to `verifyContentOutputOwnership` instead, which succeeds for the run's publisher — and a workspace owner is normally that publisher. At the time, 73 of 87 unapproved workspace outputs in production satisfied that condition.

The gate now keys on the row's own column (`src/lib/social/verify-ownership.ts:55`):

```ts
const workspaceId = output.client_workspace_id
if (!workspaceId) return { blocked: null, exemptedAsRegulated: false }
```

This is a specific instance of the general anti-pattern already documented in
[fail-closed compliance guards have two bypass classes](../security-issues/fail-closed-compliance-guards-two-bypass-classes.md):
**the guard observed a proxy for the dangerous condition rather than the condition itself.** A request field is a proxy for "this is client content." The row's `client_workspace_id` *is* that condition. When a guard's input is steerable by the caller, it is not a guard.

### 3. Order matters in both directions

The gate sits at one specific point in all six routes:

```
source-provenance 422  ->  APPROVAL GATE 400  ->  [every payload transformation]  ->  assertPublishAllowed / beginPublishing  ->  claim  ->  submit
```

- **After** the ENG-90 source gate, or it shadows those 422s and the source-verification refusals stop being observable (an earlier revision did exactly this and broke the behavioral coverage that proves the source gate fires).
- **Before** `assertPublishAllowed` / `beginPublishing` — `beginPublishing` moves a regulated compliance piece to `publishing`, and refusing after that strands it in flight with no channels to settle it.
- **Before** `tryClaimPostUpload`, so a refusal never leaves a `content_output_posts` row stranded at `uploading` (which would 409 every later legitimate publish of that output).
- **And every transformation of the outgoing payload must land before the chokepoint** — truncation, thread splitting, template wrapping, appending sources or hashtags, normalization, or substituting a stored value. `assertPublishAllowed` judges a string; if the poster transforms that string afterwards, the gate cleared text the platform never received. ENG-185 / PR #468 shipped three instances of exactly this and now states the rule in place at all three LinkedIn routes (`src/app/api/linkedin/post-text/route.ts:137-142` and siblings):

  ```ts
  // Truncate HERE, before the chokepoint — not inside the poster. LinkedIn's 3000-char cut takes
  // the TAIL, which is exactly where ENG-185 appends a graphic's mandated disclaimer […]
  const captionToPublish = truncateCommentaryForLinkedIn(sourced.caption)
  ```

  Note this constraint is stated against **the chokepoint, not the approval gate** — the three LinkedIn routes truncate *before* the approval gate (`post-text:142` precedes `:154`), while `/api/x/post` computes its media-bearing segment *after* it (`:183` follows `:161`). Both are correct; only the position relative to `assertPublishAllowed` is load-bearing. Where a surface fragments the payload so the transformation cannot be moved, the fragment is passed to the chokepoint as an **additional** argument rather than replacing the original (`src/app/api/x/post/route.ts`, lines 187-193, passes the whole thread *and* the first segment). The full rule, the fallback corollary, and the review checklist live in [a publish gate must judge the string that actually ships](a-publish-gate-must-judge-the-string-that-actually-ships.md).

### 4. Regulated workspaces are exempt from this gate only where compliance takes over

A regulated workspace's approval is recorded through the compliance gate, which never writes `review_status` — `/api/content-feed/[id]/review` explicitly refuses to set it for one. So blocking on `review_status` would make regulated publishing unreachable.

The five social routes therefore pass a real `isRegulatedWorkspace` lookup and let `assertPublishAllowed` govern. The WordPress route passes `async () => false` instead, because it has **no** compliance chokepoint — exempting a regulated workspace there would leave the piece governed by nothing at all. Requiring approval is the safe direction; see ENG-172 for wiring compliance into that route.

Because the two gates resolve the workspace from different columns (`content_outputs.client_workspace_id` vs `runs.client_workspace_id`, with nothing enforcing equality), the helper returns `exemptedAsRegulated` so each caller can fail closed when the compliance guard disagrees.

## Why This Matters

The failure is silent and client-visible: a piece a client explicitly **rejected** gets posted to their real social account or their live website. There is no error, no retry, no log — the publish simply succeeds. Recovery is a manual takedown plus a conversation with the client.

The gate is also only as strong as its weakest surface. Five correct routes and one ungated one is worth approximately nothing, because the actor the gate targets can reach the ungated one.

## When to Apply

Any time you add a route, agent tool, or server action that can cause a `content_output` to reach a real destination. Concretely: if it calls `createPost`, `publishToWordPress`, `api.linkedin.com/rest/posts`, or `api.x.com/2/tweets`, it needs the gate.

Two guards enforce this, and both are load-bearing:

- `__tests__/lib/content/approval-gate-wiring.test.ts` — drives all six handlers with a `rejected` piece and asserts 400 + no claim + no submission. It uses a **partial** module mock so the real gate runs. It also asserts its handler list equals the structurally discovered surface set, so a seventh route cannot skip the behavioral proof.
- `__tests__/lib/content/publish-surface-coverage.test.ts` — a structural marker as a discovery backstop for new routes.

Note that `executePublishContent` in `src/lib/agent/agent-tools.ts` enforces the same rule inline rather than through the helper, and lives outside `src/app/api` so the structural discovery does not cover it. If you change the rule, change it there too.

## Examples

The complete gate (`src/lib/social/verify-ownership.ts:51`):

```ts
export async function blockedByApprovalGate(
  output: Pick<ContentOutputDetails, 'client_workspace_id' | 'review_status'>,
  isRegulated: (workspaceId: string) => Promise<boolean>,
): Promise<ApprovalGateResult> {
  const workspaceId = output.client_workspace_id
  if (!workspaceId) return { blocked: null, exemptedAsRegulated: false }   // self-serve: no review workflow
  if (output.review_status === 'approved' || output.review_status === 'published') {
    return { blocked: null, exemptedAsRegulated: false }
  }
  if (await isRegulated(workspaceId)) return { blocked: null, exemptedAsRegulated: true }
  return { blocked: APPROVAL_REQUIRED_MESSAGE, exemptedAsRegulated: false }
}
```

Self-serve content is exempt because it has no review workflow — every workspace-less `content_output` in production carries `review_status: 'draft'`, so an unconditional gate would have bricked the entire self-serve library. That exemption is itself covered by a test, because it is the kind of thing a later "tighten the gate" change would remove without noticing.

## Related

- [A publish gate must judge the byte-identical string that ships](a-publish-gate-must-judge-the-string-that-actually-ships.md) — this doc answers *which* surfaces must call the gate; that one answers *where in the surface* the call must sit relative to payload transformations, and carries the review checklist for a new publish surface.
- [Content-feed publish route is a deliberate dry run](content-feed-publish-dry-run-vs-shipped-social-posting.md) — the capability map these six surfaces sit inside, and why the dry-run button is not evidence publishing is unbuilt.
- [A safety gate must be cleared by evidence about the exact thing being gated](gate-evidence-must-be-about-the-exact-thing-being-gated.md) — the general family that §2 (key on server state, never a request field) is one instance of.
- [Fail-closed compliance guards have two bypass classes](../security-issues/fail-closed-compliance-guards-two-bypass-classes.md) — already cited inline in §2; the general anti-pattern.

### Known gap at time of writing

`/api/social/post` is the posting registry's actual X destination for a graphic (`src/lib/social/posting-registry.ts`, lines 73, 182 and 194) and calls the chokepoint with four arguments (`:163`) — it does **not** narrow to the media-bearing segment the way `/api/x/post` does (`:187-193`). Whether that can drop a trailing disclaimer depends on Post for Me's over-length behaviour, which was not determinable from this repo.
