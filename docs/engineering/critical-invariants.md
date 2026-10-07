# Critical Engineering Invariants

**Status:** Current cross-cutting safety reference
**Last reviewed:** September 1, 2026

This document records engineering hazards that are difficult to infer from one implementation site. Read the relevant section before changing database access, authorization, publishing, source handling, writing constraints, durable agent effects, media billing, or deployment boundaries.

Code, database schemas, and tests remain authoritative. Do not add a rule here when the behavior is obvious from code; document it beside the implementation instead.

## Database

- Never query `brand_kits` directly. Use `resolvePersonalBrandKit` for reads and `getOrCreatePersonalBrandKitId` for writes in `src/lib/brand/personal-brand-kit.ts`; direct legacy `publisher_id` filtering breaks after workspace migration.
- `news` RLS (ENG-340) enforces `source_type = 'editorial' OR publisher_id = auth.uid()` for authenticated reads. Keep the matching app-code `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')` on user-facing queries as explicit product scope; service-role pipelines bypass RLS by design.
- Validate cursor timestamps and UUIDs before interpolation.
- Every `credits` column is shipped to browsers through Supabase Realtime; never add sensitive columns. (ENG-619 moved live feed bumps off `content_outputs` onto `content_output_feed_signals`; do not re-add `content_outputs` to `supabase_realtime`.)
- The writer reads the current saved editorial guideline, not the last approved version. Approval is a recorded milestone, not a switch; never restore an `is_approved` read filter.
- A master-lens save must carry all fifteen writer-constraint columns, including `writer_constraints_confirmed_at`; otherwise ordinary edits silently reset the client to `HOUSE_DEFAULT_CONSTRAINTS`.
- Brand visuals come from `brand_kits.visual_identity`; do not guess colours or fonts. `loadResolvedVisualSystem()` is unwired and intentionally throws, so do not wire it without repairing its deleted-contract dependency.
- The brand style selection (`visual_identity.style_reference_*`) is made honest by the database on every write (`strip_unusable_style_references`, migrations 20260917_03/_04 + 20260922_01): a switched-off or deleted picture leaves it, and a `reference_set` selection is re-derived from `brand_kit_reference_sets` / `_items` (enabled, existing, not switched off, in position order). Never write a set-backed selection from request fields; name the set (`style_reference_set_id`) and let the trigger fill the rest. A set's items are edited through `src/lib/brand/reference-sets.ts`, and a reorder goes through the one-statement `brand_kit_reference_set_reorder` function.

## Authorization and publishing

