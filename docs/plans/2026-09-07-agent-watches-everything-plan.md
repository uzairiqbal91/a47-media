# The agent watches everything: TikTok, reels, carousels, uploaded video

*Written 2026-09-07 after research, live probes and a four-reviewer devil's-advocate pass, before the build. Scope decisions were made by Andre on 2026-09-07 (eight questions) and are recorded in §3. Evidence: [`docs/probes/2026-09-07-multimodal-watch/README.md`](../probes/2026-09-07-multimodal-watch/README.md). Supersedes the deferred halves of ENG-73 (ENG-81 worker infra, ENG-83 Instagram leg) and closes ENG-38.*

*Revision 2 (same day): the devil review removed three operation keys, the analysis cache from U0, the structured output, the startup config check, the service export, and the bare-paste default flip; it added a separate video bucket, a per-video dedupe id, the promote-route guard, and two questions for Andre (§3 P1–P3).*

---

## 1. What we are building, in one paragraph

Today the workspace agent can look at an uploaded image, a public image link, the cover image of an Instagram post, and a public YouTube video (up to about 45 minutes, slowly). It cannot watch a TikTok, cannot watch an Instagram reel, sees only the first slide of a carousel, and refuses a video file dropped into the chat. After this work, an operator can paste a TikTok, a reel, a carousel or a YouTube link, or drop a video file of up to fifteen minutes into the chat, and the agent watches it: transcript, what is on screen, how it is cut, what it claims. It can then write from it, copy its format, or answer questions about it. When the operator pasted the link and asked to write from it, the video is cited in the article with a receipt like any pasted news link. Everything runs on the existing durable chat runtime, the existing Apify account, the existing credit ladder, and Gemini through OpenRouter.

## 2. What the research found (the facts the design rests on)

Full write-up in the probe README. The decisive numbers:

| Fact | Consequence |
|---|---|
| Today's model (`gemini-2.5-flash`) spends ~295 tokens per second of video; a 53-minute YouTube video took 199 s against a 200 s timeout and an 80-minute one overflowed the 1M context. | Today's real YouTube limit is ~45 minutes, and it is slow. |
| `gemini-3.8-flash` (stable since 2026-09-02) spends ~88 tokens/s: 15 minutes in 14 s, two hours in 90 s, same cost per minute of video, correct answers on every video. | Switch the video model, keep 2.5 as a named fallback. A 15-minute upload analyses in under a minute, so **no background job is needed for the agreed scope**. |
| A plain `https://…mp4` URL is refused by both Google providers through OpenRouter. Base64 bytes work: AI Studio caps the request body at 20 MB (~14 MB of video), Vertex at 100 MB (~74 MB of video). | Non-YouTube video goes in as base64 pinned to `google-vertex`. Files above ~40 MB are shrunk first with `ffmpeg-static`, which is already run inside Vercel functions by the 70/30 compositor and reads `https` directly. |
| Apify `apify/instagram-scraper` returns every carousel slide in order (`childPosts[]`, 8/8 distinct, first = cover); the CDN serves the images and the reel MP4 to a datacenter fetch; links live ~4 days. | Carousels and reels are one existing actor call away. Our current code reads `childPosts[0]` only, on purpose (ENG-176). |
| Apify `clockworks/tiktok-scraper` with `postURLs` + `shouldDownloadVideos` returns the MP4 in its key-value store (7.4 MB, 14 s, $0.001) **and TikTok's own WebVTT captions**. The actor refuses a per-run cap under $0.50. | TikTok is acquirable. The captions are a free transcript to seed the analysis. |
| Best practice (Anthropic, OpenAI, Google, Vercel Workflow docs): a perception tool calls the video-capable model and returns **text** into the agent's context; never raw media in the loop. Label carousel slides `Slide 1:`… before the model sees them. Treat everything the model reads as untrusted data. | Our `watch_video` shape is already right. Add per-slide labels and keep the untrusted-content clause. |
| `readOperatorUrl` already has one social reader adapter (X posts) and its own comment says "Adding an adapter is what should widen this — not adding a host to a list." The claim gate accepts any `{url, title, excerpt, excerpt_v ≥ 2}`. | A transcript becomes a citable source through the exact path X posts already use. |
| Production `storage.buckets`: `agent-chat-attachments` is **10 MB, images only**. | Video needs its own bucket. (Side finding: the ENG-534 footage route writes `video/mp4` into this bucket and must be failing on prod — filed separately.) |
| In this runtime each operation key of a tool is a separate function call, the stage label collapses to the tool's label anyway, and one idempotency key covers the whole tool call. | One operation key per tool. Progress is the tool label plus the durable turn. Per-video charges need per-video dedupe ids. |

