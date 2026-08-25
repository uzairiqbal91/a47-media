---
title: "feat: B-Roll Quality Improvements"
type: feat
status: active
date: 2026-02-27
---

# feat: B-Roll Quality Improvements

## Overview

Four improvements to the B-roll clip acquisition pipeline that address systemic issues found in run `778926dc`: the most relevant video (actual match highlights) never surfaces, caption detection over-rejects sports footage, only 1 YouTube result per query limits candidate diversity, and resolution mismatches break crossfade transitions.

## Problem Statement

Run analysis of `778926dc` (Dubai Basketball vs Lyon-Villeurbanne) revealed:
- **No DIRECT match query**: Orchestrator used CAUSE/EFFECT/SYMBOL modes but never searched for the actual game highlights. The real highlights video (`0mXUD3GzhiY`) would have been #1 for "Dubai Basketball Lyon-Villeurbanne highlights" but was never queried.
- **73% rejection rate**: 8/11 YouTube clips rejected by caption detection — scoreboards, broadcast graphics, and watermarks all flagged as "burned-in captions."
- **No scoring comparison**: Only 1 candidate survived per scene → `scoreClips()` never ran → no quality comparison.
- **Crossfade failure**: Resolution mismatch (704x1248 vs 720x1280) caused FFmpeg xfade to fail → hard cut fallback.

## Proposed Solution

### Architecture: Two Parallel Acquisition Flows

```
Article + All Scene Dialogues
            │
    ┌───────┴────────┐
    ▼                ▼
HIGHLIGHT FLOW   PER-SCENE FLOW (improved)
(new)            (existing + ytsearch3)
    │                │
    │  1. Build      │  1. Orchestrator queries
    │     direct     │     (CAUSE/EFFECT/SYMBOL)
    │     query      │
    │                │  2. ytsearch3 per query
    │  2. /search    │     (3 results × 4 queries)
    │     on proxy   │
    │     → top 3    │  3. /download each
    │     video IDs  │     + smarter caption check
    │                │     + Pexels fallback
    │  3. Fetch      │
    │     captions   │  4. Up to 12 candidates
    │     for best   │     per scene
    │     match      │
    │                │
    │  4. AI picks   │
    │     timestamp  │
    │     per scene  │
    │                │
    │  5. /download  │
    │     sections   │
    │                │
    └───────┬────────┘
            ▼
   ┌─────────────────┐
   │  scoreClips()   │  All candidates scored
   │  (Haiku vision) │  together per scene
   └─────────────────┘
            │
            ▼
     Best clip per scene
```

---

## Technical Approach

### Phase 1: Quick Wins (caption prompt + resolution fix)

Self-contained changes, no architecture impact, immediate value.

#### 1a. Smarter Caption Detection Prompt

**File**: `worker/pipeline/clip-validator.ts`

Update `detectBurnedInCaptions()` (lines 117-133) with a prompt that distinguishes subtitles from broadcast graphics:

```typescript
// clip-validator.ts — updated prompts

// System prompt (line 120):
'You analyze video frames for burned-in SUBTITLE text. '
+ 'ACCEPT scoreboards, small channel logos, broadcast graphics, game overlays, replay tags — these are normal. '
+ 'Only REJECT if there are actual burned-in SUBTITLE lines (typically white or yellow text bars spanning the bottom of the frame, covering >15% of the image). '
+ 'Respond with only "REJECT" or "ACCEPT".'

// User prompt (line 127):
'Does this video frame contain burned-in SUBTITLE text overlaid on the footage? '
+ 'Scoreboards, small watermarks, broadcast graphics, and game overlays are ACCEPTABLE — do NOT reject for these. '
+ 'Only reject for actual subtitle/caption text bars that span the width of the frame. '
+ 'Respond with only "REJECT" or "ACCEPT".'
```

**Response parsing change** (line 153-157): Currently checks `content === 'YES'`. Change to check `content === 'REJECT'`. Keep fail-open behavior (accept on error/ambiguous response).

