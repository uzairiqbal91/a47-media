---
title: "GCP VM as YouTube Download Proxy for B-Roll Clips"
type: feat
status: brainstorm
date: 2026-02-24
topic: video-pipeline
---

# GCP VM as YouTube Download Proxy for B-Roll Clips

## Problem

YouTube yt-dlp downloads are **blocked from Hostinger datacenter IPs** (`72.62.254.27`). YouTube's bot detection rejects downloads with "Sign in to confirm you're not a bot" even with valid cookies and `--js-runtimes node`.

However, **downloads work perfectly from GCP IPs** — tested 3 videos that all failed on Hostinger and all succeeded on GCP (`34.69.25.188`).

The YouTube Data API v3 search works from both locations (official API, no bot detection). The problem is only the yt-dlp download step.

## What We're Building

A **lightweight yt-dlp download proxy** running on a **new dedicated GCP VM** that the Hostinger video worker calls when it needs YouTube clips.

**Flow per YouTube clip:**
1. **Hostinger** → YouTube Data API v3 `search.list` → get video IDs (works from Hostinger)
2. **Hostinger** → HTTP POST to GCP proxy with `videoId` + `durationSec`
3. **GCP proxy** → yt-dlp downloads clip from YouTube (works from GCP)
4. **GCP proxy** → returns downloaded file to Hostinger (or uploads to Supabase)
5. **Hostinger** → continues pipeline (normalize, compose, etc.)

## Why a New Dedicated GCP VM

- User's existing GCP VM (`34.69.25.188`) runs OpenClaw — don't want to disrupt it
- Dedicated VM can be sized specifically for yt-dlp workloads
- Clean environment, isolated from other services
- Can be torn down/replaced without affecting anything

## Architecture Options

### Option A: Direct HTTP File Transfer (Recommended)

```
Hostinger clip-acquirer.ts                  GCP yt-dlp Proxy
─────────────────────────                   ────────────────
POST /download                      →       Receive request
  { videoId, durationSec }                  Run yt-dlp
                                            Download clip
                                    ←       Stream file back
Save to /tmp, continue pipeline             Cleanup temp file
```

**Pros:**
- Simplest architecture — one HTTP call
- No intermediate storage needed
- clip-acquirer.ts only needs to change the YouTube download path
- GCP proxy is stateless

**Cons:**
- File transfer between VMs adds ~1-3s per clip (2-10MB files)
- Hostinger and GCP must be able to reach each other

### Option B: Supabase Intermediate Storage

```
Hostinger                    GCP Proxy                   Supabase
────────                     ──────────                  ────────
POST /download        →      yt-dlp download
                             Upload to bucket      →     Store clip
                     ←       Return Supabase URL
Download from URL    ←                             ←     Serve clip
Continue pipeline
```

**Pros:**
- No direct VM-to-VM transfer
- Supabase CDN is fast and reliable
- Clips can be cached/reused across runs

**Cons:**
- Two network transfers instead of one (upload to Supabase + download from Supabase)
- Needs Supabase credentials on GCP VM
- More moving parts

### Option C: Move Entire Video Pipeline to GCP

**Rejected.** The video pipeline requires significant compute (I2V, TTS, Remotion rendering, FFmpeg), and the current Hostinger VPS is already configured for all of this. Moving everything just to fix YouTube downloads is disproportionate.

## Key Decisions

### 1. GCP VM Specs

**Recommended: `e2-small` (2 vCPU, 2GB RAM)**
- yt-dlp needs ~80-100MB RAM per download
- Node.js Express server needs ~50MB
- Total: well under 500MB active
- Cost: ~$12-15/month
- Disk: 10GB standard (yt-dlp clips are 2-10MB, cleaned up after transfer)

**Alternative: `e2-micro` (2 vCPU shared, 1GB RAM)**
- Free tier eligible
- Sufficient for yt-dlp workload
- Cost: $0 (within free tier)

### 2. Architecture: Option A (Direct HTTP Transfer)

- Simplest, fewest moving parts
- File transfer time (~1-3s) is negligible vs yt-dlp download time (~15-30s per clip)
- Stateless proxy — easy to replace/rebuild

### 3. GCP Proxy Service

