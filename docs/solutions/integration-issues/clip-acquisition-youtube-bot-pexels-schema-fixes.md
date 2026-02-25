---
title: "Clip Acquisition: YouTube Bot Detection Bypass + Pexels Schema Fix + Security Hardening"
date: 2026-02-24
category: integration-issues
tags:
  - youtube
  - pexels
  - yt-dlp
  - cookies
  - zod-schema
  - bot-detection
  - fast-fail
  - path-traversal
  - video-worker
  - b-roll
  - clip-acquisition
severity: medium
component: worker/pipeline/clip-acquirer.ts
symptoms:
  - YouTube clips fail with "Sign in to confirm you're not a bot" on VPS
  - Pexels API returns quality:null which fails Zod z.string() validation
  - All B-roll clips fall through to T2I + Ken Burns fallback (AI stills instead of real video)
  - Each failed YouTube attempt wastes 2-5s before timing out, multiplied across 6-10 clips per video
  - RunId used in file paths without UUID validation (path traversal risk)
  - Bot detection regex too broad, triggering false positives
root_causes:
  - VPS is headless with no browser session — YouTube detects yt-dlp as a bot without cookies
  - Pexels API returns null for quality field on many video files, but Zod schema required z.string()
  - No fast-fail mechanism — each clip independently retried YouTube even after first bot detection
  - --quiet and --no-warnings flags suppressed stderr, hiding bot detection errors from logs
  - No UUID validation on job.runId before using it in resolve() for temp directory paths
  - Original bot detection regex /sign in|confirm you|bot/i matched common phrases in unrelated stderr
resolution_type: fix
---

# Clip Acquisition: YouTube Bot Detection + Pexels Schema + Security Hardening

## Problem

First test run of the B-roll clip acquisition feature (YouTube/Pexels → real video clips replacing AI-generated stills) revealed three issues:

1. **YouTube bot detection** — yt-dlp blocked on VPS with "Sign in to confirm you're not a bot". The VPS is headless (no browser), so YouTube treats all requests as automated.
2. **Pexels Zod schema** — `quality` field returned as `null` from Pexels API, rejected by strict `z.string()` schema. Every Pexels result failed validation.
3. **Slow cascade** — Each clip independently attempted YouTube, waited 2-5s for bot rejection, then fell through to Pexels (also failing), then to T2I. With 6-10 clips per video, this added 20-50s of wasted time.

All three issues caused every clip to fall through to the T2I + Ken Burns fallback, producing AI stills instead of real B-roll footage.

A subsequent code review identified additional issues: path traversal risk in `runId`, overly broad bot detection regex, and uncached filesystem checks.

## Solution

### 1. YouTube Cookie Authentication

**Problem**: VPS is headless — no browser session, so `--cookies-from-browser` doesn't work. YouTube detects yt-dlp as a bot.

**Fix**: Extract cookies from Chrome on a machine with an active YouTube login, upload to VPS, pass via `--cookies` flag.

**Cookie extraction** (one-time, from local machine):
```bash
# Extract cookies from specific Chrome profile (ken@a47.ae = Profile 11)
yt-dlp --cookies-from-browser "chrome::/Users/kenooimh/Library/Application Support/Google/Chrome/Profile 11" \
  --flat-playlist --playlist-items 0 \
  -o /dev/null "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
# Produces cookies.txt (Netscape format, ~536KB, ~3500 cookies)
```

**Upload to VPS**:
```bash
sshpass -p '***' scp cookies.txt root@72.62.254.27:/opt/a47-video-worker/cookies.txt
```

**Code** (`clip-acquirer.ts:31`):
```typescript
const COOKIES_PATH = process.env.YOUTUBE_COOKIES_PATH || '/opt/a47-video-worker/cookies.txt';
const COOKIES_AVAILABLE = existsSync(COOKIES_PATH);
```

**yt-dlp args** (`clip-acquirer.ts:119-129`):
```typescript
const args = [
  `ytsearch1:${sanitized}`,
  '--download-sections', '*0:05-0:10',
  '-f', 'bestvideo[height<=720][ext=mp4]/best[height<=720][ext=mp4]',
  '--quiet', '--no-warnings',
  '--socket-timeout', '15',
  '--retries', '2',
  '--max-filesize', '100M',
  ...(COOKIES_AVAILABLE ? ['--cookies', COOKIES_PATH] : []),
  '-o', outputPath,
];
```

**Key decisions**:
- Cookie path is env-configurable (`YOUTUBE_COOKIES_PATH`) for different environments
- `COOKIES_AVAILABLE` is cached at module load (not checked per-clip) to avoid filesystem overhead
- `--quiet` and `--no-warnings` kept to reduce stderr noise — bot detection uses a separate tighter regex
- Cookies valid ~1 year; refresh when bot errors reappear in PM2 logs

### 2. Fast-Fail: Skip YouTube After First Bot Detection

**Problem**: If YouTube blocks the first clip (bot detection), every subsequent clip also fails with the same bot error, wasting 2-5s per clip.

**Fix**: Module-level flag set on first bot detection, checked at top of `downloadYouTube()`. Reset per-run in `acquireSceneClips()`.

