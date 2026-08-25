---
title: Agent-native media → workspace feed bridge — complete, race-safe run/feed lifecycle
type: integration_issue
status: solved
date: 2026-07-18
component: src/lib/agent/media-bridge.ts
tags: [agent-native-video, media-bridge, workspace-feed, content-outputs, runs-status, reconciler, idempotency, credit-billing]
related_features: [agent-tools, ai-video-reupload-cron, ai-avatar-reupload-cron, poll-byteplus, byteplus-video-webhook, workspace-content-feed]
---

# Agent-native media → workspace feed bridge: run/feed lifecycle

> Captured from the PR #378 review (agent-native video Phase 1a). The bugs below were all found in
> review and fixed on the same branch before merge; none were caught by the unit tests (they mock the
> Supabase client, so the real INSERT column-set and the cross-path lifecycle are never exercised).

## Problem

Every AI-media surface (AI Videos, AI Avatars) is `publisher_id`-scoped with no workspace boundary.
When the per-client workspace agent (`/w/[workspaceId]`) generates one, a **bridge**
(`src/lib/agent/media-bridge.ts` — `linkGenerationToWorkspace`) makes it workspace-attributable and
feed-visible: it stamps `client_workspace_id` on the publisher-scoped generation row and creates a
workspace-scoped `content_outputs` feed row, FK-bound to a lightweight `runs` anchor.

The first cut got the happy path working but under-modeled the **lifecycle**. Four gaps made a paid
clip show the wrong status, get stuck, or never appear in the feed at all.

## Symptoms

- A still-processing agent video/avatar fired a **premature "completed" toast** and, on reload, was
  **excluded from the in-flight watcher** (`useInFlightRunWatcher`) so no pending spinner showed.
- A **failed** agent clip sat at `content_outputs.video_status: 'processing'` in the feed **forever**.
- A charged, rendered clip was **permanently absent from the feed** when the inline bridge missed (a
  transient throw, or the workspace had no current lens version) — no reconciler ever backfilled it.
- After the first fixes, a reupload **give-up/expiry** (permanent storage loss) left the run **stuck
  at `'processing'`** — a regression introduced by deriving run status from generation state.

## What Didn't Work / the original gaps

The bridge treated the feed row as a create-once artifact. Four lifecycle gaps:

1. **`runs.status` was hardcoded `'completed'`** at creation, regardless of the real generation state.
   The in-flight watcher keys its pending-indicator + completion toast off `runs.status`
   (`DONE = {'completed','complete'}`, `FAILED = {'failed'}`, in-flight = neither) — so a fresh
   'processing' generation immediately read as done.
2. **The reconciler (`syncGenerationFeedRow`) was update-only** — it no-op'd when no feed row existed.
   Only `linkGenerationToWorkspace` (called inline at submit) ever *created* a row, so any inline miss
   stranded the clip with no backfill.
3. **Terminal-failure transitions didn't sync.** The completion path synced (via the reupload cron),
   but the video-failure paths (`poll-byteplus`, the BytePlus webhook), the avatar timeout branch, and
   both reupload give-up/expiry paths refunded/failed the generation *without* reflecting it into the
   feed row (which stayed 'processing').
4. **Dedup was a check-then-insert with no unique index** (`findExistingFeedRow` on
   `content->>source_generation_id`) and the failure-sync ran unconditionally. Two concurrent
   reconcilers (webhook + poll racing the same failed row) could double-create, and `.maybeSingle()`
   then *throws on >1 row*, wedging every future sync for that generation.

## Solution

Model the full lifecycle: the bridge writes BOTH `content_outputs.video_status` AND `runs.status`,
every state transition syncs both, reconcilers **create-or-sync**, and the dedup is race-hardened.

**1. Derive run status; keep it in lockstep.** `linkGenerationToWorkspace` sets
`runs.status = videoStatus` (`processing` | `completed` | `failed`) at creation, and every sync path
updates `runs.status` alongside `content_outputs.video_status`. (`runs.status` is an unconstrained
text column — other code already writes `'failed'` to it — so all three values are valid.)

**2. `syncGenerationFeedRow` became create-or-sync.** When no feed row exists AND the caller supplies
`actorUserId`, it backfills via `linkGenerationToWorkspace` (both media tables are `'video'` modality).
The reupload crons pass `actorUserId = row.publisher_id`, so a missed inline link is reconciled when
the clip finalizes — a charged clip can't be stranded out of the feed. Without an actor it stays a
pure no-op (non-agent generations).

