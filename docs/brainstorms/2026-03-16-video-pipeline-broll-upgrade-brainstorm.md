# Video Pipeline B-Roll Upgrade — Brainstorm

**Date**: 2026-03-16
**Status**: Active
**Scope**: Multi-platform b-roll sourcing, proxy concurrency fix, BytePlus ECS migration, pipeline cleanup

---

## What We're Building

An upgrade to the video generation pipeline that solves the core b-roll problem: **the system finds the right video but picks the wrong moment**. For example, narration says "Liverpool scored a marvelous goal" but the b-roll shows Arsenal scoring — from the same correct highlights reel.

Secondary goals:
- Clean up over-engineered parts of the pipeline (1160-line god file, dead code paths)
- Create a separate test path to validate improvements without touching the wizard flow
- **Add X/Twitter and TikTok as video sources** for event-specific b-roll (actual event footage, not just aesthetic clips)
- Fix proxy concurrency — serialize downloads to 1-at-a-time to eliminate timeout cascade
- Stand up BytePlus ECS as second proxy instance (test before dropping GCP)

---

## Why This Approach

### The Real Problem: Temporal Precision, Not Source Variety

The visual orchestrator already generates good enough queries to find the right event footage (correct match highlights, correct press conference). The failure is in **smart-timestamp.ts** — the system that picks which second to extract from a longer video.

Current smart timestamp cascade:
- **Tier 0 (Gemini via OpenRouter)**: DISABLED — hallucinated timestamps
- **Tier 1 (Caption matching)**: Haiku reads auto-captions to find timestamps. Works when captions mention specifics ("Salah scores"), fails when captions are generic ("GOAL!")
- **Tier 2 (Visual frame probe)**: TODO — never built. This is the gap.
- **Tier 3 (Fixed 5s skip)**: Fallback. Basically random.

### What's Over-Engineered (Cut or Simplify)

| Component | Lines | Problem |
|-----------|-------|---------|
| Multi-orientation acquisition path | ~300 | Disabled in production (`ENABLE_MULTI_ORIENTATION_BROLL=false`), creates two completely divergent code paths in `acquireCandidates()` |
| Storyblocks integration | ~150 | Fully built, never used, only wired into the disabled multi-orientation path |
| Dead Gemini Tier 0 | ~80 | Fully implemented in `smart-timestamp.ts` but disabled with comment "hallucates" [sic]. Confuses readers. |
| Hybrid query merge (0,2,1,3 interleave) | ~40 | Clever but hard to debug when clips are wrong. Interleaves expander entity queries at positions 0,2 and orchestrator narrative queries at 1,3 |
| `clip-acquirer.ts` monolith | 1160 | YouTube download, Pexels download, Storyblocks download, T2I fallback, multi-candidate acquisition, dedup — all in one file. Adding anything is risky. |

### What's Under-Engineered (The Actual Gaps)

| Component | Problem |
|-----------|---------|
| Smart timestamps Tier 2 | The core of the b-roll relevance problem. Still a `// TODO` with no implementation. |
| Pexels scoring | Only takes first result (`parsed.data.videos[0]`). Never scores alternatives. YouTube gets multi-candidate scoring but Pexels doesn't. |
| Source provider abstraction | No pluggable interface. Adding a new source (social media, news wire) requires modifying inner loops of `tryDownloadClip()` and `acquireCandidates()`. |
| GCP proxy frame extraction | No `/probe-frames` endpoint exists on the GCP proxy. Infrastructure for Tier 2 doesn't exist. |

---

## Key Decisions

### 1. Vision Model: Gemini 2.5 Pro Direct API

**Decision**: Use Gemini 2.5 Pro via direct Google API (not OpenRouter).

**Rationale**:
- Native video input support — send a 30-60s video segment directly, no frame extraction needed
- Best temporal reasoning of any vision model (understands "what happens at which second")
- Previous hallucination issue was via OpenRouter routing; direct API should be reliable
- Cost doesn't matter at this stage — quality first, optimize later

**Rejected alternatives**:
- Claude Sonnet 4.5 (already in stack, but requires frame extraction — lossy)
- Haiku (already used for scoring, too weak for nuanced scene matching)
- GPT-4o (good but no native video input)

