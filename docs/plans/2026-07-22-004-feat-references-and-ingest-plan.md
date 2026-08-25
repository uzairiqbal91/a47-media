---
title: References and Image-URL Ingest - Plan
type: feat
date: 2026-07-22
topic: references-and-ingest
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# References and Image-URL Ingest - Plan

## Goal Capsule

- **Objective:** Let publishers steer on-brand visual output. Blend an ad-hoc chat attachment with the always-on brand essence (keeping at least one brand image so the brand look is never lost), add image upload to the agent chat, add delete/management for brand references, and give the agent an image-URL vision tool.
- **This plan's scope:** Implements **R7–R18 and R22 (image-URL tool)** of the on-brand-visual-generation epic. The **video-analysis track (R19–R21)** was carved out to a spike-first plan — `docs/plans/2026-07-22-005-feat-video-analysis-ingest-plan.md` — after document review found its core mechanism (Gemini-video-via-OpenRouter) unverified and its worker infra non-existent in this repo.
- **Product authority:** Andre Teow (Linear ENG-37, ENG-38 image-URL slice, ENG-41 consumption slice, ENG-30 blending slice).
- **Parallel-execution seam:** U2/U3 touch the brand-reference-loading / generation-call site in `src/lib/content/client-image-branding.ts` and the render call in `src/lib/content/render-native-graphic.ts` / `infographic-image.ts` — the sibling graphic plan `2026-07-22-003` owns the *layout/overlay/prompt* sections of those same render files. Land 003 first, then rebase this plan.
- **Open blockers:** None. One item to settle in U7: how the image-URL fetch defeats hotlink 403s (e.g. Pinterest).

**Doc-review revisions (from `ce-doc-review`):** the blending model was changed to **reserve ≥1 brand image slot** (the prompt-only-essence choice yielded zero brand signal for clients with an empty `visual_identity`); the own-storage guard is now a **new workspace-scoped guard** (not the user/public-keyed `isAllowedReferenceUrl`); the ad-hoc reference is threaded **through the orchestrator/run** (an in-memory tool param is dropped when the render context is rebuilt from `runId`); the safe-fetch "allowlist" edits were dropped (the real host guard is `isAllowedImageHost`); and cost metering + upload validation were added.

---

## Product Contract

### Summary

Give publishers control of on-brand visuals. When a user attaches an image in the agent chat, it takes priority in the reference-image slots while at least one brand reference image and the brand style prompt are always kept, so the brand look is never fully lost. Add image attachment to the chat, delete/management for brand references, and an agent tool that reads an image at a URL as context (re-hosted into own-storage first).

### Problem Frame

Native generation already injects the client's brand references, so with no attachment the output already reflects the brand kit. But publishers can't say "make it like *this*" in the moment: the agent chat is text-only and the agent's generate path accepts no ad-hoc reference. There is also no way to delete or manage accumulated brand references, and no way for the agent to learn from an external image a user points at. This plan closes those gaps while guaranteeing the brand essence survives — at the image level, not just a sometimes-empty prompt — when an ad-hoc reference takes priority.

### Key Decisions

- **Brand essence is guaranteed at the image level; ad-hoc takes priority but never displaces all brand images.** The `visual_identity` style prompt is applied to every agent-generated visual, and at least one top-ranked brand reference image is always kept in the slots. When an attachment is present, the ad-hoc image(s) take the remaining priority slots; with no attachment, brand-kit images fill all slots. (Revised from the brainstorm's prompt-only-essence model after review found `buildPaletteDirective` returns empty for clients whose `visual_identity` isn't populated, which would have yielded zero brand signal.)
- **A new workspace-scoped own-storage guard — not `isAllowedReferenceUrl`.** That existing guard is keyed to the acting *user* and pinned to the public studio bucket; reusing it neither scopes to the workspace nor rejects a sibling-workspace URL, and storing under `/{userId}/` to satisfy it would re-create the publisher-keyed leak that killed Brand RAG. A new guard matches the acting workspace's private-bucket prefix and runs only after `resolveWorkspaceActor`.
- **The ad-hoc reference is threaded through the orchestrator, not an in-memory param.** `generate_full_pipeline` enqueues via the orchestrator and the render context is rebuilt from the run by `runId`, so an in-memory param is dropped. The ad-hoc reference must be carried on the run (a scoped persisted field) or through the orchestrator call.
- **Image-URL vision reuses the existing OpenRouter VLM; external media is re-hosted first.** The external image is fetched (defeating hotlink 403s), re-hosted into own-storage — which the native path already trusts via `isAllowedImageHost` — then handed to the VLM. `safe-fetch` needs no allowlist edit (it is a private-IP denylist; public hosts already pass).
- **Paid ingest is metered.** The image-URL tool deducts credits or counts against a per-workspace quota before the vendor call, consistent with the existing agent-render metering.