- [x] Update system prompt in `detectBurnedInCaptions()` — `clip-validator.ts:120`
- [x] Update user prompt — `clip-validator.ts:127`
- [x] Change response parsing from `YES`/`NO` to `REJECT`/`ACCEPT` — `clip-validator.ts:153-157`
- [x] Update log messages to reflect new terminology — `clip-validator.ts:155-160`

#### 1b. Force 720x1280 Resolution Normalization

**File**: `worker/pipeline/clip-acquirer.ts`

Update `cropAndNormalize()` (line 344) to add `setsar=1:1` and use `force_original_aspect_ratio=disable` to guarantee exact pixel dimensions:

```typescript
// clip-acquirer.ts — cropAndNormalize() updated filter
'-vf', 'crop=min(iw\\,ih*9/16):min(ih\\,iw*16/9),scale=720:1280:force_original_aspect_ratio=disable,setsar=1:1,fps=30',
```

- [x] Add `:force_original_aspect_ratio=disable,setsar=1:1` to scale filter — `clip-acquirer.ts:349`
- [ ] Test with horizontal (16:9), vertical (9:16), and square (1:1) source clips
- [ ] Verify FFmpeg xfade works after normalization

### Phase 2: GCP Proxy — Search + Multi-Result Support

New `/search` endpoint returns metadata only (video IDs + titles). Worker downloads specific videos via existing `/download` endpoint. This is the simplest architectural change.

#### 2a. New `/search` Endpoint on GCP Proxy

**File**: `worker/deploy/gcp-proxy/server.mjs`

New endpoint that searches YouTube and returns metadata without downloading:

```javascript
// server.mjs — new /search endpoint

const SearchRequestSchema = z.object({
  query: z.string().min(1).max(200).regex(
    /^[\p{L}\p{N}\s\-.,!?'"]+$/u,
    'Query contains invalid characters',
  ),
  maxResults: z.number().min(1).max(5).default(3),
});

app.post('/search', auth, async (req, res) => {
  const parsed = SearchRequestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request', details: parsed.error.issues });

  const { query, maxResults } = parsed.data;
  const searchUrl = `ytsearch${maxResults}:${query}`;

  // yt-dlp prints id and title for each result, no download
  const args = [
    searchUrl,
    '--print', 'id',
    '--print', 'title',
    '--skip-download',
    '--no-playlist',
    '--no-warnings',
    '--js-runtimes', 'node',
    '--socket-timeout', '15',
  ];

  const cookiesPath = '/opt/yt-proxy/cookies.txt';
  if (existsSync(cookiesPath)) args.push('--cookies', cookiesPath);

  const stdout = await runYtDlp(args, '/dev/null', requestId);
  // Parse: alternating lines of id, title, id, title, ...
  const lines = stdout.trim().split('\n').filter(l => l.trim());
  const results = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    results.push({ videoId: lines[i].trim(), title: lines[i + 1].trim() });
  }

  res.json({ results });
});
```

- [x] Add `SearchRequestSchema` validation — `server.mjs`
- [x] Add `POST /search` endpoint — `server.mjs`
- [x] Parse alternating `id`/`title` lines from yt-dlp stdout
- [x] Return JSON array of `{ videoId, title }` objects
- [x] No concurrent download slot consumed (search-only, `--skip-download`)

#### 2b. New `/captions` Endpoint on GCP Proxy

**File**: `worker/deploy/gcp-proxy/server.mjs`

New endpoint that fetches YouTube auto-captions for a video (for highlight snippeting):

```javascript
// server.mjs — new /captions endpoint

const CaptionsRequestSchema = z.object({
  videoId: z.string().regex(/^[a-zA-Z0-9_-]{11}$/, 'Invalid YouTube video ID'),
  lang: z.string().min(2).max(5).default('en'),
});

app.post('/captions', auth, async (req, res) => {
  const parsed = CaptionsRequestSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request', details: parsed.error.issues });

  const { videoId, lang } = parsed.data;
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const uid = randomUUID().slice(0, 8);
  const outDir = `/tmp/yt-captions-${uid}`;

  const args = [
    url,
    '--write-auto-subs',
    '--sub-lang', lang,
    '--sub-format', 'json3',
    '--skip-download',
    '-o', `${outDir}/%(id)s`,
    '--no-playlist',
    '--no-warnings',
    '--js-runtimes', 'node',
    '--socket-timeout', '15',
  ];

  const cookiesPath = '/opt/yt-proxy/cookies.txt';
  if (existsSync(cookiesPath)) args.push('--cookies', cookiesPath);

  await runYtDlp(args, '/dev/null', requestId);

  // Find the generated subtitle file
  const subFile = /* find ${outDir}/*.json3 */;
  if (!subFile) return res.status(404).json({ error: 'No captions available' });

  const captions = readFileSync(subFile, 'utf-8');
  cleanup(outDir);
  res.json({ videoId, captions: JSON.parse(captions) });
});
```

