---
title: "feat: GCP YouTube Download Proxy for B-Roll Clips"
type: feat
status: active
date: 2026-02-24
---

# feat: GCP YouTube Download Proxy for B-Roll Clips

## Overview

Build a lightweight yt-dlp download proxy on a **new dedicated GCP VM** that the Hostinger video worker calls when it needs YouTube B-roll clips. YouTube blocks yt-dlp downloads from Hostinger's datacenter IP but works from GCP IPs.

**Architecture**: Hostinger handles search (YouTube Data API v3) + pipeline. GCP handles only the yt-dlp download and streams the file back.

## Problem Statement

YouTube's bot detection blocks yt-dlp downloads from Hostinger datacenter IP (`72.62.254.27`). Tested 6 different videos — all returned "Sign in to confirm you're not a bot". The same 6 videos downloaded successfully from GCP IP (`34.69.25.188`). The YouTube Data API v3 search works from both locations (official API, no bot detection).

---

## Part 1: GCP VM Setup Guide

### 1.1 VM Specifications

| Spec | Recommended | Why |
|------|------------|-----|
| **Machine type** | `e2-small` (2 vCPU, 2GB RAM) | yt-dlp uses ~80-100MB per download, Express ~50MB. 2GB handles 3 concurrent downloads comfortably |
| **Disk** | 20GB standard persistent | Temp files are 2-10MB each, cleaned up immediately. 20GB gives plenty of headroom |
| **OS** | Ubuntu 22.04 LTS | Same as existing VPS, Node.js 20+ available |
| **Region** | `us-central1-a` | Low latency to Hostinger US datacenter |
| **Network** | Static external IP | So Hostinger can reliably reach it |
| **Cost** | ~$15/month | 2 vCPU shared, 2GB RAM, 20GB disk, network egress |

**Alternative**: `e2-micro` (2 shared vCPU, 1GB RAM) — free tier eligible, $0/month. Works for 1-2 concurrent downloads but tight on memory.

### 1.2 Create the VM (GCP Console)

1. Go to **Compute Engine > VM Instances > Create Instance**
2. **Name**: `a47-yt-proxy`
3. **Region**: `us-central1`, **Zone**: `us-central1-a`
4. **Machine type**: `e2-small` (2 vCPU, 2 GB memory)
5. **Boot disk**: Ubuntu 22.04 LTS, 20GB Standard persistent disk
6. **Networking**:
   - Under "Network interfaces", click the interface
   - **External IPv4 address**: Choose "Reserve a static external IP address"
   - Name it `a47-yt-proxy-ip`
