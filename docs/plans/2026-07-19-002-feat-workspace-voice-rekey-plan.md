---
title: Workspace Voice Re-Key (#343) — resolve the CLIENT's voice, never the triggerer's - Plan
type: feat
date: 2026-07-19
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# Workspace Voice Re-Key (#343) — resolve the CLIENT's voice, never the triggerer's - Plan

## Goal Capsule

- **Objective:** Voice becomes a property of the client workspace, not of whoever happened to trigger the run. Re-key `resolveAutomationVoice` off `publisher_id`, fold voice into `loadBrandIdentity` as the one read layer, and fix the actor-keyed `created_by` filters that make the same workspace resolve a different narration/avatar voice per triggerer. Closes #343.
- **Authority:** This plan implements issue #343 as reshaped by the research below (the "workspace-scoped voice link migration" the issue anticipated is mostly already in place — `brand_kits` client rows have carried `cloned_voice_id` and `video_config` since `20260715_brand_kit_per_client_publisher_optional.sql`; what is missing is the read/write plumbing, not the schema).
- **Framing (the Brand-RAG precedent):** the workspace is the tenancy boundary; `publisher_id` is an operator identity, never a brand identity. Any voice read keyed to an operator inside a workspace flow is the same bug class that forced the Brand-RAG deletion.
- **Stop conditions:** No DDL applied by the implementing agent — any migration is committed with a `PENDING PROD APPLICATION` header for the operator. Do not touch the ~15 legacy `.eq('publisher_id', user.id)` brand-kit readers (that is #344's work); if a change here cannot be made without touching them, stop and surface it.
- **Sequencing:** Strictly before #344 (legacy per-user brand-kit retirement). #344 assumes voice is already workspace-keyed so the personal population can be retired without breaking client audio.

---

## Product Contract

### Summary

Three voice-resolution paths currently key on the acting operator instead of the client workspace: automation audio TTS picks the *triggerer's personal cloned voice* for client runs; agent-video narration and avatar generation validate the workspace's configured voice slug against the *triggerer's* `created_by`, so a custom voice resolves only for its creator and silently falls back to the default for everyone else. This plan re-keys all workspace-flow voice reads to the workspace's brand kit, exposes voice through `loadBrandIdentity` (the unified brand read layer, whose own header documents voice as the missing piece), gives operators a way to link a cloned voice to a client workspace, and leaves all personal-dashboard flows (own content, own voice) untouched.

### Problem Frame

**Leak 1 — automation audio (the headline bug, `src/lib/automation/pipeline.ts:1000`).** `resolveAutomationVoice(publisherId, client)` reads `brand_kits.cloned_voice_id` via `.eq('publisher_id', publisherId)`. `publisherId` is `runs.publisher_id`, which — per the agent-executor law — is the *human who triggered the run* (`agent_tasks.triggered_by`), a staff member. `brand_kits` is UNIQUE on `publisher_id` (per-user singleton), so a client podcast run is synthesized in whatever personal voice the triggering staffer cloned for themselves. Different staffer, different voice, same client.

**Leak 2 — agent-video narration (`src/lib/agent/video/render-scenes.ts:494`).** `resolveNarrationVoiceId` reads the *correct* key — the workspace brand kit's `video_config.voiceSlug` — but then resolves the slug against `video_voices` with `.or('created_by.is.null,created_by.eq.${actorUserId}')`. A custom (staff-created) voice configured on the workspace resolves only when its creator happens to be the triggerer; any colleague's trigger silently drops to the default voice. Same workspace, nondeterministic voice.

**Leak 3 — avatar voice validation (`src/lib/ai/avatar-submit.ts:219`).** The same `.or('created_by.is.null,created_by.eq.${userId}')` predicate validates the per-request `voiceSlug`, so agent-triggered avatar videos for a workspace admit/deny voices by triggerer identity.

**Adjacent, same family (found in research, classified below):** the agent's advertised voice list in `src/lib/agent/workspace-context.ts:163` is actor-scoped (`created_by.is.null,created_by.eq.${userId}`) — the agent is *offered* a different voice menu per triggerer; and `src/lib/reel/submit-reel.ts:246`, `src/app/api/video-voices/route.ts:118`, `src/app/api/video-voices/[slug]/resolve/route.ts:35` carry the same predicate in *personal dashboard* flows, where actor-scoping is correct by design (own tools, own voices).

**Why the schema is (mostly) not the problem.** Since `20260715_brand_kit_per_client_publisher_optional.sql`, `brand_kits` has two populations: the legacy per-user singleton (`publisher_id` set, UNIQUE) and client kits (`publisher_id` NULL, linked via `client_workspaces.brand_kit_id`). Client kits already have the `cloned_voice_id` column (FK → `cloned_voices`, ON DELETE SET NULL) and `video_config.voiceSlug` — the workspace-scoped *storage* for both voice families exists. Nothing reads or writes it for clients yet.

### Requirements

- R1. **Automation audio resolves the client's voice.** For a run with `client_workspace_id`, `resolveAutomationVoice` resolves the *workspace* brand kit's `cloned_voice_id` (→ ready `cloned_voices` row → `VoiceConfig`), falling back to the stock default. It must NEVER fall back to the triggerer's personal voice on a workspace run — stock is the failure mode, not someone else's voice.
- R2. **Personal runs unchanged.** A run with no `client_workspace_id` (wizard/dashboard) keeps today's behavior: the triggerer's own kit's cloned voice, else stock. (Own content in one's own voice is correct, and #344 owns retiring that population.)
- R3. **Voice joins `loadBrandIdentity`.** `BrandIdentity` gains a `voice` field carrying both provider families in one resolved shape: the DashScope TTS config (from the workspace kit's `cloned_voice_id`) and the ElevenLabs narration slug (already read as `video.voiceSlug`). The header's "voice is intentionally NOT here" note is retired.
- R4. **Workspace-deterministic slug resolution.** `resolveNarrationVoiceId` and avatar voice validation resolve a workspace's configured voice identically for every triggerer: ownership is checked when the config is *written* (config-time validation), not when it is *read* (render-time trust). System voices (`created_by IS NULL`) remain available to all.
- R5. **Operators can link a cloned voice to a workspace.** A staff operator can set/clear a client workspace's `cloned_voice_id` (their own cloned voice or any voice they own), through the workspace brand-kit surface, gated by `resolveWorkspaceActor`.
- R6. **The agent's advertised voice menu is workspace-scoped**: system voices plus the workspace's configured voice — not the triggerer's personal collection.
- R7. **`elevenlabs_voice_id` stays server-only** (and `dashscope_voice_id` follows the same rule): resolution happens in server libs; clients and agent tool results only ever see slugs/display names.
- R8. **Legacy readers untouched.** None of the ~15 `.eq('publisher_id', user.id)` brand-kit readers change; the legacy UNIQUE(publisher_id) population keeps working end-to-end.

### Scope Boundaries

**Deferred / not this plan**

- #344 itself: retiring the per-user `brand_kits` population and rewriting its RLS.
- Any change to personal-dashboard voice flows: `/api/video-voices/*` routes, reels (`submit-reel.ts`), the `/dashboard` voice-clone UI — actor-scoped by design.
- Voice *cloning* per workspace (uploading client audio to clone a client voice) — the linking model ships first; cloning stays a personal-dashboard act whose output can then be linked.
- A guest-voice config for two-voice podcast formats (guest stays the stock default; revisit if a client asks).
- Cross-operator voice *sharing* semantics beyond linking (e.g. transferring ownership of a cloned voice) — see Open Questions.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Attachment point: the workspace's brand kit row — no new table, no new column.** The client-population `brand_kits` row already carries both `cloned_voice_id` (DashScope family) and `video_config.voiceSlug` (ElevenLabs family). The issue's anticipated "migration" collapses to plumbing; the only candidate DDL is optional hardening (see U4). This mirrors the `video_config` precedent — the workspace brand kit is where per-client generation defaults live.
- KTD2. **Two provider families, one resolved shape, per-format consumption.** `BrandIdentity.voice = { tts: VoiceConfig | null, narrationSlug: string | null }`. Automation audio (Qwen/DashScope) consumes `voice.tts`; agent-video narration and avatars (ElevenLabs) consume the slug (as today, via `video.voiceSlug` — `voice.narrationSlug` is the same value surfaced beside its sibling so the shape is complete). No attempt to force one provider id namespace across families — they are different engines with different render paths; the *key* (the workspace) is what unifies them.
- KTD3. **Config-time validation, render-time trust.** The actor-keyed `created_by` filters exist to stop a user resolving someone else's private voice. Keep that check where the authority actually is: when an operator *writes* `voiceSlug` into `video_config` or links `cloned_voice_id` (the write path validates the voice is a system voice or owned by the acting operator, and `resolveWorkspaceActor` gates the write). Render-time resolution then trusts the stored config: slug → active row, no `created_by` arm (slugs are immutable by DB trigger, so a validated slug cannot be re-pointed; a deleted/deactivated voice falls back to default). Per-request slugs that do NOT come from stored config (avatar tool calls) are validated against "system voice OR the workspace's configured slug" — workspace-deterministic, still no private-voice escalation.
- KTD4. **`resolveAutomationVoice(workspaceId, publisherId, client)` — workspace arm first, hard-fenced.** Workspace present → workspace kit only (client voice or stock); the personal-kit read is unreachable on that arm by construction, not by convention. Workspace absent → the existing personal path verbatim (R2). Threading cost is one parameter: `orchestrator.ts` already holds `clientWorkspaceId` when it calls `synthesizeAudioForRun`.
- KTD5. **Voice management rides the existing workspace brand-kit route** (`/api/w/[workspaceId]/brand-kit`), not the personal `/api/voices/[id]/link` route. The personal link route's semantics (`.eq('publisher_id', user.id)` on both the voice and the kit) are exactly what R8 says not to touch. The workspace route already has the `resolveWorkspaceActor` + service-role shape every Clients-section write uses.
- KTD6. **No RLS change.** Client kits are read/written service-role behind `resolveWorkspaceActor` (workspace + staff boundary), `cloned_voices` RLS stays publisher-scoped for the dashboard, and the service-role automation reader bypasses RLS as today. Adding a cross-user SELECT policy on `cloned_voices` would widen the dashboard surface for no reader that needs it.

### High-Level Technical Design

```mermaid
flowchart TB
  subgraph write path — config time, validated
    OP[staff operator] -->|resolveWorkspaceActor| BK[PATCH /api/w/id/brand-kit<br/>clonedVoiceId · video_config.voiceSlug]
    BK -->|voice is system OR owned by actor| KIT[(client brand_kits row<br/>cloned_voice_id + video_config)]
  end
  subgraph read path — render time, workspace-keyed
    KIT --> LBI[loadBrandIdentity → identity.voice]
    LBI -->|voice.tts DashScope| AUTO[synthesizeAudioForRun<br/>automation audio]
    LBI -->|voiceSlug ElevenLabs| NARR[resolveNarrationVoiceId<br/>agent video narration]
    KIT -->|configured slug ∪ system voices| AVA[avatar-submit validation<br/>+ workspace-context voice menu]
  end
```

The state that changes hands is only ever a *key* (workspace id) or a *slug*; raw provider voice ids (`elevenlabs_voice_id`, `dashscope_voice_id`) never leave server libs (R7).

---

## Implementation Units

Unit Index:

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U1 | Re-key `resolveAutomationVoice`; thread the workspace id | `src/lib/automation/pipeline.ts`, `orchestrator.ts` | — |
| U2 | Fold voice into `loadBrandIdentity`; de-actor narration resolution | `src/lib/brand/brand-identity.ts`, `src/lib/agent/video/render-scenes.ts` | U1 (shape) |
| U3 | Workspace voice link + workspace-scoped validation/menu | `src/app/api/w/[workspaceId]/brand-kit/route.ts`, `src/lib/ai/avatar-submit.ts`, `src/lib/agent/workspace-context.ts` | U2 |
| U4 | Prod-state probe + optional hardening migration | `supabase/migrations/*` (only if needed) | — |

### U1. Re-key `resolveAutomationVoice`; thread the workspace id

- **Goal:** A client audio run is voiced by the client's linked voice or stock — never the triggerer's personal clone.
- **Requirements:** R1, R2, R8.
- **Files:** `src/lib/automation/pipeline.ts` (`resolveAutomationVoice`, `synthesizeAudioForRun`); `src/lib/automation/index.ts` (re-export signature). NOTE: no orchestrator threading is needed — `routeByFormat` does *not* hold `clientWorkspaceId`, but `synthesizeAudioForRun` already fetches the run row (for `news_id`); widen that select to include `client_workspace_id` and derive the workspace arm internally.
- **Approach:** New signature `resolveAutomationVoice(workspaceId: string | null, publisherId: string, client)`. Workspace arm: `client_workspaces.brand_kit_id` → `brand_kits.cloned_voice_id` → `cloned_voices` (`status='ready'`) → `{type:'clone', …}`; any miss → stock default, and the personal-kit query is not executed on this arm. Null arm: today's body verbatim. `synthesizeAudioForRun` resolves the workspace id from its existing run fetch (its storage path keeps `publisherId` — unchanged). Keep the whole function non-throwing (stock on any error), as today.
- **Test scenarios:** workspace run + linked ready voice → clone config; workspace run + kit with no `cloned_voice_id` → stock (and the personal kit is NOT queried — assert via mock); workspace run + voice not `ready` → stock; personal run (null workspace) + own linked voice → clone (legacy behavior pinned); personal run, no kit → stock.
- **Verification:** `npx vitest run` on the new suite; `npm run test:run` green.

### U2. Fold voice into `loadBrandIdentity`; de-actor narration resolution

- **Goal:** One brand read layer answers "what does this client sound like," and narration resolves identically for every triggerer.
- **Requirements:** R3, R4 (narration arm), R7.
- **Files:** `src/lib/brand/brand-identity.ts` (add `voice` to `BrandIdentity` + the kit select gains `cloned_voice_id`; retire the header's "voice is intentionally NOT here" note); `src/lib/automation/pipeline.ts` (workspace arm of U1 reads through `loadBrandIdentity` OR stays a direct query — implementer's call, but the *resolution rule* must live in one exported helper either way); `src/lib/agent/video/render-scenes.ts` (`resolveNarrationVoiceId` drops the `created_by` arm for the workspace-configured slug).
- **Approach:** `voice: { tts: VoiceConfig | null, narrationSlug: string | null }` — `tts` resolved from `cloned_voice_id` only when the extra `cloned_voices` read succeeds (keep `loadBrandIdentity` never-throwing; a voice-read error yields `tts: null`, not a thrown identity). `narrationSlug` mirrors `video.voiceSlug`. In `resolveNarrationVoiceId`: the configured-slug query becomes `.eq('slug', voiceSlug).eq('status','active')` with **no** `created_by` filter (KTD3 — the slug was validated at config time); the *default-voice* fallback query is unchanged. `actorUserId` drops out of the function once unused.
- **Test scenarios:** identity for a workspace with linked cloned voice + voiceSlug → both families populated; no voice config → `{tts: null, narrationSlug: null}`; `cloned_voices` read error → identity still returns (tts null); narration: custom slug configured by staff A, triggered by staff B → **B resolves A's configured voice** (the bug's regression test); inactive slug → default fallback; no config → default fallback.
- **Verification:** `npx vitest run src/lib/agent/video __tests__/lib/brand` green (extend existing `render-scenes.test.ts` — it pins current behavior and must be updated, not bypassed).

### U3. Workspace voice link + workspace-scoped validation/menu

- **Goal:** Operators can link a client voice; the agent's voice menu and avatar validation are workspace-deterministic.
- **Requirements:** R4 (avatar arm), R5, R6, R7.
- **Files:** `src/app/api/w/[workspaceId]/brand-kit/route.ts` (accept `clonedVoiceId: string | null` in the PATCH body; validate ownership per KTD3 before writing); the workspace brand-kit settings UI component that route serves (voice picker: operator's own ready `cloned_voices` + clear); `src/lib/ai/avatar-submit.ts` (validation predicate: system voice OR the workspace's configured `voiceSlug` when the call carries a workspace context; personal calls unchanged); `src/lib/agent/workspace-context.ts` (voice menu: system voices + the workspace's configured slug, drop the actor arm).
- **Approach:** The PATCH validates `clonedVoiceId` against `cloned_voices` with `.eq('publisher_id', actorUserId)` (config-time ownership — the operator can only link a voice they own; system/shared cloning is out of scope). Avatar submit: thread the workspace's configured slug (callers that have a workspace pass it; the dashboard path passes none and keeps today's predicate). Workspace-context: replace the `.or(created_by…)` list with `created_by.is.null` plus an explicit append of the configured slug's row if not already present.
- **Test scenarios:** PATCH with own ready voice → linked; PATCH with someone else's voice id → 4xx, kit unchanged; PATCH `null` → cleared; avatar submit in workspace context with the configured custom slug, triggered by a non-creator → accepted; with an unrelated private slug → rejected; personal avatar submit → today's behavior pinned; workspace-context menu shows the configured custom voice to every staff triggerer.
- **Verification:** `npm run test:run` green; manual: in a dev workspace, link a voice, trigger an audio automation as a *different* staff user, confirm the client voice (not the triggerer's) in the output WAV.

### U4. Prod-state probe + optional hardening migration

- **Goal:** The plan's schema assumptions are verified against prod before code lands; any DDL that emerges follows repo law.
- **Requirements:** R8 (guardrail).
- **Files:** `supabase/migrations/2026MMDD_*.sql` only if the probe surfaces a gap (committed with `PENDING PROD APPLICATION` header; operator hand-runs).
- **Approach:** Probe `information_schema` (not `schema_migrations` — hand-run DDL never lands there): `brand_kits.publisher_id` is nullable; `brand_kits.cloned_voice_id` FK + ON DELETE SET NULL present; the client-population kits (`publisher_id IS NULL`) exist and are linked from `client_workspaces.brand_kit_id`. Expected result: no DDL needed. If the client-writes guard on `brand_kits` (if any) blocks or should block `cloned_voice_id`, follow the camera-move precedent: a NEW migration that `CREATE OR REPLACE`s the whole guard function with the REVOKE/GRANT footer re-asserted, proven both ways (forged write blocked AND the real service-role write path still works).
- **Test scenarios:** none (probe + conditional migration).
- **Verification:** Probe results recorded in the implementation PR description; any migration replays green under the fresh-replay CI job.

---

## Verification Contract

| Gate | Command / evidence | Applies to |
|---|---|---|
| Unit tests | `npm run test:run` (targeted: `npx vitest run <path>`) | U1–U3 |
| Regression pin | The staff-A-config / staff-B-trigger scenario asserted in both narration and automation suites | U1, U2 |
| Live smoke | Dev workspace: link voice → audio automation triggered by a second staff account → output uses the client voice | U1, U3 |
| Prod probe | `information_schema` evidence in the PR description | U4 |
| Migrations discipline | Any DDL committed `PENDING PROD APPLICATION`, never applied by the agent | U4 |
| Legacy guard | `grep` diff shows zero changes to the ~15 `.eq('publisher_id', user.id)` brand-kit readers | all |

---

## Definition of Done

- A client workspace's automation audio, agent-video narration, and avatar voice resolve identically regardless of which staff member triggers — proven by the two-account smoke test.
- `loadBrandIdentity` exposes `voice` (both families); its "voice is intentionally NOT here" header note is gone.
- Operators can link/clear a workspace cloned voice through the workspace brand-kit surface.
- Personal (non-workspace) flows byte-for-byte unchanged; zero edits to legacy publisher-keyed brand-kit readers.
- #343 closable; #344 unblocked (voice no longer depends on the personal population).

---

## Risks & Dependencies

- **Two-population confusion is the whole game.** Every new read must state which population it means. The fence in KTD4 (workspace arm cannot reach the personal kit) is the structural mitigation; tests assert the personal query is not executed on workspace runs.
- **Existing client kits have `cloned_voice_id` NULL** — post-merge, workspace audio switches from "triggerer's voice" to "stock" until an operator links a client voice. That is the *correct* direction (stock is honest; a staffer's voice on client content is the bug), but operators should be told: the implementation PR description must call out the behavior change for live clients (incl. berita ks) so voices are linked deliberately.
- **Render-time trust depends on slug immutability** (DB trigger on `video_voices.slug`) and config-time gating — if a future change relaxes either, the KTD3 trust chain breaks. Called out here so a reviewer of that future change has a searchable anchor.
- **`resolveVideoConfig` silently drops malformed `voiceSlug`** — a typo'd manual config edit degrades to default voice with only a console warn; acceptable today (same as every other video_config field).

## Open Questions

- Should a cloned voice be *transferable/shareable* between operators (e.g. the cloning staffer leaves)? v1: any staff operator can re-link their own clone; ownership transfer deferred.
- Should the guest voice in two-voice podcast formats also be workspace-configurable? Deferred until a client asks.
- Does the workspace brand-kit UI warrant surfacing *which operator's* clone is linked (provenance)? Cheap (join `cloned_voices.publisher_id`), deferred to the implementer's judgment.