### 2. Architecture: Path B — Targeted Refactor + Frame Analysis

**Decision**: Refactor clip-acquirer.ts into pluggable source providers, remove dead code, THEN add Gemini frame analysis on the clean foundation.

**Rationale**:
- Path A (surgical fix only) adds more complexity to a 1160-line monolith — solves today's problem, makes tomorrow's harder
- Path C (full b-roll intelligence layer + social media sources) is premature — validate that frame analysis alone solves the problem before investing in social media scraping
- Path B is the sweet spot: ~8-10 files, mostly mechanical refactor, clean foundation for future sources

**Refactor plan**:
1. Extract `YouTubeProvider` (~200 lines) — search, download, captions
2. Extract `PexelsProvider` (~150 lines) — search, download, scoring
3. Extract `T2IFallbackProvider` (~100 lines) — DashScope image gen + Ken Burns
4. Keep `clip-acquirer.ts` as orchestrator (~300 lines) — candidate pool, scoring, dedup, selection
5. Remove dead code: multi-orientation path, Storyblocks, dead Gemini Tier 0 (~400 lines deleted)
6. Define `ClipSourceProvider` interface for pluggable sources

### 3. Test Path: Standalone Endpoint + Feature Flags

**Decision**: Combined approach — new `POST /test-jobs` endpoint on VPS for fast iteration, plus feature flags for production rollout.

**Rationale**:
- Test endpoint eliminates the 6-step wizard flow for testing b-roll changes
- Feature flags (`EXPERIMENTAL_BROLL`, `ENABLE_GEMINI_FRAME_ANALYSIS`) allow A/B comparison on real articles
- Test results go to `test-runs/{testId}/` — separate from production `runs/{runId}/`
- When confident, flip flags for production — no code changes needed
- Rejected Path 3 (parallel worker instance) — competes for same VPS CPU/GPU, code divergence risk

### 4. Copyright Position: Fair Use / News Reporting

**Decision**: Short clips (5-15s) with editorial commentary context falls under fair use / news reporting exemptions.

**Rationale**: A47 is a news platform. Short excerpts of event footage with analysis/commentary layered on top is standard news reporting practice.

### 5. Social Media Sources: X/Twitter + TikTok (Active)

**Decision**: Add X/Twitter and TikTok as video sources using yt-dlp. Skip Instagram (too unreliable).

**Goal**: Get **event-specific clips** — actual footage OF the news event (Oscar speech, the goal, press conference) posted by attendees, fans, or news outlets on social platforms.

**Search strategy**: Use each platform's native search to find relevant posts, then pass video URLs to yt-dlp for download. NOT yt-dlp's built-in search (only works for YouTube).

**Platform priority chain**: YouTube → X/Twitter → TikTok → Pexels → T2I

**Why X first after YouTube**: Breaking news clips appear on X fastest. News outlets, journalists, and eyewitnesses post event footage on X within minutes.

**Why skip Instagram**: yt-dlp requires cookies/auth for most Instagram content, rate-limited heavily, breaks frequently. Not worth the maintenance overhead.

**Reliability notes (yt-dlp 2026)**:
| Platform | Reliability | Auth needed |
|----------|------------|-------------|
| YouTube | High (degrading) | Cookies increasingly needed |
| X/Twitter | Medium | Public tweets work without auth |
| TikTok | Medium | Public videos work without auth |
| Instagram | Low — SKIP | Cookies required, heavy blocking |

### 6. Proxy Concurrency: Serialize to 1

**Decision**: Add worker-side `proxyQueue` (p-queue, concurrency=1) wrapping ALL proxy calls.

**Rationale**:
- Current setup: `SCENE_CONCURRENCY=2` × 4+ queries/scene = 8-10 requests hitting proxy's `MAX_CONCURRENT=3`
- Causes cascading 25s timeouts — scenes 2+3 get zero YouTube clips
- Serializing to 1 eliminates contention entirely
- Slower (sequential downloads) but 100% reliable
- The proxy's own `MAX_CONCURRENT=3` becomes irrelevant — worker never sends >1 at a time

### 7. Infrastructure: Dual Proxy (GCP + BytePlus ECS)