### Requirements

**Reference blending**

- R7. The client's `visual_identity` style prompt is applied to every agent-generated visual as an always-on brand essence.
- R8. When a chat attachment is present, the ad-hoc image(s) take priority reference-image slots, but at least one top-ranked brand reference image is always retained; with no attachment, brand-kit images fill all slots.
- R9. R7–R8 apply across all agent-generated visuals — carousels, single-page graphics, and images.
- R10. The agent's generate path accepts an ad-hoc reference image and carries it to the render (it accepts none today).

**Agent-chat image upload (ENG-37)**

- R11. A user can attach one or more images in the agent chat input, with preview and per-image remove before sending.
- R12. An attached image conditions the current generation, is stored transiently in a workspace-scoped own-storage location that passes the workspace reference guard.
- R13. A user can optionally promote an attached image into the client's brand kit, making it a durable reference.
- R14. Uploads exceeding the 4.5MB API cap are handled via a Server Action, with an enforced max size, per-turn count cap, and content-type validation (magic-byte, raster-only, reject SVG).

**Reference management**

- R15. A user can view the client's brand references, including which are usable.
- R16. A user can delete a brand reference behind a confirmation; deletion affects future generations only — already-generated content keeps its rendered image.
- R17. A user can toggle whether a reference is usable/selected for generation.

**Image-URL ingest (ENG-38 image slice)**

- R18. An agent tool can read an image at a URL as context; the external image is re-hosted into own-storage (defeating hotlink 403s) before the vision model reads it, and the tool is metered.
- R22. The tool registers in the agent tool registry and joins the default enabled-tool set.

### Key Flows

- F1. Generate with no attachment — brand-kit images + always-on style prompt → output looks like the brand kit. **Covers R7, R8, R9.**
- F2. Generate with an attachment — ad-hoc images take priority slots, ≥1 brand image + the style prompt are still applied. **Covers R7, R8, R10, R11.**
- F3. Prune references — delete an accumulated reference behind a confirmation; the next generation excludes it, past posts unchanged. **Covers R15, R16.**

### Acceptance Examples

- AE1. **Covers R7, R8.** Given a client with a brand kit and no chat attachment, when a carousel is generated, then brand-kit reference images and the brand style prompt are both used.
- AE2. **Covers R7, R8, R10.** Given a chat attachment, when a visual is generated, then the ad-hoc image occupies a priority slot, at least one brand reference image is still in the slots, and the style prompt is applied.
- AE3. **Covers R12.** Given a user attaches an image, when it is stored, then it lands under the acting workspace's own-storage prefix and passes the workspace reference guard; a URL under a *sibling* workspace's prefix is rejected.
- AE4. **Covers R16.** Given an approved past post and a brand reference that fed it, when that reference is deleted (after confirmation), then the next generation excludes it and the past post's stored image is unchanged.
- AE5. **Covers R18.** Given an image URL that returns a hotlink 403 to a naive fetch, when the image-URL vision tool runs, then the image is fetched by the tool's re-host path, stored in own-storage (passing `isAllowedImageHost`), and a description is returned.

### Scope Boundaries

- **Video analysis (R19–R21)** — moved to the spike-first plan `docs/plans/2026-07-22-005-feat-video-analysis-ingest-plan.md`.
- **Graphic-quality centerpiece (R1–R6)** — sibling plan 003.
- **ENG-41 beyond consumption** — north-star exemplars, inspiration URL/handle auto-pull, the editable style-guide UI.
- **Studio adherence tuning** — soft-lock accepted; no seed/IP-Adapter exists.

### Dependencies / Assumptions