## 3. Settled decisions

Made by Andre on 2026-09-07. Do not re-ask; if one is wrong, change it here with the date and reason.

| # | Decision | Note |
|---|---|---|
| D1 | Inputs in scope: **TikTok links, Instagram reel links, Instagram carousel links (every slide), uploaded video files.** | YouTube and images stay as they are, but get the faster model. |
| D2 | Uploaded video: **up to ~15 minutes / ~500 MB.** | See P3: the first pass caps at 200 MB. |
| D3 | The reading is used **in the current chat** and can be **saved as a research source**. **Not** saved to the brand kit. | Style use is in-chat only; nothing durable is promoted from third-party media. |
| D4 | A video is **citable only when the operator pasted it**. Videos the agent finds on its own stay uncitable. | Extends ENG-176 to video; keeps ENG-482. See P2 for the publish-gate half. |
| D5 | Long videos: **progress in the chat, then the answer in the same chat**, even if the operator walks away. | Met by the tool's status label ("Watching the video…") and the durable turn, which finishes without the browser. Measured worst case inside the charged region: ~90 s. |
| D6 | Credits: **video = 3, carousel = 1**. Same ladder as today. | Apify dollars land in `workspace_cost_ledger` as they do for reels. |
| D7 | Works **everywhere the agent runs**: chat, the daily routine's execution run, automations. | `watch_video` is already headless-allowed; execution runs and automations inherit it. The morning run has no agent; its consumer is ENG-558 and is not built here. |
| D8 | Path: research → this plan → Andre's OK → build. | |

Four more, proposed after the devil review and **confirmed by Andre on 2026-09-07** (referred to below as P1–P4 for continuity):

| # | Decision | Note |
|---|---|---|
| D9 (P1) | **A bare pasted video link keeps today's behaviour** (watch it, do not treat it as a source). It becomes a source when the operator's words say so ("write about this", "cover this", "based on this") or when the agent passes it as a source while drafting. YouTube behaviour is unchanged. | The reviewers found that flipping the default would block drafting on every bare YouTube paste. |
| D10 (P2) | **Publish gate unchanged**: a piece whose only source is a pasted video is cited with a receipt but still marked "unverified: single social source" and needs one non-social source to publish, exactly as a pasted X post is treated today. | ENG-176's rationale ("a social post is one account's assertion") applies to a TikTok. |
| D11 (P3) | **Upload cap this pass: 200 MB** (about 15 minutes at a typical social export bitrate). 500 MB needs resumable uploads (a new client dependency) and is a follow-up if real files hit the cap. | |
| D12 (P4) | **Legal posture** for ENG-83's gate accepted: analysis only, bytes deleted within 24 h, no frames into the brand kit, transcript stored only as a source excerpt (as publisher text is today). Same class of risk as the Apify brand-kit ingestion already in production. | TikTok and Meta terms forbid automated collection; case law (hiQ, Meta v Bright Data) makes public-page scraping a contract risk, not a criminal one. |

## 4. Design

### 4.1 One perception function, two ways in (extend `src/lib/agent/watch-video.ts`)

- `analyzeYouTubeVideo(url, focus)` — today's path, model switched to `GEMINI_VIDEO_MODEL = 'google/gemini-3.8-flash'` (constant, never the `~latest` alias; `GEMINI_VIDEO_FALLBACK_MODEL = 'google/gemini-2.5-flash'` kept and used when 3.8 returns a provider error).
- `analyzeVideoBytes({ bytes, mimeType, seedTranscript? }, focus)` — new sibling, ~30 lines: base64 → `callOpenRouterVideo` pinned `{ only: ['google-vertex'], allow_fallbacks: false }`; refuses above 74 MB before the call. A WebVTT seed (TikTok captions) is passed in the user text as "captions supplied by the platform, verify against the audio".
- `prepareVideo(signedUrl) → Buffer` — only when the source is over 40 MB or over 15 minutes: `ffmpeg-static` behind the same dynamic-import port `clip-reel-port.ts` uses; input over https, output 480p / 2 fps / mono 48 kbps, ≤ ~25 MB; 120 s hard timeout as in `compose-seventy-thirty.ts`.
- Output stays the two text sections (`## TRANSCRIPT` / `## BREAKDOWN`) that `splitAnalysis` and every reader already handle, plus platform metadata that comes from Apify, not the model: `platform, author, caption, durationSec, sourceUrl`. **New because:** nothing today turns video bytes into text; `callOpenRouterVideo`'s base64 leg exists and has never been called.