**Decision**: Stand up BytePlus ECS as second yt-dlp proxy. Keep GCP as primary. Test BytePlus before any migration.

**Rationale**:
- User has BytePlus credits to use
- BytePlus ECS is direct GCP VM equivalent — same Express+yt-dlp proxy code
- Two proxies = double download capacity when serialization is too slow
- Can round-robin or use BytePlus as overflow
- If BytePlus works well, migrate fully later and drop GCP ($25-30/mo savings)

---

## Test & Monitoring Strategy

### Submitting Test Jobs

```bash
# SSH into VPS
sshpass -p 'kenooiA47@vpshostinger' ssh comfyui-vps

# Submit test job (no wizard, no storyboard, no angles, no lens)
curl -X POST http://localhost:3100/test-jobs \
  -H "Authorization: Bearer $VIDEO_WORKER_SECRET" \
  -H "Content-Type: application/json" \
  -d '{
    "articleTitle": "Liverpool beats Arsenal 3-1 in Premier League thriller",
    "articleText": "Mohamed Salah scored twice as Liverpool...",
    "mode": "presenter",
    "experimentalFlags": {
      "EXPERIMENTAL_BROLL": true,
      "ENABLE_GEMINI_FRAME_ANALYSIS": true
    }
  }'
```

The test endpoint auto-generates a minimal 3-beat `videoStructure` from the article text (via Claude), then runs the normal pipeline with experimental flags ON.

### Watching Logs

| What | How | When |
|------|-----|------|
| **Live pipeline output** | `pm2 logs a47-video-worker --lines 0` | During job execution |
| **Worker health** | `curl http://localhost:3100/health \| jq` | Anytime |
| **Full run audit** | Download `test-runs/{testId}/run-log.json` from Supabase | After completion |
| **Cost tracking** | Google Sheets "Runs" + "Scenes" tabs | After completion |
| **B-roll decisions** | `run-log.json` → `scenes[].broll.clips[]` (source, score, videoId, query) | After completion |
| **Gemini frame analysis** | New field in run-log: `scenes[].broll.clips[].frameAnalysis` (selected timestamp, confidence, reasoning) | After completion |

### Comparing Old vs New

Run the same article through both paths:
1. **Production path**: Normal wizard flow → `runs/{runId}/final.mp4`
2. **Test path**: `POST /test-jobs` with experimental flags → `test-runs/{testId}/final.mp4`

Compare:
- Visual relevance of b-roll clips (subjective quality check)
- `run-log.json` → `broll.clips[].relevanceScore` (AI scoring improvement)
- `run-log.json` → `broll.clips[].source` (which sources produced better clips)
- Total pipeline time (Gemini adds latency — is it worth it?)

---

## Implementation Sequence

### Phase 1: Clean Foundation (Refactor)
1. Extract `YouTubeProvider`, `PexelsProvider`, `T2IFallbackProvider` from `clip-acquirer.ts`
2. Define `ClipSourceProvider` interface
3. Remove dead code (multi-orientation path, Storyblocks, dead Gemini Tier 0)
4. Verify existing pipeline behavior unchanged (run a real job, compare run-log)

### Phase 2: Test Infrastructure
5. Add `POST /test-jobs` endpoint to `worker/server.ts`
6. Build mini storyboard generator (article text → 3-beat videoStructure via Claude)
7. Add `experimentalFlags` pass-through to scene processor
8. Test results upload to `test-runs/` storage path

### Phase 3: Gemini Frame Analysis
9. Add Gemini 2.5 Pro direct API client (`worker/pipeline/gemini-client.ts`)
10. Build Tier 2 in `smart-timestamp.ts`: download 30-60s segment → send video to Gemini → "at what second does [narration context] happen?" → trim to precise moment
11. Add `frameAnalysis` field to `BrollLog` in run-logger
12. Wire behind `ENABLE_GEMINI_FRAME_ANALYSIS` feature flag

### Phase 4: Validate & Ship
13. Run 5-10 test jobs on real news articles (sports, politics, events)
14. Compare b-roll relevance: old timestamps vs Gemini frame analysis
15. Measure: latency impact, cost per video, accuracy improvement
16. If validated, flip `EXPERIMENTAL_BROLL=true` in production env