7. **Firewall**: Check "Allow HTTP traffic" (we'll restrict later with firewall rules)
8. Click **Create**

### 1.3 Firewall Rules (Security)

After VM is created, restrict access to **only Hostinger's IP**:

1. Go to **VPC Network > Firewall > Create Firewall Rule**
2. **Name**: `allow-hostinger-to-yt-proxy`
3. **Direction**: Ingress
4. **Targets**: Specified target tags, add tag `a47-yt-proxy`
5. **Source filter**: IPv4 ranges, enter `72.62.254.27/32`
6. **Protocols and ports**: TCP, enter `3200`
7. Click **Create**

Then **remove the default allow-http rule** from this VM's network tags (or set it to only your proxy port).

Also add your own IP for SSH management:
- **Name**: `allow-ssh-admin`
- **Source**: Your home IP `/32`
- **Ports**: TCP `22`

### 1.4 SSH Into the VM

```bash
# Option 1: gcloud CLI
gcloud compute ssh a47-yt-proxy --zone=us-central1-a

# Option 2: Direct SSH (after adding your key in GCP Console > VM > Edit > SSH Keys)
ssh -i ~/.ssh/google_compute_engine kenooimh@<STATIC_IP>
```

### 1.5 Install Dependencies

```bash
# Update system
sudo apt update && sudo apt upgrade -y

# Install Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs

# Install yt-dlp
sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp \
  -o /usr/local/bin/yt-dlp
sudo chmod +x /usr/local/bin/yt-dlp

# Install ffmpeg (yt-dlp needs it for merging audio+video)
sudo apt install -y ffmpeg

# Install PM2 globally
sudo npm install -g pm2

# Verify installations
node --version     # Should be v20.x
yt-dlp --version   # Should be 2026.x
ffmpeg -version    # Should be 4.4+
pm2 --version      # Should be 5.x
```

### 1.6 Auto-Update yt-dlp (Cron Job)

YouTube changes formats frequently. yt-dlp needs regular updates:

```bash
# Create directories
sudo mkdir -p /opt/yt-proxy
sudo mkdir -p /var/log

# Create update script
sudo tee /opt/yt-proxy/update-ytdlp.sh > /dev/null << 'SCRIPT'
#!/bin/bash
LOG="/var/log/yt-dlp-update.log"
echo "$(date): Starting yt-dlp update" >> "$LOG"
yt-dlp -U >> "$LOG" 2>&1
echo "$(date): yt-dlp version: $(yt-dlp --version)" >> "$LOG"
SCRIPT
sudo chmod +x /opt/yt-proxy/update-ytdlp.sh

# Run daily at 3am UTC
(crontab -l 2>/dev/null; echo "0 3 * * * /opt/yt-proxy/update-ytdlp.sh") | crontab -

# Also add temp file cleanup (files older than 1 hour)
(crontab -l 2>/dev/null; echo "*/15 * * * * find /tmp/yt-dlp-* -mmin +60 -delete 2>/dev/null") | crontab -
```

### 1.7 Configure Swap (Safety Net)

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

---

## Part 2: Proxy Service

### 2.1 Project Setup

```bash
cd /opt/yt-proxy
npm init -y
npm install express zod
```

### 2.2 Proxy Server Code

**File**: `/opt/yt-proxy/server.mjs` (~150 lines)

```javascript
import express from 'express';
import { execFile } from 'node:child_process';
import { createReadStream, statSync, unlinkSync, existsSync } from 'node:fs';
import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';

// --- Config ---
const PORT = parseInt(process.env.PORT || '3200');
const SECRET = process.env.YT_PROXY_SECRET || '';
const MAX_CONCURRENT = 3;
const YTDLP_TIMEOUT_MS = 60_000; // 60s per download
const MAX_DURATION_SEC = 30;      // Max clip duration
const MIN_FILE_BYTES = 10_000;    // 10KB minimum (reject empty/corrupt)
const MAX_FILE_BYTES = 100_000_000; // 100MB maximum

// --- State ---
let activeDownloads = 0;

// --- Custom Error ---
class ProxyError extends Error {
  constructor(message, code, retryable) {
    super(message);
    this.code = code;
    this.retryable = retryable;
  }
}

// --- Validation ---
const DownloadRequestSchema = z.object({
  videoId: z.string().regex(/^[a-zA-Z0-9_-]{11}$/, 'Invalid YouTube video ID'),
  durationSec: z.number().min(1).max(MAX_DURATION_SEC),
  startSec: z.number().min(0).default(0),
});

// --- Startup checks ---
if (!SECRET) {
  console.error('FATAL: YT_PROXY_SECRET not set');
  process.exit(1);
}

const ytdlpCheck = spawnSync('yt-dlp', ['--version'], { encoding: 'utf-8' });
if (ytdlpCheck.status !== 0) {
  console.error('FATAL: yt-dlp not found');
  process.exit(1);
}
console.log('yt-dlp version:', ytdlpCheck.stdout.trim());

// --- Helpers ---
function cleanup(filePath) {
  try { unlinkSync(filePath); } catch { /* already cleaned */ }
}

function getDiskFreeMB() {
  try {
    const result = spawnSync('df', ['-BM', '--output=avail', '/'], { encoding: 'utf-8' });
    return parseInt(result.stdout.split('\n')[1].trim().replace('M', ''));
  } catch {
    return 9999; // Assume OK if check fails
  }
}

// --- App ---
const app = express();
app.use(express.json());

// Auth middleware
function auth(req, res, next) {
  if (req.headers.authorization !== `Bearer ${SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

// Health check (no auth - for monitoring)
app.get('/health', (_req, res) => {
  const ytdlpVer = spawnSync('yt-dlp', ['--version'], { encoding: 'utf-8' });
  res.json({
    status: 'ok',
    activeDownloads,
    maxConcurrent: MAX_CONCURRENT,
    diskFreeMB: getDiskFreeMB(),
    ytdlpVersion: ytdlpVer.stdout?.trim() || 'unknown',
    cookiesAvailable: existsSync('/opt/yt-proxy/cookies.txt'),
  });
});

// Download endpoint
app.post('/download', auth, async (req, res) => {
  // Validate input
  const parsed = DownloadRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Invalid request',
      details: parsed.error.issues,
      retryable: false,
    });
  }

  const { videoId, durationSec, startSec } = parsed.data;
  const endSec = startSec + durationSec;

  // Concurrency check
  if (activeDownloads >= MAX_CONCURRENT) {
    return res.status(429).json({
      error: 'Too many concurrent downloads',
      retryable: true,
    });
  }

  // Disk space check (need at least 500MB free)
  if (getDiskFreeMB() < 500) {
    return res.status(507).json({
      error: 'Insufficient disk space',
      retryable: true,
    });
  }

  const requestId = req.headers['x-request-id'] || randomUUID();
  const outPath = `/tmp/yt-dlp-${videoId}-${Date.now()}.mp4`;

  activeDownloads++;
  console.log(
    `[${requestId}] Starting download: ${videoId} `
    + `(${startSec}-${endSec}s) [${activeDownloads}/${MAX_CONCURRENT}]`
  );

  try {
    // Build yt-dlp args
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    const args = [
      url,
      '-f', 'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]',
      '--download-sections', `*${startSec}-${endSec}`,
      '-o', outPath,
      '--no-playlist',
      '--no-warnings',
      '--js-runtimes', 'node',
      '--socket-timeout', '15',
    ];

    // Add cookies if available
    const cookiesPath = '/opt/yt-proxy/cookies.txt';
    if (existsSync(cookiesPath)) {
      args.push('--cookies', cookiesPath);
    }

    // Execute yt-dlp (using execFile - no shell injection)
    await new Promise((resolve, reject) => {
      execFile('yt-dlp', args, {
        timeout: YTDLP_TIMEOUT_MS,
        maxBuffer: 5 * 1024 * 1024,
      }, (error, _stdout, stderr) => {
        if (error) {
          const stderrStr = stderr || '';
          if (/sign in to confirm|bot detection|captcha/i.test(stderrStr)) {
            reject(new ProxyError('Bot detection triggered', 'BOT_BLOCKED', false));
          } else if (/video unavailable|private video|removed/i.test(stderrStr)) {
            reject(new ProxyError('Video unavailable', 'VIDEO_UNAVAILABLE', false));
          } else if (/age-restricted|login required/i.test(stderrStr)) {
            reject(new ProxyError('Age-restricted content', 'AGE_RESTRICTED', false));
          } else if (error.killed) {
            reject(new ProxyError('Download timed out', 'TIMEOUT', true));
          } else {
            reject(new ProxyError(
              `yt-dlp error: ${stderrStr.slice(0, 200)}`,
              'YTDLP_ERROR',
              true,
            ));
          }
        } else {
          resolve(undefined);
        }
      });
    });

    // Validate output file
    if (!existsSync(outPath)) {
      throw new ProxyError('No output file produced', 'NO_OUTPUT', true);
    }

    const stat = statSync(outPath);
    if (stat.size < MIN_FILE_BYTES) {
      throw new ProxyError(`File too small: ${stat.size} bytes`, 'FILE_TOO_SMALL', false);
    }
    if (stat.size > MAX_FILE_BYTES) {
      throw new ProxyError(`File too large: ${stat.size} bytes`, 'FILE_TOO_LARGE', false);
    }

    console.log(`[${requestId}] Download complete: ${videoId} (${stat.size} bytes)`);

    // Stream file back to caller
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', stat.size);
    res.setHeader('X-Video-Id', videoId);

    const stream = createReadStream(outPath);
    stream.pipe(res);
    stream.on('end', () => cleanup(outPath));
    stream.on('error', () => cleanup(outPath));

  } catch (err) {
    cleanup(outPath);

    if (err instanceof ProxyError) {
      console.error(`[${requestId}] ${err.code}: ${err.message}`);
      return res.status(err.retryable ? 502 : 422).json({
        error: err.message,
        code: err.code,
        retryable: err.retryable,
      });
    }

    console.error(`[${requestId}] Unexpected error:`, err);
    return res.status(500).json({
      error: 'Internal server error',
      code: 'INTERNAL',
      retryable: true,
    });
  } finally {
    activeDownloads--;
  }
});