### 4.2 Acquisition (extend `src/lib/ingest/social-post-media.ts`)

- `fetchTikTokPostVideo(url)` — `runActorBounded('clockworks/tiktok-scraper', { postURLs:[url], resultsPerPage:1, shouldDownloadVideos:true, shouldDownloadSubtitles:true }, { maxChargeUsd: 0.5, timeoutSecs: 90, waitMs: 100_000 })`, then `downloadBoundedVideo(mediaUrls[0])` with allowlist `api.apify.com` and the token header; keeps `text`, `authorMeta.name`, `videoMeta.duration`, `subtitleLinks[0]`. `isSlideshow: true` posts are refused free with "TikTok photo posts are not supported yet". An empty dataset is `unavailable`, not `vendor_error`. Short links (`vm.`, `vt.tiktok.com`) are resolved through `safeFetch` with the final host re-checked. Cost to `workspace_cost_ledger` via `recordApifyCost`.
- **Instagram reel / video post** → existing `fetchInstagramPostClip` (ungated: the clearance gate is for *publishing* footage, not watching it) → `videoUrl` → existing `downloadBoundedVideo` with the existing IG CDN allowlist.
- `resolveSocialPostMedia(url)` returns `slides[]` (every `childPosts[i].displayUrl`, in order; video children recorded as `{ kind:'video', durationSec }` and reported as "slide N is a video, not read") instead of one image. **New because:** the actor and the runner exist; only the TikTok call and the slides array are new.
- Caps: 15 minutes and 200 MB at source, one video per call. Refusals are free and typed: `bad_host | unavailable | too_long | too_large | unsupported_post | vendor_error`.
- Host recognition reuses what exists: `YOUTUBE_HOSTS`, `isInstagramPostUrl`, and a new `TIKTOK_HOSTS` set beside them. No new classifier module.

### 4.3 Tool surface (widen, do not multiply)

