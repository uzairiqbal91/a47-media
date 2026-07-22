# U1 Spike — Gemini native video through OpenRouter: **GO**

_2026-07-22 · plan `2026-07-22-005-feat-video-analysis-ingest-plan.md` U1 · probe: `scripts/test-gemini-video-openrouter.mjs`_

## Verdict

**GO.** A Gemini `video_url` call works through OpenRouter with an **enforceable** AI-Studio-vs-Vertex provider pin, on both legs the plan needs. U2–U4 may proceed on this mechanism.

## What was proven (live, paid API, `google/gemini-2.5-flash`)

| Leg | Request | Pin | Result |
|---|---|---|---|
| A | YouTube URL (`watch?v=jNQXAC9IVRw`) | `only: [google-ai-studio]`, `allow_fallbacks: false` | ✅ HTTP 200, served-by **Google AI Studio**, accurate scene description (elephants, "Me at the zoo") |
| B | 15KB base64 MP4 (burned-in text `A47 PROBE 123`) | `only: [google-vertex]`, `allow_fallbacks: false` | ✅ HTTP 200, served-by **Google (Vertex)**, read the overlay text exactly — objective ingestion proof |
| C (negative) | YouTube URL | `only: [google-vertex]` | ❌ HTTP 404 `No allowed providers are available for the selected model` — the pin is **enforced at the gateway** and fails predictably |
| D (docs-check) | 15KB base64 MP4 | `only: [google-ai-studio]` | ✅ HTTP 200, read the overlay text — **contradicts the docs** ("AI Studio only supports YouTube links"); base64 works on AI Studio at small sizes |

Reproduce: `node scripts/test-gemini-video-openrouter.mjs all` (reads `OPENROUTER_API_KEY` from `./.env.local`; generates its own fixture clip via python3+PIL+ffmpeg).

## Findings that change the plan's assumptions

1. **The pin is enforceable and fails safely.** An impossible route (YouTube URL → Vertex) is refused by OpenRouter itself with a clean 404 before any model call — the wrong pin can never silently reroute. This is exactly the constraint documentation U1 was asked to produce.
2. **`google/gemini-2.0-flash-001` is endpoint-DEAD.** Zero providers serve it on OpenRouter today (same dead-pin failure class as the deprecated Grok model that broke search silently). The plan's `google/gemini-2.0-flash` reference must read **`google/gemini-2.5-flash`** (exported as `GEMINI_VIDEO_MODEL`), the live Flash served by both Google providers with video input.
3. **The provider split is asymmetric — base64 is more portable than documented.** YouTube URLs work ONLY on `google-ai-studio`; base64 data URLs work on BOTH providers at 15KB. U2's size probe should re-check whether AI Studio accepts reel-sized (multi-MB) base64 — if it does, the IG leg gains a fallback provider.
4. **Tiny synthetic clips can be silently dropped.** A 2s 320×240 `testsrc2` clip returned a truthful "no video content" answer through the same working pipe; the 3s 640×360 rendered clip was ingested. Don't smoke-test with ffmpeg test patterns — use real-ish content (and always verify with burned-in known text, as this probe does).
5. **OpenRouter's base64 transport cap remains unverified** (as flagged in the plan) — U2 owns sizing the reel payload; this probe only proves 15KB.

## Client extension (this branch)

`src/lib/ai/openrouter.ts`:
- `video_url` added to `VisionContentPart` (public URL or `data:video/...;base64,` — per OpenRouter docs).
- `OpenRouterProviderRouting` (`only`/`order`/`allow_fallbacks`/`require_parameters`) plumbed through `callOpenRouter`, `callOpenRouterWithMessages`, `callOpenRouterVision`, and the new `callOpenRouterVideo` — additive-only, omitted from payloads when unset (backwards compatible).
- `callOpenRouterVideo(systemPrompt, video, userText, options)` mirroring `callOpenRouterVision`; 240s default timeout (server-side ingestion is slow); defaults to `GEMINI_VIDEO_MODEL`.
- Constants: `GEMINI_VIDEO_MODEL`, `OPENROUTER_PROVIDER_GOOGLE_AI_STUDIO`, `OPENROUTER_PROVIDER_GOOGLE_VERTEX` (all re-exported from `@/lib/ai`).
- Tests: `src/lib/ai/__tests__/openrouter-video.test.ts` (8 tests pinning the payload contract incl. the wrapped-200 error path). Full `npm run test:run` green (2224 passed).

## Downstream notes (not built here)

- U3's YouTube leg must host-validate (youtube.com/youtu.be) then pin `only: [google-ai-studio]`; the IG leg pins `only: [google-vertex]` with base64 from the worker.
- A wrong/missing pin on the YouTube leg fails as a handled 404 (see leg C), not a silent reroute — U3 can surface it as a handled error per the plan's test scenarios.