**3. Sync on every terminal transition, guarded by `client_workspace_id`.** Added guarded
`syncGenerationFeedRow(...)` to: the BytePlus poll + webhook **failure** paths (both — whichever wins
the `processing→failed` CAS blocks the other from re-processing), the avatar **timeout** branch, and
both reupload **give-up/expiry** paths. Give-up/expiry pass a `markFailed: true` override — the render
completed but the deliverable is permanently lost, so the terminal state is `failed`, not the
generation row's stale `completed`. The `if (row.client_workspace_id)` guard means **zero impact on
non-agent (dashboard) generations**.

**4. Race-harden the dedup.** `findExistingFeedRow` now does `.order('created_at').limit(1).maybeSingle()`
so a rare duplicate resolves to the oldest row instead of throwing on >1 (which would wedge all future
syncs). The failure-sync is gated on the `processing→failed` **CAS winner** (`.select('id').maybeSingle()`
on the status update) so a losing concurrent racer can't double-create the (index-less) feed row.

```ts
// media-bridge.ts — derive, don't hardcode; keep runs.status in lockstep
const videoStatus = ref.markFailed ? 'failed' : toVideoStatus(gen?.status)
await client.from('content_outputs').update({ video_status: videoStatus, /* url only if completed */ }).eq('id', existing.id)
await client.from('runs').update({ status: videoStatus }).eq('id', existing.run_id)

// poll-byteplus / webhook — gate the sync on the CAS winner so a racer can't double-create
const { data: claimedFail } = await client.from('ai_video_generations')
  .update({ status: 'failed', error_message: errMsg }).eq('id', row.id).eq('status', 'processing')
  .select('id').maybeSingle()
if (claimedFail && row.client_workspace_id) await syncGenerationFeedRow(client, { /* …actorUserId… */ })
```

## Why This Works

The feed row + its anchor run are the workspace's source of truth for a generation that physically
lives in a `publisher_id`-scoped table. Correctness requires that BOTH mirror the generation's real
state across the **whole** lifecycle (create → complete → fail → give-up), and that the reconcilers
can *heal* a missed inline link rather than only patch an existing one. Deriving `runs.status` makes
the watcher honest; create-or-sync closes the "charged but invisible" gap; the terminal-transition
syncs stop the "stuck processing" states; and CAS-gating + `.limit(1)` make the still-index-less dedup
safe under concurrent reconcilers.

## Prevention

- **A "best-effort" bridge still needs a complete lifecycle + a healing reconciler.** When a subsystem
  has one submit path and multiple async completion/failure paths (webhook, poll, drain, reupload,
  give-up), enumerate ALL terminal transitions and make each reflect state into the derived surface.
  A completion-only sync leaves every failure path stuck.
- **A denormalized status must be *derived*, never hardcoded.** Hardcoding `runs.status = 'completed'`
  at create time was the exact bug — the watcher read it before the work was done.
- **Reconcilers should create-or-sync, not update-only** — otherwise an inline miss is permanent. Give
  the reconciler the actor id so it can backfill.
- **Check-then-insert without a unique index is both a race and a `.maybeSingle()` landmine.** Until a
  supporting index exists, `.order().limit(1).maybeSingle()` prevents the throw-on-duplicate cascade,
  and gate the mutating sync on the status-CAS winner so only one racer writes. **Follow-up:** add a
  partial-unique index on `content_outputs (client_workspace_id, (content->>'source_generation_id'))
  WHERE is_current`.
- **Mocked-DB unit tests miss the cross-path lifecycle.** These bugs were invisible to the mocked
  unit tests and only surfaced under adversarial lifecycle tracing. Assert the *derived status at each
  transition* — this fix added `runs.status` assertions, a `markFailed` test, and a backfill test to
  `media-bridge.test.ts` — and lean on real-Postgres integration coverage for insert shapes.
- **Related:** Story Studio's `story-studio-video-url-cdn-expiry-resync.md` is the sibling "denorm must
  be re-synced after reupload" learning; the bridge's workspace-scoping + execute-as-human rules are in
  `docs/WORKSPACE-MODEL.md` and the root `CLAUDE.md`.