- **Native generation already consumes brand references.** `loadBrandIdentity(workspaceId, client, {withImageBranding:true})` in `src/lib/brand/brand-identity.ts` (the wrapper) calls `loadClientImageBranding` in `src/lib/content/client-image-branding.ts` (the ranked ≤4 selection) → `referenceImageUrls` + `paletteDirective`. The blending branch belongs in `loadClientImageBranding`; the wrapper is the caller.
- **`buildPaletteDirective` returns empty when `visual_identity` is null/unpopulated** — the reason R8 reserves a brand *image* slot rather than trusting the prompt alone.
- **The agent generate path rebuilds render context from the run by `runId`.** `generate_full_pipeline` enqueues via `prepareRun`/`routeByFormat` (`@/lib/automation/orchestrator`); `buildNativeGraphicContext` re-queries the run + `loadBrandIdentity`. An in-memory ad-hoc param is dropped — U2 must carry the reference on the run or through the orchestrator call (a scoped decision, possibly a schema addition).
- **The own-storage guard must be workspace-scoped.** `isAllowedReferenceUrl` (`src/app/api/ai-images/route.ts`) checks `/object/public/{STORAGE_BUCKET}/{userId}/` — user-keyed, public, single-bucket. The native Seedream path actually trusts `isAllowedImageHost` (`src/lib/ai/ai-image-models.ts`, host-level, includes the Supabase host). A new workspace-keyed guard is required for the agent path.
- **`safe-fetch` is a private-IP denylist, not an allowlist.** Public Pinterest/YouTube URLs already pass it; there is no per-host allowlist to edit there. Re-hosting into Supabase (already in `ALLOWED_IMAGE_HOSTS`) is what makes an image a valid reference.
- **The transient attachment bucket is net-new** — a new workspace-scoped bucket/prefix with RLS and a cleanup job (Supabase Storage has no native object TTL). Provisioned in U1.
- **Apify is already integrated** (`/api/brand-kits/[id]/ingest` → `/api/webhook/apify`); U5 reuses the mirror-images path.

### Open Questions

**Resolve during implementation**

- **Hotlink-403 defeat for the image-URL tool (R18).** A plain datacenter GET (`downloadImageAsBase64`) receives the same 403 the tool exists to handle. Decide the mechanism: a spoofed referer/User-Agent on the re-host fetch, or routing the fetch through Apify. Affects AE5.
- **Ad-hoc reference carriage (R10/U2).** Persist a scoped ad-hoc-reference field on the run, or thread it through the orchestrator call — decide before U2 (determines whether a migration is needed).

### Sources / Research

- `src/lib/brand/brand-identity.ts` (`loadBrandIdentity` wrapper) → `src/lib/content/client-image-branding.ts` (`loadClientImageBranding`, ranked ≤4 selection: excludes `is_usable=false`, prefers uploads, ranks by `text_density`, YouTube last) → `referenceImageUrls` + `paletteDirective`; `buildPaletteDirective` returns `''` on null `visual_identity`.
- `@/lib/automation/orchestrator` (`prepareRun`/`routeByFormat`), `buildNativeGraphicContext` — the run-rebuild path that drops in-memory params.
- `src/app/api/ai-images/route.ts` `isAllowedReferenceUrl` (user/public-keyed — do NOT reuse); `src/lib/ai/ai-image-models.ts` `isAllowedImageHost`/`ALLOWED_IMAGE_HOSTS` (the host guard the native path uses); `src/lib/ai/seedream.ts:59-80` (`{ image: refs }`); caps Seedream 14 / Pro 10 / GPT 10.
- `src/components/workspace/ChatPanel.tsx:613` (text-only input; `disabled={streaming}`), `src/app/api/agent/[workspaceId]/chat/route.ts:43-53`.
- `src/components/workspace/BrandSources.tsx` (source-tile gallery, no per-item controls, has an `uploading` state + sonner toasts to reuse); `src/app/api/w/[workspaceId]/brand-kit/assets/route.ts` (GET/POST only, `resolveWorkspaceActor`-gated; no DELETE).
- `src/lib/net/safe-fetch.ts` (private-IP denylist + IG/FB social router; `downloadImageAsBase64` returns null on non-ok — the 403 path); `src/lib/ingest/mirror-images.ts` (workspace-scoped mirror for promote-to-brand-kit).
- `src/lib/agent/tool-definitions.ts`/`agent-tools.ts`/`tool-policy.ts` (registry; default = all minus `GATED_TOOLS`); agent-render metering via `deduct_credits` (the pattern for U7).