```typescript
// Module-level flag (clip-acquirer.ts:35)
let ytBotBlocked = false;

// Fast-fail check (clip-acquirer.ts:110-112)
if (ytBotBlocked) {
  return { ok: false, error: 'YouTube blocked (bot detection active for this run)' };
}

// Bot detection with tightened regex (clip-acquirer.ts:133-136)
if (stderr && /sign in to confirm|sign in to continue|bot detection|captcha/i.test(stderr)) {
  ytBotBlocked = true;
  logger.warn({ stderr: stderr.slice(0, 300) }, 'YouTube bot detection — skipping YouTube for remaining clips');
}

// Reset per-run (clip-acquirer.ts:382)
ytBotBlocked = false; // Reset at start of acquireSceneClips()
```

**Key decisions**:
- Per-run reset (not per-process) so new video generations retry YouTube
- Regex tightened from `/sign in|confirm you|bot/i` to `/sign in to confirm|sign in to continue|bot detection|captcha/i` to avoid false positives from unrelated stderr content
- Structured logging includes first 300 chars of stderr for debugging

### 3. Pexels Zod Schema: Nullable Quality

**Problem**: Pexels API returns `quality: null` on many video files. The Zod schema used `z.string()` which rejected null values.

**Fix** (`clip-acquirer.ts:40`):
```typescript
const PexelsVideoFileSchema = z.object({
  quality: z.string().nullable(), // Pexels returns null for many files
  file_type: z.string(),
  link: z.string().url(),
});
```

The existing filter logic already handled null gracefully — it falls through to the "any MP4" predicate when no `quality === 'sd'` match is found.

### 4. RunId Path Traversal Prevention

**Problem**: `job.runId` was used directly in `resolve('/tmp', \`video-worker-${job.runId}\`)` without validation. A malicious runId like `../../etc` could create directories outside `/tmp`.

**Fix** (`server.ts:435-448`):
```typescript
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

app.post('/jobs', authMiddleware, (req, res) => {
  const job = req.body as WorkerJob;
  if (!job.runId || !job.contentOutputId || !job.videoStructure) {
    res.status(400).json({ error: 'Missing required fields' });
    return;
  }
  if (!UUID_RE.test(job.runId)) {
    res.status(400).json({ error: 'Invalid runId format' });
    return;
  }
  // ... proceed with job
});
```

### 5. Startup Cookie Check

**Fix** (`server.ts:490-493`):
```typescript
const cookiesPath = process.env.YOUTUBE_COOKIES_PATH || '/opt/a47-video-worker/cookies.txt';
if (!existsSync(cookiesPath)) {
  logger.warn({ cookiesPath }, 'cookies.txt not found — YouTube may be blocked by bot detection');
}
```

Shows in PM2 startup logs so cookie expiration/missing file is immediately visible.

## Files Modified

| File | Lines | Change |
|------|-------|--------|
| `worker/pipeline/clip-acquirer.ts` | 31-32 | Env-configurable cookie path, cached `COOKIES_AVAILABLE` |
| `worker/pipeline/clip-acquirer.ts` | 35 | Module-level `ytBotBlocked` fast-fail flag |
| `worker/pipeline/clip-acquirer.ts` | 40 | `quality: z.string().nullable()` |
| `worker/pipeline/clip-acquirer.ts` | 110-112 | Fast-fail early return |
| `worker/pipeline/clip-acquirer.ts` | 119-129 | yt-dlp args with conditional `--cookies` |
| `worker/pipeline/clip-acquirer.ts` | 133-136 | Tightened bot detection regex + structured logging |
| `worker/pipeline/clip-acquirer.ts` | 382 | `ytBotBlocked = false` reset per-run |
| `worker/server.ts` | 435-448 | UUID validation on `job.runId` |
| `worker/server.ts` | 490-493 | Startup cookie file check with structured logging |

## Prevention

1. **Zod schemas for external APIs**: Always use `.nullable()` or `.optional()` for fields that external APIs might not populate consistently. Don't trust API docs for nullability — test with real responses.
2. **User input in file paths**: Always validate format (UUID regex, allowlist) before using in `resolve()` or `join()`. Never pass raw request data into filesystem operations.
3. **Bot detection regex**: Use specific phrases from actual error messages, not single common words. Log the raw error for future regex refinement.
4. **Env-configurable paths**: Hardcoded paths like `/opt/a47-video-worker/cookies.txt` should have env var fallbacks for portability across environments.
5. **Cached filesystem checks**: `existsSync()` at module load for files that don't change during process lifetime. Avoid per-request filesystem calls.

## Verification

```bash
# Check PM2 startup logs
pm2 logs a47-video-worker --lines 15 --nostream
# Expected: "yt-dlp available: true", no "cookies.txt not found" warning

# Trigger test video, check for:
# - "source: 'youtube'" or "source: 'pexels'" in clip logs
# - No "Invalid Pexels response" errors
# - Fast-fail message if YouTube blocked: "skipping YouTube for remaining clips"

# Cookie refresh (when bot errors reappear):
# 1. Extract fresh cookies from Chrome on local machine
# 2. SCP to VPS: scp cookies.txt root@72.62.254.27:/opt/a47-video-worker/
# 3. pm2 restart a47-video-worker
```

## Related

- Plan: `docs/plans/2026-02-24-fix-clip-acquisition-youtube-pexels-plan.md`
- Brainstorm: `docs/brainstorms/2026-02-24-clip-acquisition-fixes-brainstorm.md`
- B-roll feature commit: `b6a73c7` (initial clip-acquirer implementation)
