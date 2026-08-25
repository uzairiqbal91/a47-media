---
title: "Seedance Video Generation Stuck — Wrong JSON Path + Missing SSRF Allowlist"
category: integration-issues
tags:
  - api-integration
  - polling
  - ssrf
  - byteplus-modelark
  - video-generation
  - seedance
module: AI Video Generator
symptom: "Video card stuck at 'Generating...' indefinitely (9+ min) despite BytePlus task succeeding"
root_cause: "pollSeedanceJob() reads data.output?.video_url but API returns data.content?.video_url; volces.com CDN missing from SSRF allowlist"
date_solved: "2026-03-10"
severity: high
---

# Seedance Video Generation Stuck — Wrong JSON Path + Missing SSRF Allowlist

## Symptom

After submitting a Seedance 1.5 video generation on `/dashboard/ai-videos`, the video card shows **"Generating..."** with a timer counting up indefinitely (observed at 9m 41s). No error is shown to the user. The BytePlus API has already completed the task successfully.

## Investigation Steps

1. **Reproduced**: Submitted "A cinematic video of the skyline" via the AI Video Generator page. UI stuck at "Generating..." for 9+ minutes.

2. **Direct API check**: Curled the BytePlus Seedance API directly with the API key:
   ```bash
   BYTEPLUS_KEY=$(grep '^BYTEPLUS_API_KEY=' .env.local | cut -d'=' -f2)
   curl -s "https://ark.ap-southeast.bytepluses.com/api/v3/contents/generations/tasks" \
     -H "Content-Type: application/json" \
     -H "Authorization: Bearer $BYTEPLUS_KEY" \
     -d '{"model":"seedance-1-5-pro-251215","content":[{"type":"text","text":"test prompt"}],"generate_audio":true,"ratio":"16:9","duration":5,"watermark":false}'
   ```
   Returned a valid task ID. Polling that task showed `"status": "succeeded"` with a video URL.

3. **Compared response structure to code**: The actual API response:
   ```json
   {
     "id": "cgt-20260310174902-ksnhx",
     "status": "succeeded",
     "content": {
       "video_url": "https://ark-content-generation-ap-southeast-1.tos-ap-southeast-1.volces.com/..."
     },
     "resolution": "720p",
     "ratio": "16:9",
     "duration": 5
   }
   ```
   Code was reading `data.output?.video_url` — wrong path. URL is at `data.content.video_url`.

4. **Checked SSRF allowlist**: The CDN hostname `volces.com` was not in `ALLOWED_VIDEO_HOSTS`, so even with the correct path, the download would have been blocked.

## Root Cause

Two bugs in `src/lib/ai/ai-video-providers.ts`:

### Bug 1: Wrong JSON response path (line 107)

`pollSeedanceJob()` extracted the video URL from `data.output?.video_url`, but BytePlus Seedance API returns it at `data.content?.video_url`. Result: `videoUrl` was always `undefined` on success, so the completion handler in `/api/ai-videos/[id]` never triggered the download+reupload flow. The polling loop kept returning the unchanged DB row, and the frontend kept polling forever.

### Bug 2: Missing CDN domain in SSRF allowlist (line 13-19)

The `ALLOWED_VIDEO_HOSTS` array did not include `volces.com`. BytePlus Seedance serves generated videos from CDN endpoints like `ark-content-generation-ap-southeast-1.tos-ap-southeast-1.volces.com`. The `isAllowedVideoUrl()` check would have rejected the URL even if the path was correct.

## Solution

### Fix 1: Correct response path

**File**: `src/lib/ai/ai-video-providers.ts`, line 107

```typescript
// Before (WRONG)
videoUrl: status === 'succeeded' ? (data.output?.video_url as string | undefined) : undefined,

// After (CORRECT)
videoUrl: status === 'succeeded' ? (data.content?.video_url as string | undefined) : undefined,
```

### Fix 2: Add BytePlus CDN to SSRF allowlist

**File**: `src/lib/ai/ai-video-providers.ts`, line 13-19

```typescript
const ALLOWED_VIDEO_HOSTS = [
  'ark.ap-southeast.bytepluses.com',
  'volces.com',                                 // Seedance video CDN (*.tos-ap-southeast-1.volces.com)
  'dashscope-intl.aliyuncs.com',
  'cdn.dashscope.cn',
  'tos-cn-i-qvj2lq49k0.cloud.bytedance.com',
  'tos-s-drcn-cn.cloud.huawei.com',
]
```

## Verification

1. Submit a new Seedance generation — should complete within ~2 minutes and show the video player
2. Confirm `pollSeedanceJob()` returns a valid `videoUrl` from `data.content.video_url`
3. Confirm `isAllowedVideoUrl()` passes for `volces.com` CDN URLs

## Prevention Strategies

### 1. Validate against real API responses before merging
- Always curl the actual API endpoint during development and compare the response shape to your parsing code
- Store a real response fixture in comments next to the parsing logic:
  ```typescript
  // BytePlus Seedance poll response shape:
  // { id, status, content: { video_url }, usage, resolution, ratio, duration }
  ```

### 2. Preemptive SSRF allowlist review
- When integrating a new API, check the vendor docs for all possible CDN/delivery hostnames
- Add domains proactively — don't wait for a failure to discover them
- Consider logging blocked hostnames in dev mode to catch missing entries early

### 3. Test the full async flow end-to-end
- Don't just test submit — test submit → poll → success → download → upload
- Mock the external API with real response fixtures, not guessed shapes

## Related Documentation

- `docs/solutions/integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md` — BytePlus polling timeout patterns
- `docs/solutions/ui-bugs/heygen-polling-false-timeout-error.md` — Polling loop timeout analysis
- `docs/solutions/integration-issues/dashscope-t2i-storyboard-images-fire-and-forget-polling.md` — Fire-and-forget polling pattern
- `docs/solutions/code-review/clip-acquirer-multi-agent-review.md` — SSRF host allowlist subdomain bypass patterns