---

## Planning Contract

### Key Technical Decisions

- **KTD1 — Reserve ≥1 brand image slot.** In `loadClientImageBranding`: always emit the style directive; if an ad-hoc reference is present, place it in the first slot(s) and fill the remainder (up to cap) with the top-ranked brand-kit selection, guaranteeing at least one brand image; else fill all slots from the brand-kit selection.
- **KTD2 — Carry the ad-hoc reference on the run.** Thread the resolved own-storage URL through `prepareRun`/`routeByFormat` onto the run (or a scoped run field) so `buildNativeGraphicContext` can read it — an in-memory tool param does not survive the rebuild.
- **KTD3 — New workspace-scoped reference guard.** Add a guard matching the acting workspace's private-bucket/transient-prefix, run after `resolveWorkspaceActor`; reject any URL whose workspace-id segment ≠ the resolved actor's. Re-hosted images pass `isAllowedImageHost` at the Seedream layer.
- **KTD4 — Image-URL tool re-hosts then meters.** Fetch (defeating 403s) → store workspace-scoped → `callOpenRouterVision`; deduct credits/quota before the call. No `safe-fetch` allowlist edit.
- **KTD5 — Transient bucket is provisioned, workspace-scoped, with cleanup.** New bucket/prefix + RLS + a cleanup job.

### High-Level Technical Design

Reference-slot assembly with the reserved brand slot (R7–R10):

```mermaid
flowchart TB
  G[agent generate call] --> O[orchestrator prepareRun / routeByFormat]
  O --> RB[buildNativeGraphicContext rebuilds from runId]
  RB --> V[always-on: visual_identity style directive]
  RB --> Q{ad-hoc reference on the run?}
  Q -->|yes| A[ad-hoc fills priority slots + reserve >=1 top-ranked brand image]
  Q -->|no| B[brand-kit ranked selection fills all slots]
  V --> M[Seedream request]
  A --> M
  B --> M
```

### Sequencing

U1 (guard + transient bucket) is the foundation for U2/U4. U2 (ad-hoc carriage) → U3 (blending) are the spine. U4 (chat upload) provides the ad-hoc source. U5 (promote) depends on U4. U6 (delete/management) and U7 (image-URL vision) are independent. U2/U3 must land after sibling plan 003 (shared render files) per the parallel seam.

### Assumptions

- A migration may be needed if the ad-hoc reference is carried as a persisted run field (KTD2) — decided in the U2 open question.

---

## Implementation Units

### U1. Workspace-scoped reference guard + transient attachment bucket

- **Goal:** A workspace-keyed own-storage guard and a provisioned transient bucket that U2/U4 build on (R12 foundation).
- **Requirements:** R12.
- **Dependencies:** none.
- **Files:** a new guard module under `src/lib/` (workspace-keyed), a Supabase migration for the transient bucket + RLS, a cleanup job (cron), tests alongside.
- **Approach:** Add a guard that validates a URL is under the acting workspace's own-storage prefix (private brand-kit bucket or the new transient bucket) and rejects sibling-workspace URLs; it runs only after `resolveWorkspaceActor`. Provision a workspace-scoped transient bucket with RLS and a cleanup cron (Supabase has no native TTL).
- **Patterns to follow:** `resolveWorkspaceActor` gating; `isAllowedImageHost` for the host-level check the Seedream layer applies.
- **Test scenarios:**
  - `Covers AE3.` A URL under the acting workspace's prefix passes; a URL under a sibling workspace's prefix is rejected; a non-own-storage URL is rejected.
  - The transient bucket RLS denies cross-workspace reads.
  - The cleanup job removes expired transient objects.
- **Verification:** The guard scopes to the workspace and the transient bucket exists with cleanup.

### U2. Ad-hoc reference carriage through the orchestrator