// --- Graceful Shutdown ---
function gracefulShutdown(signal) {
  console.log(`${signal} received. Draining ${activeDownloads} active downloads...`);
  server.close(() => {
    console.log('All connections closed. Exiting.');
    process.exit(0);
  });
  // Force exit after 30s
  setTimeout(() => {
    console.error('Forced exit after 30s drain timeout');
    process.exit(1);
  }, 30_000);
}

const server = app.listen(PORT, () => {
  console.log(`YouTube download proxy ready on port ${PORT}`);
  console.log(`Max concurrent downloads: ${MAX_CONCURRENT}`);
  console.log(`Cookies available: ${existsSync('/opt/yt-proxy/cookies.txt')}`);
});

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
```

### 2.3 Environment File

**File**: `/opt/yt-proxy/.env`

```bash
PORT=3200
YT_PROXY_SECRET=<generate-with: openssl rand -hex 32>
```

### 2.4 PM2 Configuration

**File**: `/opt/yt-proxy/ecosystem.config.cjs`

```javascript
module.exports = {
  apps: [{
    name: 'yt-proxy',
    script: 'server.mjs',
    node_args: '--env-file=.env',
    instances: 1,
    max_memory_restart: '512M',
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
  }],
};
```

Start with:
```bash
cd /opt/yt-proxy
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup
```

---

## Part 3: Integration with Hostinger Video Worker

### 3.1 Changes to `clip-acquirer.ts`

Replace the local yt-dlp execution in `downloadYouTube()` with an HTTP call to the GCP proxy.

```typescript
// New env vars
const YT_PROXY_URL = process.env.YT_PROXY_URL || '';
const YT_PROXY_SECRET = process.env.YT_PROXY_SECRET || '';
let ytProxyAvailable = Boolean(YT_PROXY_URL && YT_PROXY_SECRET);

