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

## Context

PR #438 (ENG-89) added an editorial approval gate: client-workspace content must be `approved` or `published` before it can ship to a real platform. `/api/content-feed/[id]/publish` had enforced this for its internal dry run since it was written, but the routes that actually post to live accounts did not — so a staff operator could post a client's draft, or an explicitly **rejected** piece, to that client's real accounts.

Getting the gate right took four review rounds, and each round failed the same way: the gate existed but did not actually bind. This doc records the three properties a publish guard needs in this repo, because each was learned by shipping a version that lacked it.

## Guidance

### 1. There are SIX platform-submitting surfaces

Enumerate them before claiming a publish-side guard is complete:

| Route | Reaches |
|---|---|
| `src/app/api/social/post/route.ts` | Post for Me -> all six social platforms |
| `src/app/api/linkedin/post-text/route.ts` | LinkedIn (legacy direct) |
| `src/app/api/linkedin/post-image/route.ts` | LinkedIn (legacy direct) |
| `src/app/api/linkedin/post-multi-image/route.ts` | LinkedIn (legacy direct) |
| `src/app/api/x/post/route.ts` | X (legacy direct) |
| `src/app/api/social/wordpress/publish/route.ts` | The **client's own** WordPress site |

**The WordPress route is the one that gets missed**, and it is the most consequential. It is the only surface that is *workspace-exclusive* — it refuses content with a NULL `client_workspace_id` outright — so it handles nothing *but* the content class the gate exists to protect, and it publishes with the client's own credentials to the client's own site. It was left ungated through three rounds of review precisely because "social publishing" framing does not evoke it.

The four LinkedIn/X legacy routes are unreferenced by any UI component but remain **deployed and callable**. Orphaned-in-the-UI is not the same as unreachable.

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
source-provenance 422  ->  APPROVAL GATE 400  ->  assertPublishAllowed / beginPublishing  ->  claim  ->  submit
```

- **After** the ENG-90 source gate, or it shadows those 422s and the source-verification refusals stop being observable (an earlier revision did exactly this and broke the behavioral coverage that proves the source gate fires).
- **Before** `assertPublishAllowed` / `beginPublishing` — `beginPublishing` moves a regulated compliance piece to `publishing`, and refusing after that strands it in flight with no channels to settle it.
- **Before** `tryClaimPostUpload`, so a refusal never leaves a `content_output_posts` row stranded at `uploading` (which would 409 every later legitimate publish of that output).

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