- [x] Add `CaptionsRequestSchema` validation — `server.mjs`
- [x] Add `POST /captions` endpoint — `server.mjs`
- [x] Use `--write-auto-subs --sub-format json3 --skip-download`
- [x] Parse json3 subtitle format (has word-level timestamps)
- [x] Return parsed captions JSON
- [x] Cleanup temp directory after response
- [x] Handle "no captions available" gracefully (404)

#### 2c. Worker — Multi-Result Clip Acquisition

**File**: `worker/pipeline/clip-acquirer.ts`

Update `downloadViaProxySearch()` and `acquireCandidates()` to use the new `/search` + `/download` two-step flow:

```typescript
// clip-acquirer.ts — new search function

async function searchYouTubeViaProxy(
  query: string,
  maxResults: number = 3,
): Promise<Array<{ videoId: string; title: string }>> {
  const response = await fetch(`${YT_PROXY_URL}/search`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${YT_PROXY_SECRET}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query, maxResults }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) return [];
  const data = await response.json() as { results: Array<{ videoId: string; title: string }> };
  return data.results || [];
}
```

Update `acquireCandidates()` legacy path:
1. For each query tier, call `/search` to get 3 video IDs
2. For each video ID, call `/download` with the ID (existing endpoint)
3. Run caption detection on each
4. Add passing candidates to the pool
5. Stop early if 3+ good candidates collected

- [x] Add `searchYouTubeViaProxy()` function — `clip-acquirer.ts`
- [x] Update `acquireCandidates()` to search first, then download selectively — `clip-acquirer.ts:553`
- [x] Add `downloadByVideoId()` for downloading individual videos via `/download` endpoint — `clip-acquirer.ts`
- [x] Increase `VisionCostTracker` max from 20 to 80 — `clip-validator.ts:18`
- [x] Increase clip scorer `max_tokens` from 300 to 600 for 12-candidate batches — `clip-scorer.ts:133`
- [x] Update `buildBrollLog()` to log search results vs downloaded clips — `scene-processor.ts`
- [x] Add `candidatesDownloaded` to `BrollLog` interface — `run-logger.ts`

### Phase 3: Highlight Video Smart Snippeting

New module that runs ONCE before the scene processing loop. Downloads captions for the best match highlight video, uses AI to pick optimal timestamps per scene, then pre-downloads those sections.

#### 3a. New Module: `highlight-finder.ts`

**File**: `worker/pipeline/highlight-finder.ts` (new)

```typescript
// highlight-finder.ts — finds and analyzes match/event highlights

interface HighlightSnippet {
  videoId: string;
  videoTitle: string;
  startSec: number;
  endSec: number;
  localPath: string;        // downloaded section
  thumbnailPath: string;
  sceneIndex: number;        // which scene this snippet is for
  reasoning: string;         // AI's reason for picking this timestamp
}

interface HighlightFinderResult {
  snippets: HighlightSnippet[];  // one per scene (or fewer if some scenes don't match)
  videoId: string | null;
  videoTitle: string | null;
  captionsAvailable: boolean;
}

export async function findHighlightSnippets(
  newsTitle: string,
  scenes: SceneInstruction[],
  workDir: string,
): Promise<HighlightFinderResult>
```