- Workspace access uses one predicate: `created_by = actor OR is_staff(actor)`, resolved by `resolveWorkspaceActor()`. Side-effecting tools re-verify the actor and never act as the service identity. An external Mission Control user (non-staff, with allowlist entries) is admitted only to the workspaces they are allowlisted for (`via: 'allowlist'`, `is_workspace_allowlisted`); every other workspace is `not_authorized` for reads and writes alike, and every roster or sidebar list shows them only those workspaces (`listStaffClientWorkspaces`). A confirmed email on a **business** domain also inherits workspaces mapped to any other address on that same domain (ENG-954). Blocking or disabling one mapped address (ENG-956) removes Mission Control from **that person only**; their client mapping stays, and coworkers on that domain still see it. Consumer inboxes (Gmail, Yahoo, Outlook, iCloud, IANA `example.com`, …) stay exact-email-only. There is no read-only viewer arm (ENG-914, overriding ENG-885's full-roster design); do not add one.
- An external user is review-only (ENG-925): they may read and approve/reject (`assertCanReview`, compliance approve/reject), plus **connect and disconnect publishing accounts on their allowlisted client** (ENG-1017). Everything else stays refused. `assertCanReview` admits the workspace owner (read from `client_workspaces.created_by`, never the request), staff, or an external allowlisted for that workspace. Every other side-effecting route, Server Action and Bearer v1 write refuses them with `forbidExternalUser` / `forbidIfExternal` (or `assertCanGenerate` / `forbidIfLimited`, `refuseExternalV1Actor`). Two approvals are not pure reviews and are refused to externals (reject stays allowed): an agent-video storyboard (the `agent-video-drain` cron renders every approved one, `approvalStartsPaidRender`) and any agent approval request (every gated tool publishes or spends; the action type is read from the persisted row). A gate must run before any claim, `beginPublishing`, claim-check or debit. A new mutating route must call one, or be classified in `__tests__/security/external-review-only-inventory.test.ts`. The allowlist only matches a confirmed email (`allowlistEmail`); an unconfirmed address is a regular creator with no allowlist access. A failed capability lookup is `kind: 'unknown'`, never `none`: every mutation gate answers it with a retryable 503 (fail closed).
- Client-section `SECURITY DEFINER` RPCs must revoke access from `authenticated` and `PUBLIC`, then grant only `service_role`.
- Every publish surface must call `blockedByApprovalGate` using server-owned `output.client_workspace_id`, never a request field.
- An article's cover and in-body pictures are made AFTER it is saved, by `articlePicturesWorkflow` (ENG-859), and tracked on `content_outputs.hero_image` (`status: 'generating'`, then `body_images: 'pending'`). The approval hash binds `hero_image` and the body, so every approval and publish surface (review route, agent `review_content`, v1 review and publish eligibility, compliance submit and approve, `publishContentOutputHeadless`, the content-feed publish route) refuses while `articlePicturesPending` is true; a new surface must ask it too. A `failed` cover is finished, not pending. `/api/cron/article-pictures-sweep` fails a job that stopped moving, so pending always ends.
- Read onboarding status only through `isWorkspaceUnlocked()` (fail closed); `markMasterDefinitive` is the sole writer. `publish_content` is off by default. LinkedIn OAuth is confidential-client only. Social status truth lives in `content_output_posts`.

## Source fidelity and writing constraints

- The writer and claim gate must consume the same `sv.excerpt`. Run `selectCitedSurvivors` once and use its result for both writing and `news.sources`.
- A pasted URL is the source. If unreadable, return no content; never replace it with a search fallback.
- Social-host exemptions require a reader adapter. Social-only cited sets are `factual_unverified`, never `creative`.
- A morning reposted video (`clip_reel`, ENG-1032) cites NO sources, so its piece is `creative`: the video is the story and its creator is credited in the caption only. That is safe ONLY because a person approves the FINISHED video before it can post: the item needs `video_approved_at` AND the piece `review_status = 'approved'` AND its `editorial_reels` row `ready` (`videoIsReleasable`), under every routine setting. Approve-from-plan never stamps a video, and silence never posts one. Do not loosen any of the three.
- A pasted video is a source only through the injected `videoReader`, and only at `operator` trust — a followed link never reaches it. A `source_class: 'video'` source never counts as corroboration in `hasNonSocialSource`, whatever its host: `SOCIAL_HOST_SUFFIXES` does not list youtube.com, so without that rule a YouTube-only piece would publish as verified while a TikTok-only one did not.
- An own-copy carousel (ENG-893) is grounded on ONE server-created `news` row per draft per conversation (`source_type = 'operator_copy'`, `src/lib/agent/own-copy-grounding.ts`), only when the operator asked for their own story / opinion / experience in their own words (answers without the agent's questions, draft taken out, newest ask first), chose `reframe_as_opinion`, or revised this conversation's own-copy draft; then the copy must be a real draft found in what they supplied (messages, answers, attached files, read whole). When they did not ask, ENG-890's path runs untouched. The pipeline and the media path build an `operator_copy` run from that row's stored draft only, and class it `own_copy` / `own_copy_unsupported` from the row, never from `runs.metadata`. Support is the named article, the turn's LATEST verified research (`research.latest`, cleared on every research entry), or the draft's earlier support, only when it is about the draft; never for a reframe. It cites what it has (claim-checked like factual) and needs none; draft claims are matched as whole tokens against the support only, all flagged on their slide or listed off-slide (`carousel_copy.own_copy_claims`), never removed or capped. The row stays out of every article pool (`ARTICLE_POOL_SOURCE_FILTER`). `own_copy_unsupported` is never plan-stamped, never approved by the agent on any turn, and held at an unattended routine publish until a person approves it (regulated clients: the compliance gate decides).
- `ClaimCheckResult.overridable` is true only for a completed adverse verdict, never a judge failure or skip. The server recomputes `body_hash`; the agent cannot self-acknowledge. Opus 5 claim checks need calling surfaces longer than the judge's 60-second timeout.
- Constraint enforcement runs only at the writer article seam through the whole-piece annotation loop. Do not revive the Haiku span rewriter.
- Two named slop configs exist (ENG-447). `SHIPPED_SLOP_CONFIG` keeps every pattern detect-only; do not edit that literal — tests pin it. `LIVE_SLOP_CONFIG` edits catalogue tells and leaves the four lens ids detect-only so the annotation loop repairs them. The live switch is `SLOP_FILTER_LIVE_ENABLED === 'true'` AND `SLOP_FILTER_LIVE_WORKSPACES` naming the workspace (fail closed; `*` only as the sole entry). Unset means shipped behaviour everywhere.
- The same live switch widens the loop's licence from four lens ids to twenty. It must not widen the seam, and it must not annotate mechanical tells — swaps run first.
- Constraint enforcement is enabled only when both `CONSTRAINT_ENFORCEMENT_ENABLED === 'true'` and `CONSTRAINT_ENFORCEMENT_WORKSPACES` include the workspace. Both halves fail closed.
- Every decline writes a record. Preserve the explicit `declarationLoadFailed` flag. Unconfirmed workspaces receive `HOUSE_DEFAULT_CONSTRAINTS`, with both forbid flags false.
- The fidelity comparator must not fire on a sentence split produced by the loop's own repair.

## Durable agent and media

- Newsroom chat uses Vercel Workflow DevKit, never Trigger.dev. `WorkflowAgent` is the only chat runtime; do not restore a request-bound loop or runtime flag. Discover tools from the registry: `ask_operator` is the only question path and is headless-forbidden; `read_attachment` vision-reads an operator-attached image as context, never as a source.
- Side effects go through the durable effect ledger. `indeterminate` is not `failed`: escalate it for human review and do not refund automatically.
- An `idempotencyKey` does not guarantee exactly-once execution. `registration.timeoutMs` only covers the isolated executor path.
- Agent routing reuses existing generators; do not add parallel generators or store chain-of-thought.
- New media providers require the SSRF allowlist plus CSP `media-src` and `connect-src`. New model IDs require the corresponding database constraint migration.
- Media billing deducts upfront and refunds on failure. Use the generation-specific refund RPC because each idempotency guard is table-specific.
- Kling can return HTTP 200 with a non-zero failure code. Over-limit submissions requeue with the charge held and must use `klingSubmitOptionsFromStored()`.
- Until retired media code is removed, preserve its safety invariants: manual-run `story_*` DDL, archive semantics, both-path `video_generation_id` cleanup, and generation-specific refunds.
- AI Voice billing uses `billableCharacters` and `calculateVoiceCreditCost`; `countWords` is display-only and must never determine charges.
- Vercel branch previews (`VERCEL_ENV=preview`, branch not `staging` / `main`) must not call live BytePlus / FAL / DashScope / Gemini / voice wallets unless `PREVIEW_ALLOW_LIVE_VENDORS=true`. Default is mocked Studio generation (`src/lib/ops/preview-vendor-safety.ts`). `stg.a47media.com` is the `staging` branch domain: it also runs as `VERCEL_ENV=preview` and must stay on live vendors, so the gate keys on `VERCEL_GIT_COMMIT_REF`. Branch-preview checkout must use a `sk_test_` Stripe key.

## Build and merge safety

- Do not use `next/dynamic` with `{ ssr: false }` in Server Components.
- The workflow runtime admits no Node.js built-ins. `src/lib/agent/tool-registrations.ts` and everything it statically imports must stay pure; Node-only modules are reached by dynamic import from `agent-tools.ts`. Neither `tsc` nor the test suite can see a violation — only `npm run build`.
- `/api/webhook/n8n-images` must await its response; `imageUrls` and `sourceImageUrls` are JSON arrays, and source URLs need `/public/`.
- After merging upstream, inspect `git diff HEAD~1 HEAD --stat`; never resolve the whole merge by accepting one side.
- A red `main` is a stop-the-line condition. Compare failing test names against main; ownership does not make failures safe to ignore.

## AI providers and design

- LLM, vision, and search calls route through registries and clients under `src/lib/ai/` using OpenRouter.
- The approved direct image exceptions are Seedream through BytePlus/Ark and Nano Banana Pro through Google using `GEMINI_API_KEY`. Add no third exception without an explicit decision.
- Every graphic feature (carousel painter and story pictures, graphics, clean plates and media layers, MCP images, agent-video keyframes, and any new graphic type) paints with `DEFAULT_GPT_IMAGE_MODEL` (`src/lib/ai/graphic-ladder-limits.ts`, GPT Image 2.5 Flare since ENG-1138), never a model id of its own. GPT Image 2 is retired: a stored or requested `gpt-image-2` is read as the default, never painted.
- Follow existing components, typography, colour tokens, and layout conventions in code. Benchmark `a47media.com`.
