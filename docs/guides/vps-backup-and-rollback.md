# VPS Video Worker — Backup & Rollback Guide

## Current Backup (2026-03-06)

| Item | Path on VPS |
|------|-------------|
| Full worker backup | `/opt/a47-video-worker.bak-20260306/` |
| .env backup | `/opt/a47-video-worker.env.bak-20260306` |
| PM2 process list | `/root/.pm2/dump.pm2` |

## When to Rollback

- Video worker crashes after deploy and won't restart
- Videos come out corrupted or with A/V sync issues
- `/health` endpoint returns errors or worker is unresponsive
- RAM/CPU spikes causing OOM kills (check `dmesg | grep -i oom`)

## How to Rollback

### Step 1: SSH into VPS
```bash
sshpass -p 'kenooiA47@vpshostinger' ssh -o PreferredAuthentications=password comfyui-vps
```

### Step 2: Stop the broken worker
```bash
pm2 stop a47-video-worker
```

### Step 3: Swap folders
```bash
mv /opt/a47-video-worker /opt/a47-video-worker.broken
mv /opt/a47-video-worker.bak-20260306 /opt/a47-video-worker
```

### Step 4: Restart
```bash
pm2 restart a47-video-worker
```

### Step 5: Verify
```bash
curl http://localhost:3100/health
pm2 logs a47-video-worker --lines 20
```

## Quick Rollback (feature flags only — no file swap needed)

If only a specific optimization is causing issues, edit `.env` on the VPS:

```bash
nano /opt/a47-video-worker/.env
```

Set the problematic flag to `false` or `1`:
```
ENABLE_BUNDLE_CACHE=false
USE_ULTRAFAST_PRESET=false
SKIP_REDUNDANT_NORMALIZE=false
ENABLE_SMART_TRIM=false
SCENE_CONCURRENCY=1
```

Then restart:
```bash
pm2 restart a47-video-worker
```

## Before Future Deploys

Always run this before deploying new code:
```bash
cp -r /opt/a47-video-worker /opt/a47-video-worker.bak-$(date +%Y%m%d)
cp /opt/a47-video-worker/.env /opt/a47-video-worker.env.bak-$(date +%Y%m%d)
pm2 save
```

## Post-Deploy Verification Plan

After deploying Phase 1 or Phase 2 changes, run these checks **in order**:

### 1. Health check (immediate)
```bash
curl http://72.62.254.27:3100/health
# Should return: {"status":"ok", ...}
```

### 2. Check PM2 logs for startup errors
```bash
pm2 logs a47-video-worker --lines 30
# Look for: "listening on port 3100", no red errors
# If bundle cache is enabled, look for: "Bundle cached" or similar warmup message
```

### 3. Check other services are unaffected
```bash
curl http://localhost:8188/    # ComfyUI — should respond
curl http://localhost:8200/    # Figma backend — should respond
```

### 4. Monitor VPS resources
```bash
htop    # Watch RAM and CPU during test video
# RAM should stay under 5 GB
# CPU spikes only during Remotion render (expected)
```

### 5. Submit a test video
- Go to the A47 dashboard and submit a short video (2-3 scenes)
- Watch PM2 logs live while it processes: `pm2 logs a47-video-worker`
- **Check for**:
  - No errors in logs
  - Video completes successfully
  - Output video plays correctly (no corruption, no A/V drift)
  - Duration matches expected length

### 6. Phase 2 only — Submit 2 videos simultaneously
- Submit 2 videos within seconds of each other
- Watch logs — both should start processing (not queued)
- Monitor RAM with `htop` — should stay under 5 GB
- Both videos should complete with correct output

### 7. Final sanity checks
- [ ] Health endpoint returns correct active/queued job counts
- [ ] Video plays correctly (audio synced, captions aligned)
- [ ] No OOM kills: `dmesg | grep -i oom` (should be empty)
- [ ] ComfyUI still works (test an image generation)
- [ ] Figma backend still works (test a template render)

### If anything fails
1. **Try feature flag first** — disable the specific optimization (see Quick Rollback above)
2. **If still broken** — full rollback (see How to Rollback above)
3. **Report what failed** — save the PM2 logs: `pm2 logs a47-video-worker --lines 100 > /tmp/deploy-fail.log`

## Notes

- ComfyUI (port 8188) and Figma backend (port 8200) are NOT affected by video worker deploys
- `pm2 restart a47-video-worker` only touches the video worker — other services stay running
- Backups live on the VPS disk at `/opt/` — if the VPS disk dies, redeploy from git
