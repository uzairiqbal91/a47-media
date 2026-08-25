---
title: "fix: YouTube bot detection + Pexels schema in clip acquisition"
type: fix
status: active
date: 2026-02-24
---

# fix: YouTube Bot Detection + Pexels Schema in Clip Acquisition

## Overview

First test run of the B-roll feature revealed two issues: YouTube blocks yt-dlp on the VPS with bot detection, and Pexels API returns `quality: null` which fails Zod validation. Both sources fall through to T2I fallback, so videos still generate — but with AI stills instead of real clips. This plan fixes both issues and adds a fast-fail optimization.

**Brainstorm**: `docs/brainstorms/2026-02-24-clip-acquisition-fixes-brainstorm.md`

## Changes

### 1. Pexels Zod Schema (`clip-acquirer.ts:35`)

**Already fixed locally** — `quality: z.string().nullable()`. Just needs VPS deploy.

### 2. YouTube Cookie Auth (`clip-acquirer.ts:97-135`)

Add `--cookies` flag pointing to a pre-extracted cookie file on VPS. Remove `--quiet` and `--no-warnings` so bot errors appear in logs.

```typescript
// clip-acquirer.ts — add after line 30
const COOKIES_PATH = '/opt/a47-video-worker/cookies.txt';

// clip-acquirer.ts — add module-level after COOKIES_PATH
let ytBotBlocked = false;
```

Update `downloadYouTube()`:

```typescript
// Line 105: Add fast-fail before yt-dlp availability check
if (ytBotBlocked) {
  return { ok: false, error: 'YouTube blocked (bot detection active for this run)' };
}

// Lines 110-118: Update yt-dlp args
const { stderr } = await execFilePromise('yt-dlp', [
  `ytsearch1:${sanitized}`,
  '--download-sections', '*0:05-0:10',
  '--socket-timeout', '15',
  '--retries', '2',
  '--max-filesize', '100M',
  '--cookies', COOKIES_PATH,
  '-o', outputPath,
], timeoutMs);
// REMOVED: --quiet, --no-warnings (hid bot errors from logs)
// ADDED: --cookies for authentication
```

Detect bot errors in the failure path (~line 122):

```typescript
if (stderr && /sign in|confirm you|bot/i.test(stderr)) {
  ytBotBlocked = true;
  logger.warn('YouTube bot detection — skipping YouTube for remaining clips');
}
```

### 3. Fast-Fail Reset (`clip-acquirer.ts:367`)

Reset the flag at the start of each run so a new video generation retries YouTube:

```typescript
// clip-acquirer.ts — acquireSceneClips(), add as first line of function body
ytBotBlocked = false;
```

### 4. Startup Cookie Check (`server.ts:~481`)

Add a warning if cookie file is missing:

```typescript
// After PEXELS_API_KEY check, before checkYtDlp()
import { existsSync } from 'node:fs';

if (!existsSync('/opt/a47-video-worker/cookies.txt')) {
  logger.warn('cookies.txt not found — YouTube may be blocked by bot detection');
}
```

### 5. Cookie File Setup (One-Time, Manual)

1. On your Mac, install Chrome extension **"Get cookies.txt LOCALLY"**
2. Go to youtube.com (logged in), click the extension, export cookies
3. SCP the file to VPS:
   ```bash
   scp cookies.txt root@72.62.254.27:/opt/a47-video-worker/cookies.txt
   ```
4. Cookies valid ~1 year. Refresh when YouTube bot errors reappear.

## Acceptance Criteria

- [ ] Pexels clips download successfully (no Zod quality error)
- [ ] YouTube clips download with cookie auth (no bot error)
- [ ] Fast-fail: if YouTube blocked on clip 1, remaining clips skip YouTube instantly
- [ ] PM2 startup logs show cookie file status
- [ ] Fallback to T2I still works when both YouTube and Pexels fail

## Files Modified

| File | Lines | Change |
|------|-------|--------|
| `worker/pipeline/clip-acquirer.ts` | 30-31, 105-107, 110-118, ~122, 367 | Cookie path, fast-fail flag, yt-dlp args, bot detection, flag reset |
| `worker/server.ts` | ~481 | Cookie file existence check at startup |

## Deploy

```bash
# 1. SCP cookies.txt (one-time)
scp cookies.txt root@72.62.254.27:/opt/a47-video-worker/

# 2. SCP updated files
scp worker/pipeline/clip-acquirer.ts root@72.62.254.27:/opt/a47-video-worker/worker/pipeline/
scp worker/server.ts root@72.62.254.27:/opt/a47-video-worker/worker/

# 3. Build + restart
ssh root@72.62.254.27 "cd /opt/a47-video-worker && npm run build && cp -r worker/remotion dist/ && pm2 restart a47-video-worker"
```

## Verify

```bash
# Check startup logs
pm2 logs a47-video-worker --lines 10 --nostream
# Expected: "yt-dlp available", no "cookies.txt not found" warning

# Trigger test video, check for:
# - "source: 'youtube'" or "source: 'pexels'" in clip logs
# - No "Invalid Pexels response" errors
# - Fast-fail message if YouTube blocked: "skipping YouTube for remaining clips"
```
