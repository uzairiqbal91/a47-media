# A47 Media

*Last Updated: July 27, 2026*

The **agentic newsroom for digital publishers**: six AI agents run a publisher's content operation — source to verified, on-brand, multi-format story at $0.20 each, in the masthead's voice via the "House Lens" system, no editors in the loop.

**Stack**: Next.js 16 + React 19 + TypeScript + Supabase + OpenRouter (Claude Sonnet 4.5)

> **Reference docs**: [Design](DESIGN.md) | [Architecture](docs/ARCHITECTURE.md) | [Workspace Model](docs/WORKSPACE-MODEL.md) | [Agent](docs/AGENT-ARCHITECTURE.md) | [Video Pipeline](docs/VIDEO-PIPELINE.md) | [Carousel](docs/CAROUSEL.md) | [AI Videos](docs/AI-VIDEOS.md) | [Story Studio](docs/STORY-STUDIO.md) | [UGC Reels](docs/UGC-REELS.md) | [Social Posting](docs/SOCIAL-POSTING.md) | [History](docs/HISTORY.md) | [Operator Backlog](docs/plans/2026-07-24-001-feat-operator-platform-backlog-plan.md)

> **Solutions**: [`docs/solutions/`](docs/solutions/) — past problem writeups by category, with YAML frontmatter (`module`, `tags`, `problem_type`); grep before debugging. **Vocabulary**: [`CONCEPTS.md`](CONCEPTS.md). **Posture**: [karpathy-guidelines](https://github.com/forrestchang/andrej-karpathy-skills).

## Quick Start

```bash
npm run dev      # Dev server on :3000 — uses --webpack + 8GB heap (Turbopack OOMs on Figma/Konva deps)
npm run build    # `prebuild` fetches manifest from GitHub first
```

**Key URLs**: `/dashboard` (+`/ai-videos`, `/ai-images`, `/ai-avatars`, `/ai-voice`, `/story-studio`, `/reels`), `/mission-control` (+`/archived`, `/onboard/[workspaceId]`), `/w/[workspaceId]`, `/(marketing)`

> **Brand RAG is GONE** (Jul 2026) — leaked across clients; `/dashboard/brand-rag` is a redirect only. Relocated, do NOT re-delete: `generateEmbeddings` → `src/lib/ai/embeddings.ts` (pgvector stays), SSRF guard → `src/lib/net/safe-fetch.ts`. Full story: [ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Default signup credits**: 30 (`src/lib/credits/constants.ts`).

## Critical Gotchas

### Database (details: [Architecture](docs/ARCHITECTURE.md) · [Workspace Model](docs/WORKSPACE-MODEL.md) · [Agent](docs/AGENT-ARCHITECTURE.md))
- **Table naming**: never plain `*_templates` — domain prefix (`video_`, `figma_`, `podcast_`).
- **publishers**: `.eq('id', user.id)` (`publisher_id` column is always NULL). **brand_kits**: also filter `.eq('publisher_id', user.id)` + handle PGRST116.
- **Resolved visual system (ENG-194)**: Generation code must consume `loadResolvedVisualSystem()` rather than independently guessing brand colours or fonts. It resolves only the current approved guideline plus workspace-scoped `brand_kit_assets` and verified website evidence, keeps per-token provenance/confidence, and rejects draft guidance. The `brand-kit-assets` bucket is private; access files through signed URLs after `resolveWorkspaceActor`, and keep its reproducible definition in `supabase/infrastructure/20260728_ensure_brand_kit_assets_bucket.sql` (not integration migrations, whose replay environment has no `storage` schema).
- **Articles privacy filter**: `.or('source_type.eq.editorial,publisher_id.eq.${user.id}')`. **Lenses**: always `.is('archived_at', null)`.
- **`lens_versions.is_definitive` is the COLUMN and the ONLY source of truth** — the `json_payload.is_definitive` duplicate is DELETED (ENG-173, migration `20260726_drop_lens_versions_payload_is_definitive.sql`, applied+verified on prod 2026-07-25: 111 rows, 63 column-true unchanged, 0 carrying the key). Do NOT reintroduce it: as a generate-time copy nothing kept in sync it diverged **both** ways (13 rows showed a Definitive lens as Draft; **5 showed an unapproved Draft as Definitive** — the dangerous direction, since Definitive is what lets the writer agent publish autonomously). Both writers that move the column are column-only (`promote_master_to_definitive`, and `master-lens-saver`'s sibling-demote UPDATE). Pass the server-derived flag down (`PipelineStepper` → `MasterLensStep`) and qualify it by `versionId` — local `displayed` state leads the props after a re-generate. Post-save definitive-ness lives in `MasterLensStep`'s version-pinned `savedDefinitive` state, never back in the blob. `sample-lens-saver` spreads `priorPayload` wholesale, so it strips the key defensively.
- **Social posting status**: source of truth = `content_output_posts` (not the dropped `content_outputs.{youtube,tiktok,facebook}_*`).
- **Publishing is NOT unbuilt**: content-feed "Mark as Published" is still a deliberate INTERNAL dry run, but the workspace PublishDialog now also fires the real 6-platform poster `/api/social/post` (ENG-89); per-client WordPress publishing is live (`safeFetch` SSRF, atomic `try_claim_post_upload` CAS, per-output-unique slugs). Audit `src/lib/social/*` before scoping publishing work — [map](docs/solutions/conventions/content-feed-publish-dry-run-vs-shipped-social-posting.md).
- **SIX publish surfaces, all gated**: `social/post`, `linkedin/post-{text,image,multi-image}`, `x/post`, `social/wordpress/publish` (workspace-only, client's live site — the one that gets missed). Each calls `blockedByApprovalGate` on server-owned `output.client_workspace_id` (never a request field), placed after the source 422 and before the compliance chokepoint + claim — [convention](docs/solutions/conventions/publish-surfaces-must-all-enforce-the-approval-gate.md).
- **LinkedIn OAuth**: no PKCE with `client_secret` — confidential-client only.
- **Workspace authorization — ONE predicate**: `created_by = actor OR is_staff(actor)` via `resolveWorkspaceActor()` — all workspace surfaces + new RLS policies gate on it; `createWorkspaceScopedClient` is DELETED.
- **Tool executors**: re-verify `resolveWorkspaceActor` per side-effecting call; act as `agent_tasks.triggered_by`, never the creator/service identity.
- **Clients-section `SECURITY DEFINER` RPCs**: `REVOKE … FROM authenticated, PUBLIC` + `GRANT TO service_role` only — else `p_user_id` audit forgery.
- **Onboarding gate**: `onboarding_status='onboarding'` locks the workspace until guideline approval → `onboarded` (fail-open; grandfathered 2026-07-16).
- **`publish_content` tool is OFF by default** (`agent_config.enabledTools`, enforced twice) — do NOT default it on.
- **Source verification (Phase 2, ENG-90)**: publish gate keys off server-managed `content_outputs.content_class` (`creative`/`factual`/`factual_unverified`); a post-migration NULL is refused. **`CONTENT_CLASS_MIGRATION_TS`** (env, ISO-8601) bounds the NULL grandfather — set it to the U5 code-deploy instant; an unparseable value now fails CLOSED (blocks all NULL-class rows) + logs. Publish-time **claim check** (`checkClaims`, U8) runs on the 3 body surfaces (WordPress/content-feed/agent), judges the **shipping** body (WordPress → `wpContent.markdown`, not a fragment) via `judgeGrounded` with `considerSourceLabels: true` (outlets matter, unlike U2's KTD14) + a nonce-wrapped `checkedText` slot; fails closed; kill switch **`CLAIM_CHECK_ENABLED`** (default ON).
- **Claim-check calibration + operator override (ENG-171)**: the judge is **Opus 5** (`DEFAULT_CLAIM_CHECK_MODEL`), chosen on measured evidence — Sonnet 4.5 published two planted misattributions *consistently*, and no instruction variant or vote count recovered them (repeat-and-vote is powerless against a **deterministic** miss). Measured 6% false flags / 100% detection over 218 judgements; the rule of three bounds the true miss rate near **1.5%, not zero** — never say "no article can slip". Judge config is injectable (`claim-check-config.ts`: instruction/`judgeTrials`/`unclear`/model/timeout); production passes **nothing** and gets `SHIPPED_CLAIM_CHECK_CONFIG`. `JUDGE_MAX_TOKENS` is **1500, not 200** — a reasoning model spends 78–188 tokens thinking first, so at 200 it returned `finish_reason: length` with empty content and read as a judge outage in 386 of 411 trials. `CLAIM_CHECK_TIMEOUT_MS` is **60s per call** (U2's Haiku path keeps 15s), so **every surface calling `checkClaims` must declare a larger `maxDuration`** — both HTTP routes now do (300 each; the content-feed one declared none until ENG-171 review). The agent path's `registration.timeoutMs: 300_000` is NOT the same guarantee: per the Durable Agent Runtime section it is enforced only on the isolated-executor HTTP path and the embedded executor does not read it, so treat the agent leg's ceiling as **undeclared**, not as 300s. **`ClaimCheckResult.overridable` is the ONE bit three surfaces gate the operator's "publish anyway?" on**: true ONLY for a COMPLETED adverse verdict, never for a judge failure or any no-op skip (KTD8) — a judge outage presented as overridable is the fail-open this whole design exists to prevent, and it is pinned by mutation-tested assertions in `claim-check.test.ts`. The acknowledgement is `{ acknowledged, output_id, body_hash }`; the server **recomputes** the hash from the body it is about to publish and never trusts the request's. The audit row is a **fail-closed precondition** — the one place an audit failure blocks the primary action, because here the row IS the control. **The agent may never self-acknowledge**: `claimCheckOverrideRefusal` reads RAW args on BOTH dispatchers (zod strips unknown keys, so a check after validation is dead code), and `executePublishContent` has no override branch at all.
- **ONE corpus: the writer reads the string the gate judges (ENG-170)**. `buildSynthesisInput` puts `sv.excerpt` — the very string persisted to `sources[].excerpt` — in the block's `Summary:`; it used to be Tavily `raw_content`, a *different fetch of the same URL*, which is why correctly-sourced pieces were refused for evidence U8 never saw. `Title:`/`Source:`/`URL:` are the ONLY identification-only exceptions; `Key facts:` is deleted, NOT re-derived (that would invent evidence). **No `raw_content` fallback for a thin excerpt and no thinness threshold** — a sentinel guard keyed off the candidate's own keys turns red on any new writer-visible field. The wrap cap is **computed** (`EXCERPT_MAX_CHARS + measured framing`), never a flat number: `sanitizeForPrompt` slices the WHOLE block, so framing is budget the excerpt cannot spend. Parity is a property of the **set** too: `selectCitedSurvivors` (citable-filter + `MAX_CITED_SOURCES` cap) runs ONCE and feeds both the writer and `news.sources` — never re-filter or re-cap on one side (Tavily asks for 8, the verifier caps nothing, so >5 survivors is routine and the writer would otherwise draft from excerpts no row persists).
- **A pasted URL IS the source (ENG-176)**. `research_topic` takes `source_urls`; `read-operator-url.ts` fetches each through the verifier's own `fetchSourcePage` (KTD13 — same guards, same excerpt, same hash, same `EXCERPT_VERSION`), pins it into the cited set in **paste order**, and **retrieval may add but never displace it**. An unreadable URL produces **no content at all** — no searched substitute, no partial piece; the refusal names the cause and offers text/screenshot. Do NOT "helpfully" restore a search fallback: silently swapping the operator's URL for an invented query is the bug (13/13 news pastes), and it is invisible because the run looks successful. Two guards, both fail-closed: the per-turn `TurnUrlState` gate (loop-owned, mirrors `TurnResearchState` — **a model assertion cannot clear it**; only a server-side read/image-read/watch does) and the `url_in_topic` refusal for a URL reconstructed into `topic`. Budget is **derived** in `src/lib/content/source-budget.ts` — never a literal: total = `MAX_CITED_SOURCES × EXCERPT_MAX_CHARS`, per-source allowance = `min(cap, total/n)` over the WHOLE cited set, ceiling = `floor(total/2000)` = 10. `normalizeSources`' cap tracks it (a flat 5 dropped pinned sources on the hop into `content_outputs.sources`). `n ≤ 5` is byte-identical to pre-ENG-176; a sliced excerpt is **trimmed then re-hashed** (a trailing space breaks ENG-170 parity, because `sanitizeForPrompt` trims). `news.source_type = 'user_url'` is registered in `RESEARCH_SOURCE_TYPES` — unregistered means a source-less run publishes as `creative`. **`selectCitedSurvivors` dedupes pinned∪searched on `finalUrl || candidate.url`, pinned winning** — the operator pastes an article and describes its topic, so retrieval returning that same article is ordinary; undeduped it is an ENG-170 R2 SET divergence, not a cosmetic repeat, because `normalizeSources` drops the twin on the copy hop while the writer already drafted from both. **Turn-gate URL matching goes through `canonicalizePastedUrl`** (trailing sentence punctuation, scheme/host case, one trailing slash, fragment — path case/query/port PRESERVED): the message-side and tool-result-side spellings are derived independently, and raw equality let a sentence-ending `.` deadlock a whole turn on a page we had read. **Intent cues are matched word-bounded and with the URLs stripped out of the message** — a bare `includes()` fires `source` inside "resource", and a slug like `/how-to-recreate-…` classified the link *itself* as a reference, which CLEARS the gate and silently discards the paste (the ENG-176 bug through its own guard). An `asked` (source-vs-reference unclear) URL is refused by `research_topic` too, not just by the drafting gate, or the model resolves the ambiguity the operator was promised a question about. One `createByteBudget()` spans the pinned reads AND `verifySources` (which takes `budget`) — a budget per stage spends `MAX_BATCH_BYTES` twice per call. The raster/video short-circuit is the ONLY state that clears the gate with no server-side read, so it matches the parsed **pathname** (a `?share=card.png` query used to answer for the whole page), and `asked` can never be promoted to `read` — only to `reference_routed` (magic-byte/host proof about the resource) or `refused`.
- **The social-host denylist is split by TRUST CLASS, not by host (ENG-176 KTD9)**. `SOCIAL_HOST_SUFFIXES`/`isSocialHost` live in `src/lib/net/social-hosts.ts` (one list, two questions: the search-path rejection AND the social-only corroboration check). An **operator-pasted** URL carries `WebSource.operator_pinned` and skips `isSocialHost` — **and nothing else** (SSRF, ports, byte cap, content-type all still apply). The skip is **adapter-gated, not trust-gated**: only X has a reader (U2), and every other platform's public HTML is a login wall, so exempting on trust alone sent a pasted Instagram/Facebook/TikTok URL down the generic path to be cited as page chrome — worse than the honest `social_host` refusal it replaced. **Widen this by adding an adapter, never by adding a host to a list.** A **search-supplied** candidate never carries it. The marker rides the **candidate, never the call**: `verifySources` takes a flat array and mixed batches are normal, so a call-level flag would exempt searched entries too and silently undo ENG-90's redirect defence. A **followed destination** (U3, one hop, first outbound link only) is **search-class** (KTD27) — provenance and trust diverge exactly here: it is a pinned *citation* but not exempt, else a hostile post launders a social URL into the exempt class through its own link. Collapsing the two classes back into one rule looks like a simplification and re-opens the hole. Social-only cited set → `factual_unverified`, **never `creative`** (`hasNonSocialSource`; a non-parseable URL does not corroborate). **BOTH derivation paths must enforce it**: `derivePipelineContentClass` recomputes from the persisted sources, and the agent media path (`generate_video`/`generate_avatar`) reads the per-turn `research.outcome`, so `executeResearchTopic` records `'unverified'` on a social-only result — an unconditional `'factual'` there published "paste a post, then make a video" as verified fact. One predicate, called not mirrored: the inline copy drifted because `isSocialHost` calls an unparseable URL "not social". X posts read via the public syndication endpoint (`src/lib/ai/x-post.ts`, undocumented — seam per KTD11). The **planned** fallback is our own `X_CLIENT_ID` app-only token, not a vendor — it is NOT implemented: every failure path returns a typed `fetch_failed` today. `x.com/i/article/…` has no status id and is refused, never fetched as a status.
- **`extractSocialViaGemini` answers from MODEL MEMORY** and must stay unreachable from any source path — for a post it is fabrication, not retrieval. `src/lib/net/extract-text.ts` is untouched (the reels path keeps it); a module-graph test in `read-operator-url.test.ts` walks the reader's real import graph to keep it out.
- **Advisory locks**: `withAdvisoryLock` row-lease only — NEVER `pg_advisory_lock` (leaks under PgBouncer).
- **Cursor pagination**: validate ISO timestamp + UUID before interpolation. **`.in()`**: `queryInChunks()` (50/batch).
- **`credits` is in `supabase_realtime`** — every column ships to the browser; no sensitive columns. **RLS bypass**: `createServiceClient()`.

### TypeScript
- `Array.from(new Set())`, not `[...new Set()]`. `design-ref/` is excluded (Figma reference only).
- **`sharp` stays 0.34.5** — 0.35.0's exports map breaks the `next build` type-check repo-wide. Article heroes are real source photos + per-client watermark by design (PR #433).

### AI Integration
- **All AI via OpenRouter**: `callOpenRouter()` from `@/lib/ai` — no direct provider SDKs.
- **Grok search**: `GROK_SEARCH_MODEL` from `@/lib/ai` (`:online` required) — never hardcode the string (a deprecated pin broke search silently).
- **`parseAIResponse()` has fallback regex. OpenRouter wraps upstream 429/502 as 200 + `{"error"}`** — check `data.error` before `choices`.
- **Carousel maxTokens 8192+** (4096 → silent `jsonrepair` data loss). **Text limits**: `enforceTextLimits()`.

### n8n Webhooks
- `/api/webhook/n8n-images` must `await` the n8n response. `imageUrls`/`sourceImageUrls` MUST be JSON arrays; `sourceImageUrls` needs `/public/` — never external URLs.

### AI Videos (safety-critical — [full details](docs/AI-VIDEOS.md))
- **Lightbox pinning**: pin `video_url` per `video.id`; arrow nav MUST reset pinned media on ID change (`<video>` keyed by `video.id`).
- **New providers**: update SSRF allowlist + `media-src` + `connect-src` — a miss fails silently. New model = manual migration or inserts 500; never hardcode model IDs.
- **Credits**: upfront `deduct_credits` → refund on failure; webhook + poll claim via CAS `processing → downloading`.
- **Gemini Omni Flash is SYNCHRONOUS** (in-request, `maxDuration=300`); reupload before `completed` (URL carries our key); charge the 10-credit cap UPFRONT, refund to observed `outputSeconds`.
- **HeyGen Avatar IV pads, never crops** — center-crop uploads to 9:16 BEFORE submit; consent stored locally, never sent; refunds use `refundAvatarCredits`.

### Seedance 2.0 prompt kit ([full details](docs/AI-VIDEOS.md))
- **No `negative_prompt` field** — negatives ride inline as a trailing `Avoid:` line via `withConstraintTail()` (idempotent). Refs are `@Image N`, never `[Image N]`.

### Kling (ENG-205 — 4 models, LIVE in the picker since the un-hide)
- **Queue is PER PROVIDER** (`KLING_MAX_CONCURRENT_JOBS`, 5 trial / 20 Standard): over-limit is **accepted (200, code 0) then failed async** — `"parallel task over resource pack limit"` classifies retryable → re-queue with charge held + `external_task_id` cleared, NEVER refund/refuse. HTTP 200 with non-zero body `code` is a failure.
- **Stored options ≠ client shape**: always `klingSubmitOptionsFromStored()` — a raw spread dropped `aspect_ratio` (silently rendered 16:9 on t2v; 1201 on Omni). [Writeup](docs/solutions/integration-issues/kling-stored-options-shape-drift-silent-aspect-ratio.md).
- **Per-endpoint schemas diverge**: `/text-to-video` takes top-level `prompt`, the rest take `contents[]`; always `multi_shot:false` on 3.0/Omni; **Turbo has NO `settings.audio`/`multi_shot` fields** (always-audio, one price, no first/last frame); Motion Control's audio enum is `original`/`off`, never `native`.
- **Audio is +50% on 3.0/Omni while our charge is resolution-only** → their `generateAudio` defaults FALSE (the only registry entries that do); a `?? true` fallback silently halves Enterprise margin.
- **Motion Control bills BY OUTPUT** (can be shorter than the motion reference — the model extracts usable motion): charge the orientation cap upfront (image 10s / video 30s), `reconcileKlingCompletion` refunds to observed output on every completion leg. Prompt controls wardrobe/scene only, never motion; camera language only in image-orientation.
- **Webhook parses BOTH documented callback schemas** (`succeeded` vs legacy `succeed` — one character apart, zero shared field names); unrecognised body → 400, never a silent ack. Own secret (`KLING_WEBHOOK_SECRET`), never persisted into row `options` (the list endpoint returns options to users).
- **Un-hidden on an INCOMPLETE runbook** — three items never closed: the webhook leg (a preview sends no `callback_url` because `NEXT_PUBLIC_SITE_URL` is production-only, so every smoke completion came via the poll cron), which of the two callback shapes Kling sends (KTD4), and `billing[]` on a moderation-refused task. Do NOT read "shipped" as "the webhook is proven"; the poll cron is the backstop that carried the smoke pass.
- **Output CDN is a numbered pool** (`v15-kling-fdl.klingai.com`, absent from Kling's own docs) — allowlist the `klingai.com` + `kechuangai.com` SUFFIXES, never a pinned host. Results deleted after 30 days → reupload mandatory. Prompt cap 2500 (hard 3072; negatives fold in post-validation); guide `docs/kling-prompt-guide.md`; enhance has a model-aware Kling arm (MC strips motion verbs). Queued rows (pending, no task id) age out at 2h, not 30min.

### AI Images (safety-critical — [full details](docs/ARCHITECTURE.md))
- **Model + size CHECK constraints**: new values need a manual widening migration or inserts 500 — DDL history lives in `migrations-archive/` + `baseline/`.
- **Seedream 5.0 Pro** (`seedream-pro`): studio ONLY; omit `sequential_image_generation`/`stream`; no `negative_prompt` param; ≤10 refs; detection inside `generateSingleImage`.
- **GPT Image 2**: native `size` ignored — use `image_config: { aspect_ratio, image_size }`. Refs ≤4.5MB.

### Internal Templates / Manifest ([full details](docs/ARCHITECTURE.md))
- **Manifest is source of truth** in `S-W-Leong/a47-10x-team-plugins` — NEVER the `a47-10x-team` alias (API 404s); CI prebuild fails loud; `GITHUB_TOKEN` on Vercel.
- **Pipeline flags render dynamically from manifest `pipelineFlags`** — new flag = edit manifest only. `INTERNAL_TEMPLATE_PASSWORD` server-only.
- **AE `.aep` files ONLY in the private `video_overlay_templates` bucket**; `elevenlabs_voice_id` server-only; presenter/voice slugs immutable.

### Story Studio (safety-critical — [full details](docs/STORY-STUDIO.md))
- **All `story_*` DDL is manual-run** — probe prod (`pg_proc`) before trusting applied-claims; a NEW server-managed column = a NEW migration `CREATE OR REPLACE`ing the guard (`BEFORE UPDATE` only).
- **`story_shots.video_url` is a denorm copy** — re-sync from the gen row after CDN→Supabase reupload or clips go black. All `routeShot` branches MUST pass `ratio`.
- **Delete = ARCHIVE**; shot-reference FK stays `ON DELETE CASCADE`; the orphan-scene prune is the ONLY sanctioned `story_scenes` delete.
- **Re-render must null `video_generation_id`** (both paths) or the reconciler restores the prior gen (silent charge). No auto-spend on regen cascades; no likeness gate.

### AI Voice (`/dashboard/ai-voice` — ILMU TTS, Aug 2026)
- **Billed per WORD, not seconds**: `calculateVoiceCreditCost` in `src/lib/ai/ai-voice-models.ts` — 1 credit/150 words (≈1 cr/min), floor 1, rate is PER-MODEL config (`wordsPerCredit`), never a platform constant. Words counted SERVER-side; the 10k-char cap (`maxCharsFor`) is ILMU's API limit, enforced pre-spend.
- **`ai_voice_generations.model` has NO CHECK constraint BY DESIGN** (unlike ai_videos/ai_images, whose CHECKs each produced a forgotten-widening 500) — `ai-voice-models.ts` is the allowlist and the route validates before insert. Don't "harden" it back.
- **Refunds use `refund_voice_credits` RPC** (`p_voice_gen_id`) — `refund_credits` and `refund_avatar_credits` each hardcode a DIFFERENT table in their idempotency guard; reuse silently skips the refund. Refund the stored `credits_charged`, never recompute.
- **New dashboard section = TWO files**: `src/lib/dashboard/nav-items.ts` AND `ALLOWED_ROUTES_FOR_GATED_USERS` in `src/lib/constants/feature-gating.ts` — nav alone renders the link while the client guard bounces gated users (`full_platform_access=false`, the default) to /ai-videos.
- **ILMU (`api.ilmu.ai`, `ILMU_API_KEY`) is PREPAID org-wide RM credit** — an empty pool fails ALL users at once; quota-classified failures raise ONE provider-deduped `ops_alerts` row (`report-provider-quota.ts`). Failed ILMU requests are never billed by the provider → our refund is a clean full reversal. Synchronous generate (no webhook/poll); output MP3 → private `ai-voice` bucket, signed URLs only. Voice previews reuse `voice_samples` (+3 `provider='ilmu'` rows; `voice_id`/`slug` are GLOBALLY unique).

### UGC Reels (safety-critical — [full details](docs/UGC-REELS.md))
- **Ready-gate by STATUS, never `broll_generation_ids !== null`** — the column defaults to `'{}'`, defeating the guard. B-roll/paper clips: `generateAudio: false`. Paper-explainer is isolated; `ugc_reels` DDL is manual-run.

### Durable Agent Runtime (LIVE — [runbook](docs/runbooks/agent-workflow-runtime.md))
- **It is Vercel Workflow DevKit, NOT Trigger.dev** (`workflow` 4.6.0 + `@ai-sdk/workflow`) — this repo has zero `@trigger.dev` imports; that's the sibling `a47-trigger` project. **WorkflowAgent is the ONLY chat runtime**: `agent-loop.ts` was deleted by the 2026-07-23 cutover and both chat and automation now just `dispatchAgentTask` the same task — do NOT reintroduce a request-bound loop or a runtime feature flag.
- **Side-effecting work goes through the durable effect ledger**, not a plain tool call. `indeterminate` is a real state and is NOT `failed`: it means submitted-outcome-unknown, so it may still resolve either way. The reconcile cron **escalates an `indeterminate` effect for a human and never refunds** — only the media handler populates `refundedCredits`. Detection, not self-healing.
- **`idempotencyKey` ≠ exactly-once** — the deduct carries a stable `p_dedupe_id` derived from the operation (not the attempt), so a step retry can't double-charge. That bounds a stranded charge to one; it does not return it.
- **No remaining-budget gate exists.** `registration.timeoutMs` is a per-call ceiling enforced only on the isolated-executor HTTP path — the default embedded topology skips it and the executor reads it not at all. A deduct-first handler's vendor timeout must be provably shorter than a **declared** enclosing ceiling — [convention](docs/solutions/conventions/a-budget-checked-between-awaits-does-not-bound-the-call.md) · [instance](docs/solutions/logic-errors/paid-agent-tool-bounded-only-by-its-own-timeout.md).

### Mission Control Routing Foundation (ENG-186)
- **Two-stage routing, existing generators**: normalized intent first selects `text | carousel | image | audio | video`; non-video routes map to the existing `generate_full_pipeline` modality, while video maps to `generate_video` and then `paper_explainer | avatar | single_scene | multi_scene_storyboard`. Do NOT introduce parallel carousel, infographic, audio, text, or video generators.
- **Safe rationale, never private reasoning**: route decisions use versioned candidates, reason codes, confidence, clarification state, and missing-information fields. Do not store or expose chain-of-thought.
- **Phase B decision ledger (video first)**: `generate_video` still *executes* via production `decideVideoRoute`, but persists a Phase A `RouteDecision` (via `video-decision-adapter` + `agent_route_decisions`) when `toolCallId` is present, and fails closed on Phase A↔production route drift. Media-family routing (`evaluateMediaRoute`) stays offline/eval-only until a dedicated wiring PR. Do not store chain-of-thought — reason codes + signal summaries only.
- **Route names are NOT production names — the Phase B adapter must map them.** The policy's `multi_scene_storyboard` is production `decideVideoRoute`'s **`multi_scene`**; the other three (`paper_explainer`, `avatar`, `single_scene`) match by name. Wiring the adapter on string equality will silently drop every storyboard route.
- **`avatar` requires a real script, not just a presenter.** Eligibility is `presenter && 0 < scriptCharacterCount <= AVATAR_SCRIPT_CHARACTER_LIMIT` — both bounds. `scriptCharacterCount` defaults to `0`, so an upper-bound-only check made a scriptless presenter avatar-eligible while production falls through to multi-scene; the corpora passed 16/16 without catching it. When a presenter is in play but no script is supplied, the multi-scene fallback emits `avatar_script_missing` so the trace explains the skip.
- **Test both levels**: `npm run eval:agent-media-routing` covers the five top-level media families; `npm run eval:agent-video-routing` covers video sub-routing. The checked-in conversation text documents each label; current harnesses evaluate normalized inputs, not raw-chat LLM interpretation.
- **Manual inspection**: `npm run eval:agent-media-routing -- --subject "Create a seven-slide LinkedIn carousel" --slides 7` prints the selected route, existing tool/modality mapping, candidates, reason codes, confidence, and clarification result without provider calls or credit spend.
- **Reference assets do not choose output format**: a supplied image can guide carousel, image, or video production, but a reference alone must ask which output the operator wants.

### Git / Merge Safety
- After pulling upstream, `git diff HEAD~1 HEAD --stat`; never "accept mine" wholesale on conflicts (recovery: `git show HEAD~1:<file>`).

### Uploads / body size
- `serverActions.bodySizeLimit: 100mb` covers Server Actions ONLY — API routes cap at 4.5MB on Vercel; large uploads must use a Server Action.

## AI Models

All LLM/vision/search via OpenRouter. Full roster: [ARCHITECTURE.md](docs/ARCHITECTURE.md).

| Role | Model |
|------|-------|
| Primary | Claude Sonnet 4.5 · classifier: Haiku 4.5 |
| Search | `GROK_SEARCH_MODEL` (Grok `:online`) · enhance-prompt: Perplexity Sonar |
| Vision | Llama 4 Maverick (docs) · Llama 3.2 90B (YouTube) · Gemini 2.0 Flash (enhance) |
| TTS | Qwen3-TTS (DashScope) · ElevenLabs multilingual v2 · ILMU `ilmu-tts-v2` (AI Voice studio, Malaysian BM/Manglish) |
| Video | Seedance 2.0 (BytePlus) · Wan 2.7 / HappyHorse 1.1 (DashScope) · Kling 3.0/Turbo/Omni/Motion (ENG-205) · HeyGen Engine IV (I2V) |
| Image | GPT Image 2 (graphics default) → Nano Banana Pro → Seedream 5.0 fallback ladder · Seedream 5.0 Pro studio only |

## Design System

All visual decisions follow [DESIGN.md](DESIGN.md); voice/strategy in [PRODUCT.md](PRODUCT.md). Short version:

- **One editorial palette**: cream `#F9FAFB`, ink `#1A1A1A`, **rust `#B8451E` the only saturated accent** (coral/navy = logo-export only). Benchmark: `a47media.com`.
- **Flat, not SaaS**: hairline `border-editorial-rule` borders, no shadows, `--radius: 6px`, hover deepens a border.
- **Type**: Fraunces headlines + Inter body. **Principles**: editorial over SaaS; restraint over reach; systematic tokens.

## Deployment

- **Vercel**: team `a47-media`, project `a47-newsroom-platform-andre`; push to `main` auto-deploys. **Node**: 24.x.
- Do NOT use `next/dynamic` with `{ ssr: false }` in Server Components.

## Active Issues

- ~~**ENG-122 (P1)**: Master Lens "Mark Definitive" 500s on resubmit~~ — FIXED 2026-07-25 (PR #442). SQL is **live in prod**; the UX half (optimistic Definitive flip + auto-advance to the guideline step) lands with the merge. Note for future `CREATE OR REPLACE` work: measured on PG17, replacing an **existing** function PRESERVES its ACL — the default-privilege footgun fires on `CREATE` and `DROP`+`CREATE`, not on a replace. Keep writing the revoke footer anyway (idempotent; covers signature changes), but don't assume a footerless replace re-opened `anon`/`authenticated` — probe `proacl`.
- **DashScope webhook gap (P2)**: Wan completion relies on 60s polling — may rate-limit at 500+ jobs; prefer Seedance at scale.
- **API timeout (P2)**: `src/app/api/runs/[id]/storyboard/route.ts` lacks a `maxDuration` export — Vercel may kill long AI calls.
