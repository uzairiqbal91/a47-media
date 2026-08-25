---
title: Carousel + Video Fixes and Staff Mission Control Access - Plan
type: feat
date: 2026-07-19
topic: carousel-video-fixes-staff-mission-control
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Carousel + Video Fixes and Staff Mission Control Access - Plan

## Goal Capsule

- **Objective:** Unblock the live dogfooding test on the `xyz` workspace by (1) making agent-generated carousel text render legibly, (2) making an agent "make a video" request actually produce a rendered video, and (3) giving every staff member full Mission Control access with attributed chat.
- **Product authority:** the operator (Andre / `pengu`) — scope confirmed 2026-07-19 via brainstorm dialogue.
- **Tracked as:** #347 (carousel), #392 (video routing), #393 (staff access).
- **Product Contract:** requirements, actors, flows, and AEs unchanged — all R/A/F/AE IDs preserved. One Key Decision clarified (KD4 aligned to R13's staff-only scope). Planning added HOW only (Key Technical Decisions, Implementation Units below), plus one Deferred-to-Follow-Up note under Scope Boundaries.
- **Open blockers:** none, but the doc-review pass added two hard preconditions. (1) **Carousel:** embedded SVG `@font-face` is NOT supported by sharp/librsvg — a render spike (U1) must confirm the real font-delivery mechanism before U2. (2) **Deploy order:** the U7/U8 migrations must be hand-applied and probed in prod BEFORE the U9–U12 code deploys, or every chat insert 500s.

---

## Product Contract

### Summary

Three fixes to the newsroom agent's content pipeline, done first as a dogfooding priority: carousel slides keep text-free AI art but render their overlay text in a bundled font (no more `□□□` tofu); a chat "make a video" request is routed to the already-built `generate_video` pipeline so it produces a real 9:16 MP4 instead of a text script the agent falsely calls a video; and any `is_staff` user gets full-rights Mission Control access in every workspace, with every chat message labelled by sender and staff able to post only in conversations they started.

### Problem Frame

A real dogfooding run on the `xyz` client workspace (2026-07-19) surfaced two live failures and motivated one feature.

**Carousel.** The agent-path "native" renderer generates a text-free Seedream image (correct — the style transfer from uploaded reference images works) and then composites the headline/body with a server-side sharp/SVG overlay. In Vercel's serverless runtime the overlay's named fonts are not registered, so librsvg renders every glyph as a `.notdef` box — the `□□□` tofu the operator saw. A faint second symptom (garbled "…TARY OUTPOST" ghosted into the art) is the image model leaking faux-text from text-bearing reference images; it is secondary to the overlay tofu.

**Video.** The agent has two "make a video" paths. Its system prompt steers every video request to `generate_full_pipeline(modality:'video')`, whose orchestrator has no video render leg — it emits a storyboard + script as text and stops, then the agent reports *"Perfect! I've created a 30-second video."* The real multi-scene pipeline (`generate_video`) is fully built and verified live in berita ks — storyboard → approve → per-scene render → Railway ffmpeg stitch → 9:16 MP4 — but it is never named in the agent's instructions, so in normal chat the agent never reaches it. Agent-native video is effectively unreachable via chat despite being shipped.

**Staff access.** Staff already have cross-workspace access, but the team needs Mission Control to be genuinely multi-staff: every conversation and message is currently unattributed (no sender on messages, no owner on conversations), so chat can't be labelled by name and staff can post into anyone's conversation.

### Key Decisions

- KD1. **Carousel: fix the font, keep the architecture.** Preserve text-free AI art + a font overlay; make the overlay font self-contained in serverless (embed a bundled font). Do not switch to flat templated backgrounds, and do not let the image model draw text.
- KD2. **Video: route to the existing pipeline, don't build a renderer.** Point chat video requests at `generate_video`. Keep the human Approve gate (nothing charged until approval) rather than auto-rendering.
- KD3. **Staff: full write, gated by `is_staff`.** Any of the 10 `is_staff` users get chat + generate + approve + publish in any workspace. Access already exists; the work is attribution + a conversation-ownership guardrail. The gate is `publishers.is_staff`, not the broader `full_platform_access`.
- KD4. **Chat: full transparency, one write rule.** Every message is readable by everyone with workspace access and labelled with the sender's name. The one write restriction applies to **staff**: a staff member cannot post into a conversation they did not start (the client is unaffected on their own conversations — see R13).
- KD5. **Compliance separation-of-duties survives staff full-write.** On regulated/compliance-gated workspaces a person cannot approve content they authored, even as staff.

### Actors

- A1. **Client** — the publisher who owns a workspace (`client_workspaces.created_by`).
- A2. **Staff member** — any user with `publishers.is_staff = true`; may act in any non-archived workspace.
- A3. **Newsroom agent** — generates content from chat and executes tools as the human who sent the message (`agent_tasks.triggered_by`).

### Requirements

**Carousel graphics (Latin scripts only this round)**

- R1. Agent-path carousel slides render all overlay text (headline, body, credit) legibly in production/serverless — no `.notdef`/tofu boxes — for Latin-script copy.
- R2. The AI-generated slide art stays text-free; the overlay layer remains the only source of on-slide text.
- R3. The same latent font reliance in the server-side Figma slide compositor is fixed or neutralized so it cannot reintroduce tofu when that path is exercised serverlessly.
- R4. Reduce AI-baked "ghost text" leaking from text-bearing reference images (e.g. stronger positive-prompt suppression or reference selection). Secondary to R1.

**Video (a chat request yields a real rendered video)**

- R5. A chat request to make a video routes the agent to `generate_video` (avatar vs multi-scene decided by workspace config), not `generate_full_pipeline(modality:'video')`.
- R6. The agent never claims a finished video exists when only a storyboard/script was produced; its chat message reflects the real state (storyboard awaiting approval) and surfaces the Approve affordance.
- R7. The storyboard → Approve → render → stitch flow is preserved: nothing is charged or rendered until a human approves.
- R8. `generate_full_pipeline(modality:'video')` no longer presents itself as a completed "Video" deliverable — it is removed as a video entry point or hands off to `generate_video`.
- R9. A rendered video run ends with a playable, stitched 9:16 MP4 surfaced in the workspace feed (`content_outputs.video_url`), contingent on the stitch worker being live.

**Staff access + attributed chat**

- R10. Any `is_staff` user can open any non-archived client workspace and use all features — chat, generate content, approve, and publish — subject to R14 and R16.
- R11. Every chat message is labelled with its human sender's name — the client, or the specific staff member who sent it.
- R12. Each conversation records who started it (its owner).
- R13. A staff member may start a new conversation or continue one they started, and may not post into a conversation started by anyone else (the client or another staffer). The client is unaffected on their own conversations.
- R14. On regulated/compliance-gated workspaces, separation-of-duties holds: a person cannot approve compliance content they authored; a second person must.
- R15. All conversations in a workspace are readable by everyone with workspace access (client and all staff); there is no message-level read restriction.
- R16. Publishing to a client's real social accounts requires the client's connected accounts and per-workspace `publish_content` enablement — not blanket-on.

### Key Flows

- F1. **Video: chat request to finished MP4**
  - **Trigger:** A user asks the agent to make a video in workspace chat.
  - **Actors:** A1/A2 (requester), A3 (agent).
  - **Steps:** Agent calls `generate_video` → storyboard posted to the feed as `pending_review` (nothing charged) → agent tells the user it is a storyboard awaiting approval → human clicks Approve → per-scene render (keyframe + Seedance clip + ElevenLabs narration) → Railway ffmpeg stitch → row flips to `completed` with a stitched 9:16 `video_url`.
  - **Covered by:** R5, R6, R7, R8, R9.
- F2. **Staff chat: attribution + ownership**
  - **Trigger:** A staff member opens a workspace they do not own and wants to use the agent.
  - **Actors:** A2 (staff), A1 (client, as a bystander whose conversations are read-only to staff).
  - **Steps:** Staff reads any conversation in the workspace → to participate, starts a new conversation (recorded as owner; each message labelled with their name) or continues one they own → attempting to post into another user's conversation is blocked at the composer and rejected server-side.
  - **Covered by:** R11, R12, R13, R15.

```mermaid
flowchart TB
  U["User: make a 30s video (chat)"] --> A{"Agent picks a tool"}
  A -->|"today: system prompt"| W["generate_full_pipeline(video)"]
  W --> T["Storyboard + script as TEXT — no render leg"]
  T --> X["Feed item badged Video, no MP4 (the bug)"]
  A -->|"fix: route here"| G["generate_video"]
  G --> S["Storyboard posted, pending_review, nothing charged"]
  S --> AP{"Human Approve?"}
  AP -->|"yes"| R["Per-scene render: keyframe + Seedance + ElevenLabs VO"]
  R --> ST["Railway ffmpeg stitch"]
  ST --> M["Completed 9:16 MP4 in feed"]
  AP -->|"no"| S
```

### Acceptance Examples

- AE1. **Covers R6, R7.** Given a video request, when the agent produces a storyboard, then the chat message says it is a storyboard awaiting approval and shows Approve — it does not say a video was created, and no credits are charged yet.
- AE2. **Covers R13, R15.** Given a conversation started by the client, when staff member S opens it, then S can read it but the composer is disabled; S can still start a new conversation in the same workspace.
- AE3. **Covers R11, R13.** Given a conversation S started earlier, when S posts a message, then it succeeds and renders labelled with S's name.
- AE4. **Covers R14.** Given a compliance piece authored by staff member S in a regulated workspace, when S tries to approve it, then approval is blocked; another staffer or the client can approve.
- AE5. **Covers R1, R2.** Given an English-copy carousel run in production, when the slide renders, then the headline and body appear in the brand font with no `□` boxes, over text-free art.

### Scope Boundaries

- Agent/workspace path only — not the manual `/dashboard/create` wizard carousel/video paths. (The twin Figma-compositor font bug is still fixed under R3 so it cannot resurface.)
- No new video type and no video review-UX rework — `generate_video` is used as built.
- Latin scripts only for the overlay font; non-Latin coverage (Arabic, CJK, Thai) is deferred.
- The client's own-conversation behavior is unchanged; the ownership rule constrains staff only.

**Deferred to follow-up work:** (1) Wiring real social posting to a client's own accounts — the live `/api/social/post` path + per-client OAuth `social_connections`. The client publish route is a deliberate dry-run today, so this plan grants staff the publish capability but does not build real posting (KTD8). (2) Brand-correct Fraunces + Inter Latin-subset overlay fonts — the tofu fix ships on the already-bundled font first (KTD2). (3) The video approve-render route's regulated block (defense-in-depth, low impact — see U13 note).

### Dependencies / Assumptions

- The Railway ffmpeg **stitch worker** is deployed and healthy (redeployed in the 2026-07-19 batch); R9 assumes it is live — verify in prod. If down, a video run ends at `video_status='rendered'` (scenes rendered, not stitched).
- `generate_video` and its downstream (GPT Image 2 keyframes, Seedance clips, ElevenLabs narration, stitch) are on `main` and functional (verified live in berita ks).
- The staff gate is `publishers.is_staff` (10 users today), not `full_platform_access` (74 users).
- Publishing depends on the client having connected social accounts and `publish_content` enabled for that workspace.

### Sources / Research

**Carousel**

- `src/lib/content/overlay-slide-text.ts` — the sharp/SVG overlay; names only system fonts (`Georgia`/`Arial`/`DejaVu`, ~136-138); has a `<defs>` at ~149-155. Root cause of the tofu.
- `src/lib/content/infographic-image.ts` (~439-447 font-family; `<defs>` ~467-472) — a THIRD site sharing the same helper module; same latent reliance.
- `src/lib/content/render-native-graphic.ts` — native slide pipeline; text-free image prompt `NATIVE_IMAGE_SYSTEM` (~24-35), overlay call (~198). No change needed (fix is inside the overlay).
- `src/lib/figma/compose-slide-server.ts` (~312 font-family; SVG assembled ~322, no `<defs>`) — the twin serverless compositor (R3).
- `src/lib/og/hero-og-image.tsx` — the **serverless-proven** font-buffer render precedent (satori via `next/og`, `fonts:[{name,data}]`). Solution doc: `docs/solutions/integration-issues/next-og-opengraph-image-satori-fonts-and-asset-bundling.md`.
- **sharp/librsvg constraint (doc-review, confirmed via sharp docs):** "Embedded SVG fonts are not supported" — librsvg resolves fonts only via system fontconfig, so an inline base64 `@font-face` is ignored. The sharp-native serverless mechanism is `FONTCONFIG_PATH` + a bundled TTF; `next.config.js` has no `outputFileTracingIncludes` today. sharp `^0.34.5`.
- Fonts on disk: only `public/fonts/carousel/{Saira,Montserrat}-*.ttf` (CLAUDE.md preserves these for carousel render parity). Fraunces/Inter are `next/font/google` (no embeddable TTF today).

**Video**

- `src/lib/agent/workspace-context.ts` (~123/127/134) — `buildAgentSystemPrompt` steers video to `generate_full_pipeline`, never names `generate_video`.
- `src/lib/agent/tool-definitions.ts` (~47-97 `generate_full_pipeline`, modality enum ~65; ~204-222 `generate_video`).
- `src/lib/agent/tool-policy.ts` — both tools in the default enabled set; only `publish_content` is gated (no policy change needed).
- `src/lib/agent/agent-tools.ts` — `executeGenerateFullPipeline` (~263-457, video handling ~278-285/333-373), `executeGenerateVideo` (~1074-1201, honest multi-scene message ~1146-1165).
- `src/lib/agent/agent-loop.ts` (~503-507) — tool result JSON is summarized by the model into the user-facing prose (the honesty lever).
- `src/lib/agent/video/route-video.ts` (`decideVideoRoute` ~51-91), `src/lib/agent/video/stitch.ts` (`triggerStitch` ~213-258 reads `VIDEO_STITCH_WORKER_URL`/`_SECRET`), `stitch-worker/`.
- `docs/plans/2026-07-18-002-feat-agent-native-video-plan.md` — the shipped Phase-1 video plan.

**Staff / chat**

- `src/lib/workspace/resolve-workspace-actor.ts` — predicate `created_by = actor OR is_staff(actor)`; returns `via: 'owner' | 'staff'`, `actorUserId`, service (RLS-bypassed) `client`, and the workspace row incl. `created_by`.
- `is_staff(uid)` SQL function + `publishers.is_staff` (`supabase/baseline/0001_public_schema.sql`).
- `src/app/api/agent/[workspaceId]/chat/route.ts` — create branch (~108-122, no owner); existing-conversation branch (~92-107, workspace-only check); task insert stamps `triggered_by: user.id` (~129-141).
- `src/lib/agent/agent-loop.ts` (~322-328) — user-message insert stores no sender; `userId` is in scope (`AgentLoopInput` ~42). Verified: the chat route is the only conversation-creation + only user-message-insert path today.
- `src/app/api/agent/[workspaceId]/conversations/route.ts` (batch-title fetch ~51-70), `.../conversations/[conversationId]/messages/route.ts` (~40-45).
- `src/components/workspace/ChatMessage.tsx` (`ChatMessageData` ~84-91; user bubble ~125-133), `ChatPanel.tsx` (`mapDbMessage` ~23-36; composer ~540-568; dropdown ~471-495; optimistic bubble ~190-196).
- `src/lib/compliance/gate.ts` (`approvePiece` SoD refusal ~369-371); `isRegulatedWorkspace()` (`src/lib/agent/agent-tools.ts:63-70`, module-private today); `src/app/api/content-feed/[id]/review/route.ts` (~68-84, uses the RLS-scoped user client; `content_outputs_{select,update}_own` are owner-only, no `is_staff` arm); `executeReviewContent` regulated block (`agent-tools.ts:517-522`, uses the service client).
- `src/app/api/workspaces/[id]/route.ts` — `agent_config.enabledTools` PATCH, gated on `is_staff` (so `publish_content` is staff-enableable).
- Migration convention: `supabase/migrations/` deltas stack on `supabase/baseline/`; `agent_*` DDL is hand-run (`APPLIED TO PROD` header). Patterns: `20260716_client_onboarding_status.sql` (add-column + in-txn backfill), `20260716_client_onboarding_status_block_writes.sql` (server-managed trigger), `20260716_extend_story_block_client_writes_camera_move.sql` (CREATE OR REPLACE for a new column).
- Tests: `__tests__/integration/rls-smoke.test.ts` (`npm run test:integration`; helpers `asRole`/`seedUser`/`seedWorkspace` in `__tests__/integration/db.ts`); route/unit tests under `__tests__/api/agent/` and `src/lib/workspace/__tests__/`.
- Solution docs: `server-managed-column-guard-must-cover-every-write-verb.md`, `story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md`, `supabase-before-update-guard-verification-set-role-false-negative.md`, `supabase-schema-baseline-postgres-integration-test-harness.md`.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Carousel fix = render text with a font-buffer engine, NOT an embedded SVG `@font-face`.** sharp/librsvg (the current overlay renderer) does **not** support embedded SVG fonts (sharp's docs: *"Embedded SVG fonts are not supported"*); librsvg resolves fonts only via system fontconfig, so a base64-`@font-face`-in-`<defs>` would leave the tofu in place while a string-only test passes green. Two viable mechanisms, chosen by a spike (U1): **(a) preferred, proven in this repo** — render the text as a transparent PNG via `next/og` / satori, which takes font buffers directly (as `src/lib/og/hero-og-image.tsx` does serverlessly), then composite it over the sharp-processed image; **(b) sharp-native** — bundle the TTF into the serverless function via `outputFileTracingIncludes` (absent today) + a `fonts.conf` + `FONTCONFIG_PATH`, and reference the font by plain family name. Every gate must include a **real glyph render**, never a string assertion.
- KTD2. **Font = the already-bundled `public/fonts/carousel/Montserrat-*.ttf` as the primary embedded face.** Zero new tooling; CLAUDE.md already preserves these carousel faces for render parity. This unblocks the test-blocker track without a font-subsetting pipeline (which has no repo precedent). Brand-correct **Fraunces + Inter** Latin-subsets are a **decoupled follow-up** (also fixes the Georgia/Arial drift), off the critical path. Montserrat gives sans headlines — accepted for the fix; Fraunces restores the serif headline later.
- KTD3. **Video fix = REMOVE `modality:'video'` from `generate_full_pipeline`, not redirect.** Incompatible contracts (article-centric vs prompt/script-centric); removing (reject with a redirecting error) is cleaner and self-correcting. No tool-policy change (both tools are already default-enabled). The redirect error must be **prescriptive** — *"Video is produced by generate_video; call it now, do not report failure"* — because self-correction on a temp-0.7 turn (especially mid-conversation, with the old pattern in context) is not guaranteed; a bland `{success:false}` risks the model apologizing or retrying the wrong tool. U5 adds a mid-conversation staging assertion.
- KTD4. **Video honesty is fixed via the tool-result text, not post-processing.** The false "I've created a video" is the model summarizing the tool-result JSON. `generate_video`'s multi-scene result already returns the honest "storyboard ready… nothing charged… approve to render"; the redirect error (KTD3) plus a system-prompt honesty rule (U5) keep single-scene/avatar narrated as "rendering", not "done". (Single-scene/avatar honesty is prompt-only — softer than the multi-scene data message — but the primary "make a 30s video" case routes to multi-scene, which carries the honest text.)
- KTD5. **The staff guardrail is enforced in the app layer, not RLS.** The chat/message/conversation routes read+write via the RLS-bypassing service client (after `resolveWorkspaceActor` authorizes), so RLS is not the live boundary — cross-workspace read transparency already works. Add `agent_conversations.started_by` + `agent_messages.sender_id`; stamp them server-side; enforce "staff may only post in a conversation they started" in the chat route using `actor.via` + `started_by`. A NULL `started_by` (legacy) is treated as open so historical threads never hard-lock — a deliberate fail-open matching today's state (staff can already post anywhere), **bounded** by U7-before-deploy and quantifying the NULL count (see U7, Sequencing).
- KTD6. **Attribution columns are server-managed via a NULL-aware block-writes trigger.** A workspace creator could otherwise forge — or **clear** — `sender_id`/`started_by` through direct PostgREST. Clearing is the subtle bypass: if the guard is NULL-blind, a staffer runs `UPDATE agent_conversations SET started_by = NULL` on the client's conversation, and KTD5's NULL-open rule then lets them post — defeating R13. So the trigger uses `NEW.<col> IS DISTINCT FROM OLD.<col>` (NULL-aware, blocks clearing too) and the INSERT arm blocks any non-service-role insert supplying the column. New migration, `CREATE OR REPLACE`, with the `REVOKE … / GRANT TO service_role` footer; verb scope re-derived per table.
- KTD7. **The compliance carve-out reuses the existing gate.** SoD on regulated approvals is already enforced in `src/lib/compliance/gate.ts` (`approvePiece`) AND the DB (`append_compliance_audit_and_transition`). Net-new work: the legacy human review route doesn't block regulated workspaces (a regulated approval could sneak through the non-gated `review_status` path). Non-regulated approval stays open to any staff.
- KTD8. **Publish = grant the capability; real social posting stays out of scope.** `publish_content` is enabled per workspace via `agent_config.enabledTools`. **Note (security):** that PATCH is `is_staff`-gated, so `publish_content` is a **staff** toggle, not client consent — any staffer can self-enable it. Today publish is a dry-run (nil impact), but the deferred real-posting effort MUST gate outward posting on a **client-owned** consent signal (e.g. the client having connected the account), never on staff-editable `enabledTools`.

### High-Level Technical Design

The video-routing fix is the F1 flowchart in the Product Contract. The staff chat write-guardrail:

```mermaid
flowchart TB
  M["POST /agent/[workspaceId]/chat"] --> RA["resolveWorkspaceActor: via, actorUserId"]
  RA --> EX{"Existing conversation?"}
  EX -->|"no"| NEW["Create: started_by = actor; message sender_id = actor"]
  EX -->|"yes"| OWN{"via = staff AND started_by set AND started_by != actor?"}
  OWN -->|"yes"| B["403 read-only — start your own chat"]
  OWN -->|"no: owner, self, or legacy-null"| POST["Insert message sender_id = actor"]
  NEW --> RENDER["UI bubble labelled with sender name"]
  POST --> RENDER
```

### Assumptions

- **Carousel is spike-gated (KTD1):** U1 confirms glyphs actually render on Vercel sharp `0.34.5` before U2 wires it. Embedded SVG `@font-face` is ruled out; the choice is satori-text-layer (preferred) vs `FONTCONFIG_PATH`.
- **Fail-open on NULL `started_by` is deliberate** (matches today's state where staff can post anywhere) but bounded: U7 is applied before any conversation-creating deploy, and the residual NULL count is quantified at migration time, so the open window closes going forward.
- The stitch-worker redeploy (U6) is operational only; the app-side video fix (U4/U5) is independent — video becomes reachable via chat regardless, and stitch produces the final MP4 once the worker is confirmed.

### Sequencing

- **Phase A — Carousel (U1–U3):** independent; ship first (test blocker). U1 (spike) gates U2.
- **Phase B — Video (U4–U6):** independent of A; ship first (test blocker). U4/U5 are the code fix; U6 is the ops precondition for the final MP4.
- **Phase C — Staff (U7–U13):** U7 (columns + backfill) → U8 (trigger) → U9/U10 (write path) → U11 (API) → U12 (UI); U13 (review-route approve + compliance gap) is independent within C.
- **Deploy gate (Phase C, load-bearing):** the U7 + U8 migrations MUST be hand-applied and `information_schema`-probed in **prod BEFORE** the U9–U12 code deploys. Committing the `.sql` in the same PR is **not** enough — hand-run DDL is decoupled from Vercel auto-deploy, and U10's `sender_id` insert runs on **every** chat turn, so a missing column = total chat outage (all workspaces, incl. berita ks).

---

## Implementation Units

**Phase A — Carousel legibility (test blocker)**

### U1. Carousel font-render spike + mechanism

- **Goal:** A serverless-proven way to render overlay text with real glyphs (no tofu).
- **Requirements:** R1, R3.
- **Dependencies:** none.
- **Files:** a throwaway spike (scratch) rendering one slide through the real sharp pipeline; then the chosen mechanism — either `src/lib/content/overlay-text-satori.tsx` (satori/`next/og` text-layer → transparent PNG) OR `src/lib/content/overlay-fonts.ts` + `next.config.js` (`outputFileTracingIncludes`) + a bundled `fonts.conf`; `__tests__/lib/content/overlay-text-render.test.ts`.
- **Approach:** FIRST spike both candidates against a real render and eyeball glyphs — sharp/librsvg does NOT honor an embedded `@font-face` (KTD1). Adopt **(a) satori text-layer** (preferred; proven by `hero-og-image.tsx`, which already loads font buffers serverlessly) unless the spike shows **(b) `FONTCONFIG_PATH` + bundled TTF** works and is simpler. Use the bundled Montserrat TTF (KTD2). Expose a testable pure builder that emits the text-layer artifact.
- **Patterns:** `src/lib/og/hero-og-image.tsx` (satori font-buffer loading, serverless-proven); sharp docs "Embedded SVG fonts are not supported".
- **Test scenarios:** a REAL render (not a string assertion) of a Latin headline produces non-transparent glyph pixels in the text region (compare against an all-`.notdef` tofu baseline); the chosen mechanism resolves the bundled family; a deliberately-missing font makes the test fail. `Covers R1.`
- **Verification:** the spike render shows legible glyphs on the Vercel runtime (or a local sharp/satori render matching it).
- **Execution note:** the render assertion is load-bearing — a string-only assert cannot catch the librsvg tofu failure mode, which is exactly how the original approach would have shipped broken.

### U2. Wire the proven text mechanism into the three overlay sites

- **Goal:** All three server-side overlays render text with real glyphs — no tofu.
- **Requirements:** R1, R2, R3.
- **Dependencies:** U1.
- **Files:** `src/lib/content/overlay-slide-text.ts` (extract exported `buildSlideSvg()`/text-layer builder), `src/lib/content/infographic-image.ts`, `src/lib/figma/compose-slide-server.ts`; `__tests__/lib/content/overlay-slide-text.test.ts`.
- **Approach:** replace each site's text rendering with the U1 mechanism (satori text-layer composited via sharp, or fontconfig-resolved plain family names). Keep sharp for image crop/scrim; only the TEXT rendering changes. `render-native-graphic.ts` needs no change. For the Figma twin, map its dynamic `sanitizeFontFamily` output to one embedded face.
- **Patterns:** `computeInfographicLayout` is already exported from `infographic-image.ts` for unit testing — mirror that for the text-layer builder.
- **Test scenarios:** a REAL render per site shows legible glyphs (pixel/region assertion), not `.notdef`; the existing `infographic-image.test.ts` metadata assertions still pass. `Covers AE5.`
- **Verification:** `npx vitest run __tests__/lib/content/overlay-slide-text.test.ts __tests__/lib/content/infographic-image.test.ts`; a staging render of an English slide across all three sites shows no `□`.

### U3. Suppress AI ghost-text in the native image prompt (secondary)

- **Goal:** Cut the faint garbled text the image model bakes into the art.
- **Requirements:** R4.
- **Dependencies:** none.
- **Files:** `src/lib/content/render-native-graphic.ts` (`NATIVE_IMAGE_SYSTEM` ~24-35).
- **Approach:** Strengthen the positive-prompt "no text / letters / words / signage" instruction (Seedream/BytePlus ignores `negative_prompt`). Optionally down-rank text-heavy reference images before conditioning.
- **Patterns:** the existing `NATIVE_IMAGE_SYSTEM` text-exclusion clause.
- **Test scenarios:** `Test expectation: none — prompt-copy change; validate by staging render (fewer baked-text artifacts).`
- **Verification:** staging carousel render shows reduced ghost-text with no regression in style transfer.
- **Execution note:** Lowest priority — R1 (U1/U2) is the real fix; ship U3 after the two test-blocker tracks (R4 is a deferred/secondary line in the DoD).

**Phase B — Agent video routing (test blocker)**

### U4. Remove `modality:'video'` from `generate_full_pipeline`

- **Goal:** The article-centric pipeline no longer pretends to make a video.
- **Requirements:** R5, R8.
- **Dependencies:** none.
- **Files:** `src/lib/agent/tool-definitions.ts` (drop `'video'` from the `modality` enum ~65; update descriptions ~57, ~67-69), `src/lib/agent/agent-tools.ts` (`executeGenerateFullPipeline` — reject `modality==='video'` ~278-285), `src/lib/agent/__tests__/generate-pipeline-format-intent.test.ts` (update the enum assertion ~57).
- **Approach:** Narrow the enum to `['text','carousel','audio','image']`; in the executor, return a **prescriptive** `{ success:false, error:'Video is produced by generate_video — call generate_video now; do not report failure.' }` before `prepareRun`/`routeByFormat` (KTD3). The error feeds back through the loop and the model re-calls `generate_video`.
- **Patterns:** `presetSpecNameForMediaModality` has one non-test caller (`agent-tools.ts:334`) — narrow only at the agent boundary. `docs/solutions/logic-errors/freeform-format-intent-preset-anchor-and-bounds.md`.
- **Test scenarios:** `generate_full_pipeline` with `modality:'video'` → `success:false` naming `generate_video`, and `prepareRun`/`routeByFormat` NOT called; the `modality` enum equals `['text','carousel','audio','image']`; `modality:'carousel'`/`'text'` still succeed. `Covers R8.`
- **Verification:** `npx vitest run src/lib/agent/__tests__/generate-pipeline-format-intent.test.ts __tests__/lib/agent/agent-tools.test.ts`.

### U5. Steer the agent to `generate_video` + honesty rule

- **Goal:** The agent reaches for the real video pipeline and reports the true state — cold AND mid-conversation.
- **Requirements:** R5, R6.
- **Dependencies:** U4.
- **Files:** `src/lib/agent/workspace-context.ts` (`buildAgentSystemPrompt` — add a `generate_video` capability line ~127; remove `"video"` from the `generate_full_pipeline` modality guidance ~134; add an honesty rule ~136-142), `__tests__/lib/agent/workspace-context-video-steer.test.ts` (new).
- **Approach:** Tell the model: a real video deliverable → `generate_video` (auto-routes avatar vs multi-scene from Brand Kit config); `generate_full_pipeline` only ever writes a video *script* as `modality:'text'`. Honesty rule: after `generate_video`, report the true state — a multi-scene request returns a storyboard pending review with nothing rendered/charged; never claim a finished video until scenes render and stitch.
- **Patterns:** the Avatar Studio prompt block (`workspace-context.ts:158-186`) documents `generate_avatar` — mirror its shape. Prompt-content assertion precedent: `__tests__/lib/agent/workspace-context-visual-identity.test.ts`.
- **Test scenarios:** `buildAgentSystemPrompt(...)` contains `generate_video`; does NOT instruct passing `modality:"video"`; contains a video honesty/approval clause. Add a **mid-conversation** staging assertion (a video request issued after prior turns re-routes to `generate_video`, not `generate_full_pipeline`). `Covers R5, R6.`
- **Verification:** `npx vitest run __tests__/lib/agent/workspace-context-video-steer.test.ts`; a staging chat "make a 30s video" (cold and mid-conversation) calls `generate_video`.

### U6. Verify + redeploy the stitch worker (operational)

- **Goal:** The final stitch runs in prod so a video ends as one MP4.
- **Requirements:** R9.
- **Dependencies:** none (independent of U4/U5).
- **Files:** `stitch-worker/` (redeploy; no app code change); Vercel prod env.
- **Approach:** Confirm Vercel Production has both `VIDEO_STITCH_WORKER_URL` and `VIDEO_STITCH_WORKER_SECRET` (both required, or `triggerStitch` silently no-ops → items strand at `video_status='rendered'`). `GET <url>/health` → `{ok:true}`. Redeploy the Railway worker from `stitch-worker/`.
- **Patterns:** `src/lib/agent/video/stitch.ts` (`triggerStitch` ~213-258).
- **Test scenarios:** `Test expectation: none — operational verification.` Render a 2-scene video in staging → `video_status='completed'` + a playable `video_url`.
- **Verification:** a staging video reaches `completed` with a stitched 9:16 MP4 (R9).

**Phase C — Staff access + attributed chat**

### U7. Migration — attribution columns + unambiguous backfill

- **Goal:** Conversations know their owner; messages know their sender — without mis-attribution.
- **Requirements:** R11, R12.
- **Dependencies:** none. (See the Sequencing deploy gate — this MUST land in prod before U9–U12 deploy.)
- **Files:** create `supabase/migrations/20260719_add_agent_chat_attribution.sql`.
- **Approach:** `BEGIN;` add `agent_conversations.started_by uuid REFERENCES publishers(id)` and `agent_messages.sender_id uuid REFERENCES publishers(id)` (both `IF NOT EXISTS`, nullable); backfill in-txn — conversation owner = earliest `agent_tasks.triggered_by` per `conversation_id` (`DISTINCT ON … ORDER BY created_at ASC`); message sender for `role='user'` rows = `agent_tasks` match on `conversation_id` + `input->>'message' = content` **only when the match resolves to exactly one distinct `triggered_by`** (`GROUP BY conversation_id, content HAVING count(DISTINCT triggered_by)=1`) — an ambiguous multi-human match leaves `sender_id` NULL (renders unlabelled) rather than guess a wrong name; unmatched → NULL; `COMMIT;`. Hand-run with an `APPLIED TO PROD` header; probe `information_schema` after.
- **Patterns:** `supabase/migrations/20260716_client_onboarding_status.sql` (add-column + in-txn backfill).
- **Test scenarios:** `Test expectation: verified by U8's integration test + a post-apply probe.` Record the count of `role='user'` rows with >1 distinct `triggered_by` for the same `(conversation_id, content)` (the mis-attribution blast radius) and confirm they resolve to NULL, not a wrong name; a residual NULL-sender count on legacy rows is acceptable.
- **Verification:** `information_schema.columns` shows both columns; spot-check a known conversation's `started_by` = its first task's `triggered_by`, and that no multi-human legacy thread is mis-labelled.
- **Execution note:** DDL is hand-applied to prod (no `apply_migration`); the file is committed for the record. Apply + probe in prod BEFORE the U9–U12 code merges (Sequencing deploy gate).

### U8. Migration — NULL-aware block-writes trigger for attribution columns

- **Goal:** Only the service role can set OR clear `started_by`/`sender_id`; a client can neither forge nor NULL-out attribution.
- **Requirements:** R11, R12 (integrity); protects R13.
- **Dependencies:** U7.
- **Files:** create `supabase/migrations/20260719_agent_chat_attribution_block_writes.sql`.
- **Approach:** `CREATE OR REPLACE FUNCTION` + `BEFORE INSERT OR UPDATE` triggers on `agent_conversations` (`started_by`) and `agent_messages` (`sender_id`) that raise `42501` when `auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL` and the guarded column changes. The UPDATE arm uses `NEW.<col> IS DISTINCT FROM OLD.<col>` (NULL-aware — so **clearing to NULL is also rejected**, closing the KTD5 NULL-open bypass); the INSERT arm blocks any non-service-role insert supplying the column. Re-assert the `REVOKE EXECUTE … FROM PUBLIC, anon, authenticated; GRANT … TO service_role` footer. Hand-run.
- **Patterns:** `20260716_client_onboarding_status_block_writes.sql` (auth.role guard, TG_OP arms, footer); `20260716_extend_story_block_client_writes_camera_move.sql` (CREATE OR REPLACE). Solution docs on the verb-copy trap + false-negative verification.
- **Test scenarios (integration — `__tests__/integration/rls-smoke.test.ts`):** as the workspace creator (`asRole('authenticated', OWNING_userId, …)`), a forged UPDATE of `sender_id`/`started_by` → `42501`; **a forged `UPDATE started_by = NULL` → `42501`** (the NULL-clearing bypass); a forged INSERT setting either column → `42501`; a normal content/title write still succeeds; the real service-role insert path still succeeds. `Covers R11, R12, R13.`
- **Verification:** `npm run test:integration` green; prod-probe with a rolled-back `DO` under forged `request.jwt.claims` (owning user, no `SET ROLE`).
- **Execution note:** Prove the guard BOTH ways (forged write blocked AND real insert succeeds) — a block-only test passes while chat is broken for everyone.

### U9. Chat route — stamp conversation owner + enforce the post-guardrail

- **Goal:** New conversations record their starter; staff can't post into someone else's.
- **Requirements:** R12, R13.
- **Dependencies:** U7.
- **Files:** `src/app/api/agent/[workspaceId]/chat/route.ts` (create branch ~108-122; existing-conversation branch ~92-107), `__tests__/api/agent/chat-owner-guard.test.ts` (new).
- **Approach:** On create, insert `{ workspace_id, started_by: user.id }`. On an existing conversation, extend the select to include `started_by`; when `actor.via === 'staff'` and `started_by` is non-null and `!== user.id`, return 403. Owner (`via:'owner'`) and legacy-NULL owner skip the check (KTD5). Reuse `user.id`.
- **Patterns:** the existing workspace-membership check; `__tests__/api/agent/chat-onboarding-gate.test.ts`.
- **Test scenarios:** staff posting into a client-started conversation → 403; staff posting into another staffer's conversation → 403; staff continuing their own → 200; client posting in their own → 200; a new conversation stamps `started_by = user.id`; a legacy NULL-owner conversation is not blocked. `Covers AE2, AE3; R13.`
- **Verification:** `npx vitest run __tests__/api/agent/chat-owner-guard.test.ts`.

### U10. Agent-loop — persist the message sender

- **Goal:** Every human message records who sent it.
- **Requirements:** R11.
- **Dependencies:** U7.
- **Files:** `src/lib/agent/agent-loop.ts` (user-message insert ~322-328).
- **Approach:** Add `sender_id: userId` to the `role:'user'` insert (`userId` already in `AgentLoopInput`). Agent/tool/system inserts leave `sender_id` NULL.
- **Test scenarios:** a user turn persists `agent_messages.sender_id = userId`; an agent/tool turn persists `sender_id = NULL` (assert in the U9 route test or a small agent-loop unit test).
- **Verification:** covered by U9's route test asserting the persisted row.

### U11. API — return sender name + conversation owner + canReply

- **Goal:** The client has the data to label messages and gate the composer.
- **Requirements:** R11, R12, R13.
- **Dependencies:** U7, U10. (U9 stamps `started_by` on create, but U11 only reads the column — U11 can build in parallel with U9.)
- **Files:** `src/app/api/agent/[workspaceId]/conversations/[conversationId]/messages/route.ts` (~40-45), `src/app/api/agent/[workspaceId]/conversations/route.ts` (~34-39).
- **Approach:** Messages route: select `sender_id`; resolve `senderName` via a batch `publishers` fetch (distinct sender_ids → one `.in('id', …)` map) mirroring `conversations/route.ts:51-70`; label = `display_name || name || 'Unknown'`. Conversations route: select `started_by`; resolve owner name; compute `canReply = actor.via === 'owner' || started_by === user.id || started_by == null`; expose `owner: { id, name }` + `canReply`.
- **Patterns:** the batch-fetch in `conversations/route.ts:51-70`; the `display_name || name` coalesce in `gate.ts:268`.
- **Test scenarios:** the messages payload carries `senderName` for a user message and null/absent for agent messages; the conversations payload carries `owner.name` and `canReply=false` for a staff viewer on the client's conversation, `true` on their own. `Covers R11, R12, R13.`
- **Verification:** `npx vitest run` on the two route tests.

### U12. Chat UI — sender label + read-only composer + "started by"

- **Goal:** Names are visible; staff can't type into others' threads.
- **Requirements:** R11, R13, R15.
- **Dependencies:** U11.
- **Files:** `src/components/workspace/ChatMessage.tsx` (`ChatMessageData` ~84-91; user bubble ~125-133), `src/components/workspace/ChatPanel.tsx` (`mapDbMessage` ~23-36; `DbMessage` ~15-21; composer ~540-568; dropdown ~471-495; optimistic bubble ~190-196; `ConversationSummary` ~9-13).
- **Approach:** Add `senderName` to `ChatMessageData` and render it on the user bubble. Thread it through `mapDbMessage`/`DbMessage`. Disable the textarea + send button when the loaded conversation's `canReply` is false, with a hint ("Read-only — start a new chat to reply"); keep new-chat enabled. Add a "started by {owner}" sub-line in the dropdown. The optimistic user bubble carries the viewer's own name.
- **Patterns:** the existing `role`-branched bubble render; the streaming-disabled composer state.
- **Test scenarios:** a user message renders with its sender name; the agent bubble renders no human label; the composer is disabled with the hint when `canReply` is false and enabled on an owned/new thread; the dropdown shows "started by …".
- **Verification:** `npm run build` + `npm run lint`; manual — staffer read-only on the client's thread, can type in a new thread; both show names.

### U13. Staff approve on the human review route — RLS fix + regulated block

- **Goal:** A staffer can approve a client's/colleague's non-regulated content via the review button; regulated approvals still route to the compliance gate.
- **Requirements:** R10, R14.
- **Dependencies:** none.
- **Files:** `src/app/api/content-feed/[id]/review/route.ts` (~68-84).
- **Approach:** TWO fixes. (1) **RLS:** the route fetches+updates `content_outputs` via the RLS-scoped USER client, and `content_outputs_{select,update}_own` are owner-only (`run_id → runs.publisher_id = auth.uid()`, no `is_staff` arm) — so a staffer approving non-owned content is filtered to zero rows → 404, making KD3's "staff approve, access already exists" false for this surface. After `resolveWorkspaceActor` authorizes, do the fetch AND update via `actor.client` (service client), mirroring the conversations/messages routes. (The agent path `executeReviewContent` already uses the service client, so the capability exists there — this closes the review-button gap.) (2) **Regulated:** before flipping `review_status`, reject when `isRegulatedWorkspace()` is true — regulated approvals go through the compliance gate (mirror `executeReviewContent:517-522`).
- **Patterns:** `actor.client` usage in `conversations/route.ts`; `isRegulatedWorkspace()` (`agent-tools.ts:63-70`) — **export or relocate it to a shared module** (it's module-private today) rather than duplicate inline.
- **Test scenarios:** a staffer approving a client-generated NON-regulated `content_output` → 200 (service client); the review route on a regulated workspace → 4xx (compliance gate); non-regulated non-staff unchanged. `Covers R10, R14.`
- **Verification:** `npx vitest run` on the review-route test; the compliance `rls-smoke` SoD assertions still hold.
- **Note (deferred, FYI):** the video approve-render route (`/w/[workspaceId]/video/[id]/approve-render`) also flips `review_status='approved'` without a regulated block — low impact (`assertPublishAllowed` blocks regulated publish + regulated video is unsupported), so it's deferred defense-in-depth (Scope Boundaries → Deferred), not part of U13.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Unit tests | `npx vitest run <path>` | U2, U4, U5, U9, U11, U13 |
| Render spike (real glyphs, not string assert) | manual/local: legible glyphs on Vercel sharp before U2 | R1 (U1) |
| Integration (RLS/trigger, real Postgres) | `npm run test:integration` | U8 (incl. the NULL-clearing case) |
| Build | `npm run build` | U2, U12, and all TS changes |
| Lint | `npm run lint` | all |
| Staging — carousel | English slide renders LEGIBLE glyphs (real render) — no `□`, over text-free art — across all three sites (overlay-slide-text, infographic-image, figma composer) | R1, R2, R3 (U1/U2) |
| Staging — video | "make a 30s video" (cold + mid-conversation) calls `generate_video`, returns a storyboard pending review; after Approve, ends at `completed` with a playable MP4 | R5–R9 (U4/U5/U6) |
| Staging — staff chat | staffer read-only on the client's thread, can start their own; messages name-labelled | R11, R13, R15 (U9/U12) |
| Staging — staff approve | a staffer approves a client-generated non-regulated content → 200; regulated → routed to the compliance gate | R10, R14 (U13) |
| Prod DDL probe (BEFORE code deploy) | `information_schema` / `pg_proc` shows both columns + the NULL-aware block-writes trigger | U7, U8 |

## Definition of Done

- **Carousel:** all three overlay sites render Latin text with REAL glyphs (verified by a render spike, not a string assertion — embedded SVG `@font-face` is ruled out) with no `.notdef` boxes in serverless, using the bundled Montserrat face (R1–R3; R4 secondary/deferred to a follow-up; Fraunces/Inter deferred); U1/U2 render tests green.
- **Video:** a chat "make a video" reaches `generate_video` (never the text-only pipeline) cold and mid-conversation, the agent's message reflects the true storyboard-pending-review state (no false "video created"), and — with the stitch worker confirmed live — Approve yields a stitched 9:16 MP4 (R5–R9); U4/U5 tests green; U6 verified.
- **Staff:** `agent_conversations.started_by` + `agent_messages.sender_id` added, unambiguously backfilled (ambiguous multi-human matches → unlabelled, never a wrong name), and service-managed (U7/U8 — the block-writes trigger is NULL-aware, so clearing to NULL is rejected, and is proven both ways); the chat route enforces "post only in your own/new conversations" for staff (U9); messages persist + display the sender name (U10–U12); the composer is read-only on others' threads; the human review route approves non-owned non-regulated content via the service client (U13, R10); all conversations remain readable by everyone with workspace access (R10–R15).
- **Compliance:** regulated approvals continue through the compliance gate (SoD enforced), with the legacy review route now blocking regulated workspaces (R14); publish remains capability-only (real social posting not wired, and its enablement is a staff toggle — the deferred effort must add a client-consent gate — R16 respected).
- **Deploy gate satisfied:** the U7/U8 migrations were hand-applied and `information_schema`-probed in prod BEFORE the U9–U12 code deployed.
- The two test-blocker tracks (carousel, video) ship independently of and ahead of the staff track.
- `npm run build` and `npm run lint` pass.

---

## Outstanding Questions

Planning resolved the brainstorm's deferred questions (see KTD1–KTD8) and the doc-review pass hardened the risky units. What remains is execution-time.

**Resolve during U1 (spike)**

- Which font-delivery mechanism actually resolves glyphs on Vercel sharp `0.34.5` — satori text-layer (preferred) or `FONTCONFIG_PATH` + bundled TTF? Decided by the U1 render spike; embedded SVG `@font-face` is already ruled out.

**Deferred to implementation**

- The residual NULL-`started_by` count and the ambiguous-text-match count in prod at migration time (U7) — bounds the fail-open window and the mis-attribution blast radius; both are handled (fail-open is deliberate + bounded; ambiguous → unlabelled).
- Whether to also fold `is_staff` into the three `agent_*` `workspace_owner_all` RLS policies (defense-in-depth). Not required — routes use the service client — so left as an optional hardening call for U9's reviewer.
- Which UI surface staff use to approve a colleague's/client's content (review button — fixed by U13 — vs a Mission Control action vs the agent path). U13 fixes the review button; confirm no other approve surface is RLS-blocked.