| Tool | Change |
|---|---|
| `watch_video` | Accepts `url` (YouTube, TikTok, Instagram reel/video) **or** `path` (a video the operator attached; must be in the new video bucket). **One operation key** (`analyze_video`, unchanged). Order inside the executor: validate (free) → `deduct_credits` 3 (today's convention: meter before the vendor) → acquire → prepare if needed → analyze → on any definite failure, refund inside the one try/catch. `toolVersion` bumped because the input schema changes. Marks the URL `reference_routed` as today. Label: "Watching the video…". Max **3 calls per turn** (a small counter on the turn state, like `MAX_CHAT_ATTACHMENTS_PER_TURN`). |
| `read_image_url` | On an Instagram carousel: reads every slide in one `callOpenRouterVision` call on `GEMINI_VIDEO_MODEL` with `Slide 1:`…`Slide N:` labels (the function already takes `images[]`); result adds `slides: [{ index, text, description }]`, `caption`, `owner`. Slides are re-hosted only as today's single image is (the cover), not all of them (D3). Still 1 credit. |
| `read_attachment` | Unchanged for images. On a video path it returns a free, typed redirect: "this is a video, call `watch_video` with `path`". |
| `research_topic` | Pasted video URLs are read by a new adapter in `readOperatorUrl` (§4.4). |

Registration touch points, all of them or the model sees none: `tool-registry-types.ts`, `tool-registrations.ts` (pure; imports nothing new), `tool-operation-checkpoints.ts`, **both** halves of `tool-output-contracts.ts`, `effects/handlers/inspection.ts`. Node-only code stays behind `await import()`; `workflow-safe-registry.test.ts` and `npm run build` are the gates.

### 4.4 A pasted video as a citable source (D4)

- `readOperatorUrl` gains an injected `videoReader` (an option, like the X adapter is a branch): for `trust === 'operator'` and a host with a video adapter it calls the §4.1 function and builds `FetchedSourcePage { text: caption + transcript (whitespace-collapsed for byte parity), headline: "<author> on <platform> — <first caption line>" }` → `pinnedSurvivorFromPage`. `exemptSocialHost` is true only on that branch. Callers that pass no `videoReader` (clip-reel, automation pipeline) keep today's refusal.
- `source_class: 'video'` joins `SOURCE_CLASSES` with a `sourceClassNote`: "spoken in a video the operator supplied — attribute as the speaker's words, quote only what the transcript says". Only the operator adapter can produce it, so it doubles as the "operator pinned a video" marker without a new persisted field. All four parse sites widen together (`tool-output-contracts.ts` ×2, `message-store.ts`, `effects/handlers/content.ts`).
- Credits: the agent executor passes a `chargeVideoRead(url)` closure that deducts `WATCH_VIDEO_CREDIT_COST` with dedupe id `dedupeUuidFromIdempotencyKey(`${providerIdempotencyKey}:${sha256(url)}`)` — one charge per video per tool call, replay-safe — and refunds only inside the same attempt.
- `classifyPastedUrl`: for hosts with a video adapter (YouTube, TikTok, Instagram reel), the cue logic runs **before** the video short-circuit: source cue → `unresolved` (source path); reference cue → `reference_routed`; both → `asked`; **no cue → `reference_routed` (today's default, P1)**. Vimeo and other video hosts keep the short-circuit.
- Publish gate: **unchanged** (P2 default). `hasNonSocialSource` still sees a video-only set as single-social; the research receipt says "unverified: single social source" as it does for X.
- Receipt: `ResearchResult` renders a video source as "Watched: @handle on TikTok (2:31)"; `formatSourceFootnote` prints platform and handle.
- System prompt (`workspace-context.ts:312, 319`): "A pasted TikTok, reel or YouTube link: watch it with `watch_video` when asked about it; when asked to write from it, pass it in `source_urls` — do not watch it first."
- Cache: **not in this pass.** The one flow that double-charges ("watch this", then "now write from it") is accepted and measured first (repeat-watch rate in `agent_effects`), following the bar `research-cache.ts` set.

### 4.5 Uploaded video (D2, P3)

- New private bucket **`agent-chat-video`**: 200 MB, `video/mp4`, `video/webm`, zero storage policies, hand-created on staging and prod via the Supabase MCP exactly as `agent-chat-attachments` was, with the statement recorded in the runbook. Keeping video out of the image bucket means the brand-kit promote route, the `reference_images` guard (`OWN_REFERENCE_BUCKETS`) and the image rehost path need no change to stay image-only.
- Upload path reuses the shape of `src/app/api/ai-videos/upload-video/route.ts`: a route returns `createSignedUploadUrl` for `agent-chat-video/{workspaceId}/{uuid}.mp4` after auth + actor resolution + size check; the browser uploads with `uploadToSignedUrl`; a second call `finalize` reads the first 64 KB with a Range request, runs `sniffVideo` (moved from the footage route into `chat-attachments.ts` beside `sniffRasterImage`), and deletes anything that fails. Orphans (uploaded, never finalized) are removed by the cleanup cron, which is extended to list both buckets.
- Client: `accept` adds `video/mp4,video/quicktime,video/webm`; videos take the signed path, images keep today's Server Action. The attachment chip shows a film icon and the size.
- Manifest (`attachmentManifestFor`) names videos separately: "Video attached: name. To watch it call `watch_video` with `path`. Videos are never passed as `reference_images`." `attachmentsForTurn` carries them like images.
- Duration is learned in `prepareVideo`; over 15 minutes is refused and refunded.

### 4.6 Everywhere (D7)

- Execution runs and automations already offer `watch_video`; they inherit everything above. `HEADLESS_DIRECTIVE` gains one line: a video the run watches is context, and is a source only if the routine's instruction pasted it.
- The morning run (no agent) is ENG-558's consumer; when that ticket is built it calls `analyzeVideoBytes` directly, the way `scanTrendingForWorkspace` is called today. Nothing is exported ahead of a caller.

### 4.7 Deliberately not built

No brand-kit frame promotion (D3). No cross-turn background job. No Google Files API or direct Gemini SDK. No TikTok story discovery. No chunk-and-merge for very long uploads. No analysis cache (measure first). No transcript-only fast path (a follow-up: TikTok captions and YouTube transcripts are free and could answer spoken-word questions for zero credits).

## 5. Units of work

| Unit | Ticket | Delivers | Depends on | Size |
|---|---|---|---|---|
| **U0 Model + bytes** | new | `GEMINI_VIDEO_MODEL` → 3.8-flash with 2.5 fallback; `analyzeVideoBytes` + Vertex pin + 74 MB refusal; `prepareVideo` ffmpeg port; `splitAnalysis` fixtures recorded from 3.8 output; probe README committed. **Acceptance includes a live smoke on a preview deployment with a 53-minute YouTube video**, which also proves the workflow step's real time ceiling before anything else is built. | — | 1 day |
| **U1 TikTok + reels** | ENG-83 (rescoped) | `fetchTikTokPostVideo`, `TIKTOK_HOSTS`, short-link resolution, slideshow refusal; `watch_video` widened to TikTok + IG with credits, Apify ledger, per-turn cap, `toolVersion` bump; `LIVE_SMOKE=1` smoke. | U0 | 1.5 days |
| **U2 Uploaded video** | new | `agent-chat-video` bucket (staging + prod, runbook), signed upload + finalize routes, `sniffVideo` moved, chip + manifest, `watch_video path`, `read_attachment` redirect, cleanup cron over two buckets. | U0 | 1.5 days |
| **U3 Carousels** | new | `resolveSocialPostMedia` → `slides[]`; `read_image_url` multi-slide read with labels on Gemini; result contract both halves; chat rendering of per-slide text. | — | 1 day |
| **U4 Video as source** | new | `readOperatorUrl` `videoReader` option, `source_class: 'video'` at all four parse sites + `sourceClassNote`, per-video dedupe charge, `classifyPastedUrl` cue-before-short-circuit, receipt + footnote, prompt lines. Publish gate untouched (P2). | U0, U1 | 1.5 days |
| **U5 Close-out** | ENG-73 / ENG-38 | `HEADLESS_DIRECTIVE` line, `critical-invariants` one line on the video adapter, footage-route bucket bug ticket, close ENG-81 as superseded, ENG-38 done. | U1–U4 | 0.5 day |

Order: U0 → (U1, U2, U3 in parallel) → U4 → U5. Five PRs and roughly a week including review.

## 6. Risks and how each is held

| Risk | Hold |
|---|---|
| A paid tool killed mid-flight strands 3 credits (no remaining-budget gate exists in the runtime). | Charged region measured at ≤ 90 s worst case (2 h YouTube) and ~60 s for a 15-min upload; U0's preview smoke proves the step ceiling before U1–U4 start. |
| AI Studio 20 MB / Vertex 100 MB body caps; function memory when base64-encoding. | Vertex pin; shrink above 40 MB so the encoded body stays under ~55 MB; refuse above 200 MB or 15 min before spending. |
| Apify CDN links expire (IG ~4 days, TikTok KV store per run). | Bytes are fetched inside the same tool call; no CDN URL is persisted or checkpointed. |
| Replay of a charged effect. | Deduct with the effect's dedupe id (per video for research); refund only inside the same attempt, never on replay; `toolVersion` bump so old effects are not replayed against the new schema. Deploy with no in-flight `watch_video` effects (drain first). |
| `source_class` widening dropped at one parse site. | One commit touches all four; a parity test asserts `normalizeSources` round-trips `'video'`. |
| Prompt injection via captions or on-screen text. | Untrusted-content clause kept; captions JSON-encoded in the result; analysis is a tool result, never system text. |
| Bucket config by hand on two projects. | Runbook step with the exact statement; a failed upload surfaces a missing bucket immediately. |
| `tool-registrations.ts` static graph reaching ffmpeg or Node built-ins breaks the deploy silently. | ffmpeg only behind `await import()` in the executor; `workflow-safe-registry.test.ts` plus `npm run build` before every PR. |
| Gemini 3.8 Flash behaves differently on the `## TRANSCRIPT/## BREAKDOWN` split. | Sentinel kept; `splitAnalysis` tests run against recorded 3.8 output; 2.5 remains the named fallback. |
| Non-English speech and text (Arabic, Malay). | The prompt asks for the original language plus an English gloss; the receipt shows the original. No RTL rendering work in this pass. |