### Phase 5: Multi-Platform Sources (X + TikTok)
17. Build `XTwitterProvider` — search X for event videos, pass URLs to yt-dlp proxy for download
18. Build `TikTokProvider` — search TikTok for event videos, pass URLs to yt-dlp proxy
19. Wire into acquisition priority chain: YouTube → X → TikTok → Pexels → T2I
20. Add `source: 'x' | 'tiktok'` to clip logging for cost/quality tracking

### Phase 6: BytePlus ECS Proxy
21. Provision BytePlus ECS VM, deploy same Express+yt-dlp proxy code
22. Add `YT_PROXY_URL_2` env var on VPS worker
23. Worker-side proxy selection: primary (GCP) → fallback (BytePlus) or round-robin
24. Test reliability, then decide whether to drop GCP

### Phase 0 (Immediate): Concurrency Fix
0. Add `proxyQueue` (p-queue, concurrency=1) in `worker/concurrency.ts`
1. Wrap all `downloadViaProxySearch()` and `searchYouTubeViaProxy()` calls through `proxyQueue`
2. Deploy to VPS, verify zero proxy timeouts

---

## Open Questions

1. **Cookie management**: yt-dlp increasingly needs cookies for YouTube. How to automate cookie refresh on two proxies (GCP + BytePlus)? Firefox cookie extraction is the only reliable path — needs a Firefox profile on the proxy VMs.

## Resolved Questions

1. **Gemini API key**: Does NOT need to be in the same GCP account as the YouTube proxy. Gemini API is accessed via a simple API key from Google AI Studio — completely independent. Just needs `GEMINI_API_KEY` env var on VPS.

2. **Storyblocks cleanup**: Keep as-is for now. Do not delete. May convert to the new provider interface later.

3. **Test endpoint auth**: Uses same `VIDEO_WORKER_SECRET` as `/jobs`. Already implemented and working.

4. **Run-log storage for tests**: Same Supabase bucket, `test-runs/` path prefix. Already implemented.

5. **Instagram**: SKIP. Too unreliable with yt-dlp — requires cookies, heavy rate limiting, frequent breakage.

6. **Concurrency approach**: Serialize to 1 concurrent proxy request (most reliable). Slower but eliminates all timeout issues.

7. **Infrastructure**: Dual proxy — keep GCP, add BytePlus ECS. Test before migrating.

8. **X/Twitter search**: Use twitterapi.io (unofficial API wrapper). $0.15/1K tweets, pay-as-you-go, no Twitter dev account needed. Advanced search endpoint with `has:video` filter. ~$0.04 per video generation. Env var: `TWITTER_API_IO_KEY`.

9. **TikTok search**: Use Google `site:tiktok.com` search. Free, no API key needed. Parse Google results for TikTok video URLs, pass to yt-dlp for download.

10. **BytePlus ECS region**: US East. Low latency to Hostinger VPS, all platforms accessible.

11. **Source coverage**: YouTube + X + TikTok + Pexels + T2I = 5 tiers. No additional sources needed.

---

## Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Gemini frame analysis adds 10-20s latency per clip | Slower pipeline | Run Gemini in parallel with download; cache results |
| Gemini hallucinates timestamps (like before) | Wrong clips persist | Direct API (not OpenRouter) + validation: probe video duration, reject out-of-range timestamps |
| Refactor introduces regressions | Broken production | Run identical job before/after refactor, diff run-logs |
| YouTube bot detection increases | Fewer clip candidates | Pluggable providers make adding new sources easy; Pexels/T2I fallback exists |
| Test endpoint abused | VPS overloaded | Same auth as production + separate queue or rate limit |
| X/TikTok yt-dlp extractors break | Social sources unavailable | Graceful fallback — YouTube → Pexels → T2I still works. Pin yt-dlp version. |
| twitterapi.io blocks/quality issues | X search unavailable | Graceful fallback to YouTube+Pexels. Cost is negligible (~$0.04/video), easy to swap providers. |
| BytePlus ECS region blocks YouTube | Proxy unusable | Test connectivity before deploying. Use US/EU region, not Asia. |
| Cookie expiry (2 proxies) | Downloads fail silently | Monitor for auth errors, alert when cookies need refresh. Document refresh process. |