**Flow**:
1. Build a direct search query from the article title (e.g., `"Dubai Basketball Lyon-Villeurbanne highlights"`)
2. Call `POST /search` on GCP proxy with `maxResults: 3`
3. Pick the best match by title similarity (simple string match against article title)
4. Call `POST /captions` on GCP proxy to fetch auto-captions for that video
5. If no captions available → return empty result (fall back to per-scene search only)
6. Send captions + all scene dialogues to Haiku → AI picks best timestamp per scene
7. Call `POST /download` on GCP proxy for each timestamp section (`startSec`, `durationSec: 5`)
8. Normalize each section via `cropAndNormalize()`
9. Extract thumbnail for each section
10. Return `HighlightSnippet[]` — one per scene

**AI Timestamp Picker Prompt** (Haiku):
```
You are picking the best moments from a highlight video for a news video.

Below are the auto-captions from a highlight video with timestamps.
Below that are the scene dialogues for the video being produced.

For each scene, pick the timestamp range (start_sec, end_sec, 5 second window)
from the highlight video that best matches what the narrator is talking about.

Rules:
- Each scene MUST get a DIFFERENT timestamp (no reuse)
- Pick moments that visually match the narration (e.g., scoring play for "scored 60 points")
- Prefer action moments over static/replay moments
- If no good match exists for a scene, set start_sec to -1 (skip)

Return JSON: { "selections": [{ "sceneIndex": 0, "start_sec": 45, "end_sec": 50, "reasoning": "..." }, ...] }
```

- [x] Create `worker/pipeline/highlight-finder.ts`
- [x] `buildHighlightQuery()` — constructs search query from article title
- [x] `fetchCaptions()` — calls proxy `/captions` endpoint
- [x] `pickTimestamps()` — Haiku AI selects best timestamp per scene
- [x] `downloadSection()` — downloads each 5s section via proxy `/download`
- [x] `normalizeSnippet()` — cropAndNormalize + extractThumbnail each
- [x] Feature flag: `ENABLE_HIGHLIGHT_SNIPPETING` env var (checked in `server.ts`)

#### 3b. Integration Into Pipeline

**File**: `worker/server.ts`

Call `findHighlightSnippets()` ONCE before the scene processing loop. Pass pre-downloaded snippets into each scene's `acquireCandidates()`.

```typescript
// server.ts — before scene loop

let highlightSnippets: HighlightSnippet[] = [];
if (process.env.ENABLE_HIGHLIGHT_SNIPPETING === 'true') {
  const highlightResult = await findHighlightSnippets(
    job.newsTitle,
    scenes,
    workDir,
  );
  highlightSnippets = highlightResult.snippets;
  // Log to run-log
}

// In scene loop:
const sceneHighlightSnippet = highlightSnippets.find(s => s.sceneIndex === sceneIndex);
// Pass as additional candidate to acquireCandidates()
```

**File**: `worker/pipeline/clip-acquirer.ts`

Update `acquireCandidates()` to accept optional pre-fetched highlight snippet:

```typescript
// acquireCandidates() — new parameter
highlightSnippet?: HighlightSnippet,  // pre-downloaded from highlight-finder
```

If provided, convert to `ClipCandidate` and add to candidates array before scoring. Use `videoId:startSec-endSec` as the dedup key (not just `videoId`) so multiple scenes can use different timestamps from the same highlight video.

- [x] Call `findHighlightSnippets()` before scene loop — `server.ts`
- [x] Pass highlight snippet into `acquireCandidates()` — `scene-processor.ts`
- [x] Accept `highlightSnippet` parameter in `acquireSceneClips()` — `clip-acquirer.ts`
- [x] Convert snippet to `ClipCandidate` and add to pool — `clip-acquirer.ts`
- [x] Change dedup key from `videoId` to `videoId:startSec-endSec` for highlight clips — `clip-acquirer.ts`
- [x] Log highlight snippet competition results in run-log — `scene-processor.ts`

### Phase 4: Deploy + Test

- [ ] Deploy Phase 1 fixes (caption prompt + resolution) → test with 1 run
- [ ] Deploy Phase 2 changes (proxy + multi-result) → test with 1 run
- [ ] Deploy Phase 3 (highlight snippeting, behind flag) → enable flag → test with 1 sports article
- [ ] Monitor run-log for: highlight video found rate, caption accept/reject ratio, scoring candidate count
- [ ] Update CLAUDE.md with new proxy endpoints and highlight snippeting documentation

---

## Acceptance Criteria

### Functional Requirements