// New function: download via GCP proxy
async function downloadViaProxy(
  videoId: string,
  outputPath: string,
  durationSec: number,
  startSec: number,
  requestId: string,
): Promise<{ ok: true } | { ok: false; error: string; retryable: boolean }> {
  if (!ytProxyAvailable) {
    return { ok: false, error: 'Proxy not configured', retryable: false };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90_000); // 90s total

  try {
    const res = await fetch(`${YT_PROXY_URL}/download`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${YT_PROXY_SECRET}`,
        'X-Request-ID': requestId,
      },
      body: JSON.stringify({ videoId, durationSec, startSec }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return {
        ok: false,
        error: body.error || `Proxy HTTP ${res.status}`,
        retryable: body.retryable ?? (res.status >= 500),
      };
    }

    // Stream response to disk
    if (!res.body) {
      return { ok: false, error: 'Empty response body', retryable: true };
    }

    const fileStream = createWriteStream(outputPath);
    await pipeline(Readable.fromWeb(res.body as never), fileStream);

    // Validate file
    const stat = statSync(outputPath);
    if (stat.size < 10_000) {
      unlinkSync(outputPath);
      return { ok: false, error: `File too small: ${stat.size}`, retryable: false };
    }

    return { ok: true };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, error: 'Proxy request timed out', retryable: true };
    }
    return { ok: false, error: String(err), retryable: true };
  } finally {
    clearTimeout(timeout);
  }
}
```

**In `downloadYouTube()`**: Replace the local yt-dlp `execFile` block with a call to `downloadViaProxy()`. Keep the existing `searchYouTube()` logic (it stays on Hostinger). The retry loop over 3 video IDs stays — just the download mechanism changes.

### 3.2 Changes to `server.ts`

Add startup validation for the proxy env vars (after existing YouTube API check):

```typescript
if (process.env.YT_PROXY_URL && process.env.YT_PROXY_SECRET) {
  logger.info({ url: process.env.YT_PROXY_URL },
    'YT_PROXY configured — YouTube downloads via GCP proxy');
} else if (process.env.YOUTUBE_API_KEY) {
  logger.warn(
    'YT_PROXY not configured — YouTube search works but downloads will use local yt-dlp (may be blocked)');
}
```

### 3.3 New Env Vars on Hostinger VPS

Add to `/opt/a47-video-worker/.env`:

```bash
YT_PROXY_URL=http://<GCP_STATIC_IP>:3200
YT_PROXY_SECRET=<same-secret-as-gcp>
```

---

## Part 4: Security Hardening

### 4.1 Network Layer

| Control | Implementation |
|---------|---------------|
| **GCP Firewall** | Only Hostinger IP (`72.62.254.27/32`) can reach port 3200 |
| **SSH restriction** | Only admin IP can reach port 22 |
| **No public ports** | Remove default `allow-http` and `allow-https` network tags |

### 4.2 Application Layer

| Control | Implementation |
|---------|---------------|
| **Bearer token auth** | Every `/download` request requires `Authorization: Bearer <secret>` |
| **Input validation** | Zod schema: videoId must be exactly 11 chars `[a-zA-Z0-9_-]`, duration 1-30s, startSec >= 0 |
| **No shell injection** | Uses `execFile` (not `exec`) — args passed as array, no shell interpretation |
| **File size limits** | Min 10KB (reject corrupt), Max 100MB (prevent abuse) |
| **Concurrency limit** | Max 3 concurrent downloads, returns 429 if exceeded |
| **Disk space check** | Checks free disk before download, returns 507 if < 500MB |
| **Temp file cleanup** | `finally` block deletes temp files. Cron job catches orphans every 15min |
| **Timeout enforcement** | 60s yt-dlp process timeout, 90s total request timeout on client side |

### 4.3 Process Security

| Control | Implementation |
|---------|---------------|
| **PM2 memory limit** | Auto-restart if process exceeds 512MB |
| **Graceful shutdown** | 30s drain period for in-flight downloads on SIGTERM |
| **yt-dlp auto-update** | Daily cron at 3am UTC updates yt-dlp |
| **Swap** | 2GB swap file prevents OOM kills |

---

## Part 5: Error Taxonomy

Structured error responses so Hostinger knows whether to retry or fallback:

| Error Code | HTTP Status | Retryable? | Hostinger Action |
|-----------|-------------|------------|-----------------|
| `BOT_BLOCKED` | 422 | No | Set `ytBotBlocked = true`, fallback to Pexels |
| `VIDEO_UNAVAILABLE` | 422 | No | Try next video ID |
| `AGE_RESTRICTED` | 422 | No | Try next video ID |
| `FILE_TOO_SMALL` | 422 | No | Try next video ID |
| `FILE_TOO_LARGE` | 422 | No | Try next video ID |
| `TIMEOUT` | 502 | Yes | Retry once, then try next video ID |
| `YTDLP_ERROR` | 502 | Yes | Retry once, then try next video ID |
| `NO_OUTPUT` | 502 | Yes | Retry once, then try next video ID |
| `INTERNAL` | 500 | Yes | Retry once, then fallback to Pexels |
| (rate limit) | 429 | Yes | Wait 2s, retry once |
| (disk full) | 507 | Yes | Wait 10s, retry once |

---

## Implementation Checklist

### Phase 1: GCP VM Setup

- [ ] Create GCP VM (`e2-small`, `us-central1-a`, Ubuntu 22.04, 20GB disk)
- [ ] Reserve static external IP
- [ ] Configure firewall rules (Hostinger IP only on port 3200, admin SSH on 22)
- [ ] SSH into VM and install dependencies (Node.js 20, yt-dlp, ffmpeg, PM2)
- [ ] Configure swap (2GB)
- [ ] Set up yt-dlp auto-update cron
- [ ] Set up temp file cleanup cron
- [ ] Generate shared secret: `openssl rand -hex 32`

### Phase 2: Deploy Proxy Service

- [ ] Create `/opt/yt-proxy/` directory structure
- [ ] Write `server.mjs` (proxy code from Part 2.2)
- [ ] Write `.env` with `PORT=3200` and `YT_PROXY_SECRET`
- [ ] Write `ecosystem.config.cjs` (PM2 config from Part 2.4)
- [ ] `npm init -y && npm install express zod`
- [ ] Start with PM2: `pm2 start ecosystem.config.cjs && pm2 save && pm2 startup`
- [ ] Test `/health` endpoint: `curl http://<GCP_IP>:3200/health`
- [ ] Test `/download` with a known video ID from within the VM

### Phase 3: Integrate with Hostinger Worker

- [ ] Add `YT_PROXY_URL` and `YT_PROXY_SECRET` to Hostinger VPS `.env`
- [ ] Add `downloadViaProxy()` function to `clip-acquirer.ts`
- [ ] Modify `downloadYouTube()` to call proxy instead of local yt-dlp
- [ ] Add `YT_PROXY_URL`/`YT_PROXY_SECRET` env var constants and `ytProxyAvailable` flag
- [ ] Add startup validation for proxy config in `server.ts`
- [ ] SCP modified files to Hostinger VPS
- [ ] Build and restart Hostinger worker: `npm run build && cp -r worker/remotion dist/ && pm2 restart a47-video-worker`

### Phase 4: End-to-End Test

- [ ] Trigger video generation from frontend wizard
- [ ] Monitor GCP proxy logs: `pm2 logs yt-proxy`
- [ ] Monitor Hostinger worker logs: `pm2 logs a47-video-worker`
- [ ] Verify YouTube clips appear in generated video (not just Pexels/T2I)
- [ ] Test fallback: stop GCP proxy, verify Pexels fallback works
- [ ] Check disk cleanup: verify `/tmp/yt-dlp-*` files are cleaned up

---

## Acceptance Criteria

### Functional

- [ ] GCP proxy accepts `POST /download` with videoId + durationSec
- [ ] Bearer token authentication on all `/download` requests
- [ ] `GET /health` returns status, active downloads, disk free (no auth)
- [ ] yt-dlp downloads clip and streams back to caller
- [ ] Hostinger `clip-acquirer.ts` calls proxy instead of local yt-dlp
- [ ] Fallback chain works: YouTube proxy -> Pexels -> T2I+Ken Burns
- [ ] Structured error responses with `{ error, code, retryable }`

### Non-Functional

- [ ] Max 3 concurrent downloads (429 if exceeded)
- [ ] 60s timeout per yt-dlp process
- [ ] 90s total request timeout on Hostinger side
- [ ] Disk space check before download (507 if < 500MB)
- [ ] Temp files cleaned up in `finally` + cron fallback
- [ ] Graceful shutdown drains in-flight downloads (30s)

### Security

- [ ] GCP firewall restricts to Hostinger IP only
- [ ] Bearer token auth on all mutating endpoints
- [ ] Input validation via Zod (videoId format, duration bounds)
- [ ] `execFile` not `exec` (no shell injection)
- [ ] File size validation (10KB min, 100MB max)
- [ ] No secrets in logs

---

## Dependencies and Risks

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| GCP IP also gets blocked by YouTube | Low | High | Monitor; switch GCP regions if needed |
| yt-dlp breaks (YouTube format change) | Medium | Medium | Auto-update cron, Pexels fallback |
| GCP VM goes down | Low | Low | Pexels fallback still works |
| Network latency GCP to Hostinger | Low | Low | ~0.5s RTT, negligible vs 15-30s download |
| Cookies expire | Medium | Low | Downloads work without cookies for most videos |
| Concurrent load overwhelms VM | Low | Medium | Max 3 downloads + 429 response |

---

## Cost Summary

| Item | Monthly |
|------|---------|
| `e2-small` VM | ~$13 |
| 20GB disk | ~$0.80 |
| Network egress (~10GB) | ~$1.20 |
| **Total** | **~$15/month** |

---

## References

### Internal
- **Brainstorm**: `docs/brainstorms/2026-02-24-gcp-youtube-download-proxy-brainstorm.md`
- **Current clip acquirer**: `worker/pipeline/clip-acquirer.ts`
- **Server startup**: `worker/server.ts:464-502`
- **Clip acquisition solution**: `docs/solutions/integration-issues/clip-acquisition-youtube-bot-pexels-schema-fixes.md`
- **Code review findings**: `docs/solutions/code-review/clip-acquirer-multi-agent-review.md`