- **Goal:** The agent's generate tool accepts an ad-hoc reference and carries it to the render via the run (R10).
- **Requirements:** R10.
- **Dependencies:** U1.
- **Files:** `src/lib/agent/tool-definitions.ts` (optional reference input), `src/lib/agent/agent-tools.ts` (resolve + validate via U1's guard), `@/lib/automation/orchestrator` (carry on the run), `buildNativeGraphicContext` (read it), possibly a migration (per open question), tests alongside.
- **Approach:** Add the optional reference input; in the executor, validate it with U1's guard; carry the resolved URL through `prepareRun`/`routeByFormat` onto the run so `buildNativeGraphicContext` reads it into the reference assembly (U3). Resolve the persist-vs-thread decision (open question) first.
- **Execution note:** Confirm end-to-end that the ad-hoc URL reaches `buildNativeGraphicContext` before wiring U3 — the in-memory-param trap is the failure mode.
- **Test scenarios:**
  - A tool call with a reference resolves it, validates via the workspace guard, and the URL is present on the run context at render time.
  - A call without a reference behaves as today.
  - A sibling-workspace reference URL is rejected before enqueue.
- **Verification:** An ad-hoc reference set on the tool reaches the Seedream assembly.

### U3. Reference blending with a reserved brand slot

- **Goal:** Always-on style prompt + ad-hoc priority slots + ≥1 retained brand image, across all agent-generated visuals (R7, R8, R9).
- **Requirements:** R7, R8, R9.
- **Dependencies:** U2.
- **Files:** `src/lib/content/client-image-branding.ts` (`loadClientImageBranding`), the reference assembly in `render-native-graphic.ts` / `infographic-image.ts`, tests alongside.
- **Approach:** Emit the style directive unconditionally. If an ad-hoc reference is present, place it first, then fill remaining slots (up to cap) with the ranked brand-kit selection so at least one brand image is always included; else fill all slots from the brand-kit selection. Apply for carousel/graphic/image modalities.
- **Patterns to follow:** the ranked selection at `client-image-branding.ts:34-115`.
- **Test scenarios:**
  - `Covers AE1.` No ad-hoc → brand images + directive.
  - `Covers AE2.` Ad-hoc present → ad-hoc in first slot(s), ≥1 brand image retained, directive applied.
  - A client with empty `visual_identity` + an attachment still gets ≥1 brand image (no zero-brand-signal generation).
  - Ad-hoc count exceeding (cap − 1) is truncated so a brand slot is preserved.
- **Verification:** Reference sets always contain a brand image; ad-hoc takes priority.

### U4. Agent-chat image upload

- **Goal:** Attach images in the chat with preview/remove, stored workspace-scoped, validated (R11, R12, R14).
- **Requirements:** R11, R12, R14.
- **Dependencies:** U1.
- **Files:** `src/components/workspace/ChatPanel.tsx` (attach/paste/drop, thumbnail chips with remove, drag-over, disable-send-while-uploading, attachment-only-send decision), a Server Action for the upload, `src/app/api/agent/[workspaceId]/chat/route.ts` (carry attachment refs), tests alongside.
- **Approach:** Add the attach affordance; upload via a Server Action into U1's transient bucket; enforce max per-file size (reuse `MAX_REFERENCE_IMAGE_SIZE`), a per-turn count cap, and magic-byte content validation (raster-only, reject `image/svg+xml`); render each attachment as a removable thumbnail; disable Send during upload; carry the reference on the chat message for U2.
- **Patterns to follow:** `BrandSources` `uploading` state + sonner toasts; `serverActions.bodySizeLimit`.
- **Test scenarios:**
  - `Covers AE3.` An upload lands under the workspace prefix and passes U1's guard.
  - A >4.5MB image uploads via the Server Action.
  - An SVG / non-raster / oversized / over-count upload is rejected with a clear message.
  - A wrong attachment can be removed before send; Send is disabled while uploading.
- **Verification:** Attaching an image makes it an ad-hoc reference for the next generation.

### U5. Promote a chat attachment to the brand kit

- **Goal:** Save an attached image as a durable brand reference with feedback and dedupe (R13).
- **Requirements:** R13.
- **Dependencies:** U4.
- **Files:** a promote action reusing `src/lib/ingest/mirror-images.ts` → `brand_kit_assets`, a "Save to brand kit" affordance on the attachment chip and/or sent message, tests alongside.
- **Approach:** Copy the transient attachment into the durable `brand-kit-assets` bucket + insert a workspace-scoped `brand_kit_assets` row; show a success toast; dedupe on content hash (surface "already in brand kit" rather than a duplicate row).
- **Test scenarios:**
  - Promoting creates a workspace-scoped durable asset + row and shows confirmation.
  - Promoting the same image twice dedupes rather than duplicating.
  - A promoted asset participates in the no-attachment brand-kit selection (U3).
- **Verification:** A promoted attachment becomes a durable brand reference.

### U6. Delete + basic reference management

- **Goal:** View, delete (confirmed), and toggle-usable brand references (R15, R16, R17).
- **Requirements:** R15, R16, R17.
- **Dependencies:** none.
- **Files:** `src/app/api/w/[workspaceId]/brand-kit/assets/route.ts` (add DELETE + usable-toggle), `src/components/workspace/BrandSources.tsx` (per-tile controls, not-usable visual state, delete confirmation, empty state), tests alongside.
- **Approach:** Add a `resolveWorkspaceActor`-gated DELETE (row + object) and a usable toggle. In `BrandSources`, add a hover-overlay with delete + usable toggle on each tile, a dimmed/"Off" treatment for not-usable, a delete confirmation ("can't be undone; past posts unaffected"), success/failure toasts, and an empty state.
- **Patterns to follow:** the avatar/logo delete; existing sonner toasts + `uploading` state.
- **Test scenarios:**
  - `Covers AE4.` Deleting (after confirm) removes row + object; next generation excludes it; a past `content_outputs` image is unchanged.
  - Toggling `is_usable=false` excludes the reference from the ranked selection without deleting.
  - A non-workspace-actor caller is rejected.
  - Delete/toggle show success/failure feedback.
- **Verification:** References can be pruned/toggled safely; past outputs untouched.

### U7. Image-URL vision agent tool

- **Goal:** Read an image at a URL as context, re-hosting first, metered (R18, R22).
- **Requirements:** R18, R22.
- **Dependencies:** U1.
- **Files:** `src/lib/agent/tool-definitions.ts` + `agent-tools.ts` (new tool), reuse `callOpenRouterVision`, tests alongside.
- **Approach:** New tool takes an image URL; fetch it defeating hotlink 403s (open question: spoofed referer/UA or via Apify), store workspace-scoped (U1), then `callOpenRouterVision`. Deduct credits/quota before the call. Return the description + the own-storage URL (usable as a reference, passing `isAllowedImageHost`). Register in the default set. No `safe-fetch` allowlist edit.
- **Patterns to follow:** `callOpenRouterVision`; agent-render `deduct_credits`.
- **Test scenarios:**
  - `Covers AE5.` A hotlink-403 URL is fetched by the re-host path, stored (passes `isAllowedImageHost`), and described.
  - A private/blocked URL (SSRF denylist) is rejected.
  - The tool deducts credits/quota before the vendor call; an over-quota call is refused.
- **Verification:** The agent describes an image at a URL and can reuse it; spend is metered.

---

## Verification Contract

| Gate | Command | Applies to |
|---|---|---|
| Unit tests | `npx vitest run <file>` per new test file | U1–U7 |
| Full test run | `npm run test:run` | all |
| Build | `npm run build` | all |
| Live smoke | Attach an image → generate (ad-hoc priority, ≥1 brand image + prompt); delete a reference (confirm) → next gen excludes it; run image-URL vision on a hotlink-403 URL | U3, U4, U6, U7 |

---

## Definition of Done

- With no attachment, generation uses brand-kit images + the style prompt; with an attachment, the ad-hoc image takes priority but ≥1 brand image + the prompt are always kept — across carousels, graphics, and images (R7–R10).
- Users can attach images in the chat (preview/remove, Server Action for large files, validated), stored workspace-scoped, and optionally promote them to the brand kit (R11–R14).
- Users can view, delete (confirmed), and toggle-usable brand references; deletion changes only future generations (R15–R17).
- The image-URL vision tool re-hosts (defeating 403s), is metered, and is registered in the default set (R18, R22).
- The ad-hoc reference provably reaches the render context; the guard rejects sibling-workspace URLs; `npm run test:run` and `npm run build` are green.