- [ ] Caption detection accepts sports scoreboards/graphics, only rejects actual subtitle bars
- [ ] All clips normalize to exactly 720x1280 pixels (FFmpeg xfade succeeds)
- [ ] GCP proxy `/search` returns up to 3 video IDs per query without downloading
- [ ] GCP proxy `/captions` returns json3 auto-captions for a video
- [ ] Per-scene search produces up to 12 candidates (3 per query × 4 queries)
- [ ] `scoreClips()` runs on 2+ candidates and picks the best
- [ ] Highlight snippeting finds match highlight video and extracts different timestamps per scene
- [ ] Both flows (highlight + per-scene) compete in the same scoring round
- [ ] Cross-scene dedup allows same video at different timestamps (highlight snippets)

### Non-Functional Requirements

- [ ] Total pipeline time increase < 5 minutes (target: 10-13 min for 45s video)
- [ ] Vision API cost increase < $0.15 per video (~80 Haiku calls max)
- [ ] GCP proxy disk usage < 1GB during peak acquisition
- [ ] Highlight snippeting behind feature flag (`ENABLE_HIGHLIGHT_SNIPPETING`)

---

## Success Metrics

| Metric | Before | Target |
|--------|--------|--------|
| Caption rejection rate | 73% (8/11) | < 25% |
| Candidates reaching scorer per scene | 1 | 3-5 |
| Scoring runs per video | 0 (always skipped) | Every scene |
| Match-specific B-roll (highlight video) | 0% | 60%+ for sports/event articles |
| Crossfade success rate | 0% (resolution mismatch) | 100% |

---

## Dependencies & Risks

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| yt-dlp `ytsearch3` returns fewer than 3 | Medium | Low | Handle gracefully — search returns what's available |
| Auto-captions not available for highlight video | Medium | Medium | Skip highlight flow, fall back to per-scene only |
| Highlight video is wrong match (false positive) | Low | Medium | AI scoring will rank it low vs. relevant per-scene results |
| GCP proxy concurrent limit (3) bottleneck | Medium | Medium | Downloads are sequential per query, parallel across queries |
| VisionCostTracker hit limit | Low | Medium | Increased to 80, only YouTube clips consume budget |
| yt-dlp `--skip-download` with `--print` behavior | Low | High | Test on GCP proxy before deploying |

---

## Files Modified

| File | Change |
|------|--------|
| `worker/pipeline/clip-validator.ts` | Smarter caption prompt, REJECT/ACCEPT response |
| `worker/pipeline/clip-acquirer.ts` | 720x1280 normalization fix, multi-result search, highlight snippet integration |
| `worker/pipeline/clip-scorer.ts` | Increase max_tokens for larger candidate batches |
| `worker/deploy/gcp-proxy/server.mjs` | New `/search` and `/captions` endpoints |
| `worker/pipeline/highlight-finder.ts` | **NEW** — highlight video finder + smart snippeting |
| `worker/server.ts` | Call highlight finder before scene loop |
| `worker/scene-processor.ts` | Pass highlight snippets to acquireCandidates, update logging |

---

## References

### Internal
- Run analysis: `docs/run-analysis-778926dc.md`
- Brainstorm: `docs/brainstorms/2026-02-27-broll-quality-improvements-brainstorm.md`
- Visual orchestrator: `worker/pipeline/visual-orchestrator.ts`
- Clip acquirer: `worker/pipeline/clip-acquirer.ts`
- Clip validator: `worker/pipeline/clip-validator.ts`
- Clip scorer: `worker/pipeline/clip-scorer.ts`
- GCP proxy: `worker/deploy/gcp-proxy/server.mjs`

### Learnings Applied
- FFmpeg `-shortest` unreliable: `docs/solutions/runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md`
- A/V sync timing: `docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md`
- yt-dlp proxy migration: `docs/solutions/integration-issues/yt-dlp-native-search-youtube-proxy-migration.md`
- Clip quality framework: `docs/solutions/integration-issues/b-roll-clip-selection-quality-framework.md`
- Security review findings (P1 Pexels SSRF, P2 double encode): `docs/solutions/code-review/clip-acquirer-multi-agent-review.md`
