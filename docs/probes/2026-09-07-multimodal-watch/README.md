# Probe — what the agent can actually watch (2026-09-07)

_Live, paid calls. Scripts: `yt-length-probe.mjs`, `transport-probe.mjs`, `apify-probe.mjs`, `tt-probe2.mjs` (kept in the session scratchpad; each reads `OPENROUTER_API_KEY` / `APIFY_TOKEN` from `.env.local`). Every video clip used for the byte-transport legs had burned-in text and a running clock, so a "correct" answer proves ingestion, not a plausible guess (the U1 lesson: tiny test patterns are silently dropped)._

## 1. How long a YouTube video can `watch_video` read today, and with Gemini 3.8 Flash

Provider pin `google-ai-studio`, `allow_fallbacks: false`, one `video_url` part + a question asking for the LAST sentence spoken with its timestamp.

| Video | Length | 2.5-flash (today's pin) | 3.8-flash |
|---|---|---|---|
| Me at the zoo | 0:19 | 5,642 tok · 6.9 s · $0.002 · correct | 1,712 tok · 5.3 s · $0.003 · correct |
| Rick Astley | 3:34 | 63,137 tok · 17 s · $0.024 · correct | 19,423 tok · 7.0 s · $0.016 · correct |
| Steve Jobs, Stanford 2005 | 15:04 | 266,987 tok · **86 s** · $0.100 · correct ("Stay hungry, stay foolish" 14:28) | 79,597 tok · 14 s · $0.061 · correct |
| MIT 6.006 Lecture 1 | 53:23 | 944,598 tok · **199 s** · $0.355 · correct (53:19) | 291,331 tok · 46 s · $0.220 · correct |
| Stanford CS229 Lecture 1 | ~80 min | **400: input exceeds 1,048,576 tokens** | 411,353 tok · 48 s · $0.310 · correct |
| CS50 2023 Lecture 0 | ~2 h | **400: input exceeds 1,048,576 tokens** | 707,023 tok · 90 s · $0.532 · correct |

Findings:
- `google/gemini-2.5-flash` spends ≈ 295 tokens per second of video. The hard ceiling is ≈ 55 minutes (1M context). The practical ceiling is lower: a 53-minute video took 199 s against `watch_video`'s 200 s timeout — anything over ~45 minutes is a coin flip today.
- `google/gemini-3.8-flash` spends ≈ 88 tokens per second (Gemini 3.x samples 70 tokens/frame at default resolution, vs 258 on 2.5). A two-hour lecture fits with room to spare, in 90 s. Cost per minute of video is about the same as 2.5 (fewer tokens × higher per-token price).
- Both models quoted the correct closing line with the correct timestamp on every video that fit.

## 2. Getting NON-YouTube video bytes to Gemini through OpenRouter

| Leg | Result |
|---|---|
| plain `https://…/clip.mp4` URL (Google sample bucket), any pin, both models | **FAILS** — AI Studio: "Cannot fetch content from the provided URL" (2.5) / 403 PERMISSION_DENIED (3.8); Vertex: "Cannot fetch content… accessible by Vertex AI". A signed Supabase URL will not work as a `video_url`. |
| base64 data URL, 2.5 MB clip (5 s) | OK on every pin and both models; read the burned-in text and the end clock exactly. |
| base64, 22 MB clip (60 s) → 30.7 MB request body | **AI Studio 413**: "exceeds the 20000000 byte limit for Google AI Studio". **Vertex OK** (2.5: 13.8 s, 17k tok, $0.006; 3.8: 22 s, 5.5k tok, $0.005). Unpinned 3.8 routed to AI Studio and failed → the pin is mandatory. |
| base64, 74 MB clip (4 min) → 103 MB body | **Vertex 413**: "exceeds the 100000000 byte limit for Google". AI Studio: raw HTML 413. |

Findings:
- Transport caps through OpenRouter: **AI Studio 20 MB body (≈ 14 MB of video), Vertex 100 MB body (≈ 74 MB of video)**. Nothing larger goes through OpenRouter as bytes. Google's Files API (2 GB) is not reachable through OpenRouter.
- `google/gemini-2.5-flash` is now served by AI Studio only for URL inputs; base64 still routes to Vertex when pinned.
- Therefore a file over ~70 MB must be shrunk first. `ffmpeg-static` (already a dependency, already executed inside Vercel functions by the 70/30 compositor) lists `https` among its input protocols, so it can read a signed URL directly without a disk copy. At 480p / 2 fps / mono 48 kbps audio a 15-minute clip lands near 25 MB.

## 3. Apify acquisition (real runs, real bytes)

**Instagram carousel** — `apify/instagram-scraper`, `directUrls: [profile]`, `resultsType: 'posts'`, 33 s, $0.00 on the current plan:
- Every carousel came back as `type: 'Sidecar'` with `childPosts[]` = one entry per slide, **all slides present and distinct (8/8, 7/7, 5/5, 5/5, 2/2), in order, `childPosts[0].displayUrl === displayUrl` (the cover)**. Each child has `displayUrl`; video children carry `videoUrl`.
- CDN fetch from this machine with a bare `User-Agent`: **200 `image/webp`** for first and last slide. `oe=` expiry decoded to **~4 days** out.
- A `type: 'Video'` post carried `videoUrl` + `videoDuration: 149.46`; fetching it returned **200 `video/mp4`, 21.5 MB in 5 s**.

**TikTok** — `clockworks/tiktok-scraper`:
- `maxTotalChargeUsd` below **$0.50** is rejected by the actor (`max-total-charge-usd-below-minimum`); the cap must be ≥ 0.5 even though a single post costs ~$0.001.
- `postURLs: [url]`, `shouldDownloadVideos: true`, `shouldDownloadSubtitles: true`: **SUCCEEDED in 13.8 s, $0.001, 1 item**. `videoMeta.downloadAddr` and `mediaUrls[0]` point at the run's Key-Value store (`api.apify.com/v2/key-value-stores/{id}/records/video-….mp4`), fetched **200 `video/mp4` 7.4 MB, valid `ftyp`**. Without `shouldDownloadVideos`, `downloadAddr` is absent (a profile-scrape run returned none).
- `videoMeta.subtitleLinks[]` = `{language:'eng-US', source:'ASR', downloadLink, tiktokLink}` → fetch returned **WebVTT captions** ("Hi, it's Katy Perry, …") — a free timestamped transcript before Gemini is even called. Also present: `text` (caption), `authorMeta`, `playCount`, `videoMeta.duration`, `aiVideoDescription`, `aiVideoSummary`.

## 4. OpenRouter model landscape (live `/api/v1/models`)

79 models accept video input, 46 accept audio. Gemini on OpenRouter today: 2.5 flash/pro/flash-lite, 3-flash-preview, 3.1-pro-preview, 3.1-flash-lite, 3.5-flash(-lite), 3.6-flash, 3.7-flash, **3.8-flash** (stable 2026-09-02; $0.75/M in, $3.75/M out), alias `~google/gemini-flash-latest`. Only Gemini on AI Studio accepts a YouTube URL. Repo pins as of this probe: `GEMINI_VIDEO_MODEL = google/gemini-2.5-flash`, `GEMINI_FLASH_MODEL = google/gemini-3.6-flash`.

## What this changes

1. Switch `GEMINI_VIDEO_MODEL` to `google/gemini-3.8-flash`: 3–6× faster, 3.4× fewer tokens, two-hour ceiling instead of ~45 minutes, same money.
2. Non-YouTube video goes in as base64 pinned to **`google-vertex`**, never as a URL; shrink with ffmpeg above ~60 MB.
3. TikTok, Instagram reels and Instagram carousels are all acquirable through Apify accounts we already pay for, in ≤ 35 s, for fractions of a cent, with the bytes fetchable from a datacenter.