Tiny Express server with one endpoint:

```typescript
// POST /download
// Body: { videoId: string, durationSec: number, startSec?: number }
// Response: video file stream (application/octet-stream)

app.post('/download', async (req, res) => {
  const { videoId, durationSec, startSec = 0 } = req.body;
  const endSec = startSec + durationSec;

  // Run yt-dlp
  const outPath = `/tmp/yt-${videoId}-${Date.now()}.mp4`;
  await execFile('yt-dlp', [
    `https://www.youtube.com/watch?v=${videoId}`,
    '-f', 'bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720]',
    '--download-sections', `*${startSec}-${endSec}`,
    '-o', outPath,
    '--no-playlist',
    '--no-warnings',
    '--js-runtimes', 'node',
  ]);

  // Stream file back
  res.sendFile(outPath, () => fs.unlink(outPath));
});
```

### 4. Security

- **Shared secret**: GCP proxy validates `Authorization: Bearer <secret>` header
- Same pattern as Hostinger video worker (`VIDEO_WORKER_SECRET`)
- Restrict GCP firewall to Hostinger IP only (optional, belt + suspenders)

### 5. Integration with clip-acquirer.ts

Minimal change to `downloadYouTube()`:
```typescript
// Instead of running yt-dlp locally:
// const { stdout } = await execFile('yt-dlp', [...]);

// Call GCP proxy:
const response = await fetch(`${YT_PROXY_URL}/download`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${YT_PROXY_SECRET}`,
  },
  body: JSON.stringify({ videoId, durationSec: targetDuration }),
});

// Save response stream to local temp file
const fileStream = createWriteStream(outPath);
await pipeline(Readable.fromWeb(response.body), fileStream);
```

### 6. Fallback Behavior

- If GCP proxy is unreachable → skip YouTube, fall through to Pexels (existing behavior)
- If yt-dlp fails on GCP → proxy returns error, clip-acquirer tries next video ID
- All existing Pexels → T2I fallback chain remains unchanged

## GCP VM Setup Checklist

1. Create `e2-small` (or `e2-micro`) VM in GCP Console
   - Region: `us-central1` (close to Hostinger US datacenter)
   - OS: Ubuntu 22.04 LTS
   - Allow HTTP traffic (or specific port)
2. Install dependencies:
   ```bash
   sudo apt update && sudo apt install -y nodejs npm ffmpeg
   curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
   chmod +x /usr/local/bin/yt-dlp
   ```
3. Deploy proxy service (Express + PM2)
4. Add env vars to Hostinger VPS:
   - `YT_PROXY_URL=http://<new-gcp-ip>:3200`
   - `YT_PROXY_SECRET=<shared-secret>`
5. Update `clip-acquirer.ts` to call proxy instead of local yt-dlp for YouTube

## Files to Change

| File | Change |
|------|--------|
| `worker/pipeline/clip-acquirer.ts` | Replace local yt-dlp exec with HTTP call to GCP proxy for YouTube downloads |
| `worker/server.ts` | Add `YT_PROXY_URL` startup validation |
| **NEW**: GCP proxy service | ~100 lines — Express server with `/download` endpoint |

## Cost Estimate

| Resource | Monthly Cost |
|----------|-------------|
| `e2-small` VM (2 vCPU, 2GB) | ~$13 |
| 10GB standard disk | ~$0.40 |
| Network egress (5GB/month est.) | ~$0.60 |
| **Total** | **~$14/month** |

Or `e2-micro` (free tier): **$0/month**

## Open Questions

- **VM region**: Should match closest to Hostinger for lowest latency. Hostinger VPS is US-based — `us-central1` is a good default.
- **Cookies**: Should cookies.txt be copied to GCP VM? The tests on the existing GCP VM worked without cookies, but having them may improve reliability.
- **Monitoring**: Should the proxy report download stats back to the run logger? Nice-to-have, not critical.

## Resolved Questions

- **Use existing GCP VM?** No — user will create a new dedicated VM.
- **Architecture?** Lightweight proxy (Option A) — direct HTTP file transfer.
- **YouTube Data API search?** Stays on Hostinger — only the yt-dlp download moves to GCP.
