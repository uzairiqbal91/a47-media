---
title: HeyGen Video Generation Polling Timeout at 5 Minutes
date: 2026-02-25
module: video-generation
problem_type: ui-bug
severity: high
symptoms:
  - Video generation fails with "Timed out after ~5 minutes. Try checking later." message
  - Polling stops after exactly 300 seconds regardless of actual video generation progress
  - Users cannot generate HeyGen videos when processing takes longer than 5 minutes
root_cause_summary: Hardcoded maxAttempts=100 with 3-second poll intervals capped timeout at 300 seconds, insufficient for HeyGen videos which require 2-10+ minutes depending on complexity.
solution_summary: Increased maxAttempts to 200 (~10 minutes), added elapsed time counter UI, and improved timeout messaging to clarify videos may still be processing.
prevention_applicable: true
tags:
  - polling-timeout
  - video-pipeline
  - heygen-integration
  - async-job-handling
  - user-experience
---

# HeyGen Video Generation Polling Timeout at 5 Minutes

## Investigation Steps

1. **Identified timeout pattern**: Video generation consistently failed after exactly 5 minutes
2. **Traced polling loop**: Found `maxAttempts = 100` with 3-second intervals in `VideoWizardModal.tsx`
3. **Calculated duration**: 100 attempts x 3 seconds = 300 seconds = 5 minutes exactly
4. **Verified HeyGen behavior**: Video generation can legitimately take 2-10+ minutes
5. **Confirmed data wasn't lost**: HeyGen was still processing when app stopped polling

## Root Cause

The video polling timeout in `src/components/video/VideoWizardModal.tsx` (lines 267-330) was hardcoded to 5 minutes:

```typescript
// VideoWizardModal.tsx (BEFORE)
const maxAttempts = 100  // 100 x 3 seconds = 300 seconds = 5 minutes
```

HeyGen's actual processing time varies by video complexity and server load (2-10+ minutes), so the fixed 5-minute limit was too aggressive. The video wasn't lost -- HeyGen was still rendering while the app stopped waiting.

## Solution Applied

### 1. Increased Polling Timeout

Increased `maxAttempts` from 100 to 200 to support videos taking up to 10 minutes:

```typescript
// VideoWizardModal.tsx (AFTER)
const maxAttempts = 200  // 200 x 3 seconds = 600 seconds = ~10 minutes
```

### 2. Added Elapsed Time State Management

Track polling start time in `VideoWizardModal.tsx`:

```typescript
const [pollingStartTime, setPollingStartTime] = useState<number | null>(null)

// When polling begins
setPollingStartTime(Date.now())

// When polling ends (success, failure, timeout, or modal close)
setPollingStartTime(null)
```

### 3. Added Elapsed Timer Display

Implemented timer in `GenerateStep.tsx` to show users how long generation has been running:

```typescript
function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}m ${seconds.toString().padStart(2, '0')}s`
}

// useEffect with 1-second interval updates elapsed display
useEffect(() => {
  if (!polling || !pollingStartTime) {
    setElapsed(0)
    return
  }
  const interval = setInterval(() => {
    setElapsed(Date.now() - pollingStartTime)
  }, 1000)
  return () => clearInterval(interval)
}, [polling, pollingStartTime])
```

### 4. Improved Timeout Error Message

```typescript
// BEFORE
'Timed out after ~5 minutes. Try checking later.'

// AFTER
'Still processing -- HeyGen is taking longer than expected. Your video may still complete. Check the Videos tab in a few minutes.'
```

## Impact

- **User experience**: Clear elapsed time feedback reduces anxiety during long generations
- **Reliability**: 10-minute timeout accommodates real-world HeyGen processing times
- **Data safety**: No videos are lost -- app waits longer before giving up
- **Transparency**: Improved messaging explains that HeyGen is still working, not broken

## Prevention & Best Practices

### Polling Loop Timeout Analysis

When building polling loops for external services, **always calculate the total timeout upfront** and compare it against the service's expected completion time.

**Always document the timeout math** so future maintainers understand the strategy:

```typescript
const MAX_POLLING_ATTEMPTS = 200
const POLLING_INTERVAL_MS = 3000
// 200 attempts x 3s = 600s = ~10 min
// Covers HeyGen's typical 2-10 minute generation window
```

### General Polling Guidelines

1. **Document the timeout math**: Comment should show `maxAttempts x interval = total time`
2. **Use named constants**: Never use magic numbers like `100` or `3000` without explanation
3. **Show elapsed time for waits > 30s**: Reassures users the UI isn't frozen
4. **Write reassuring timeout messages**: Explain what's happening, reassure user, provide next action
5. **Consider "check later" flow**: For very long operations, allow non-blocking navigation

### HeyGen-Specific Knowledge

- **Typical range**: 2-5 minutes for standard avatars with short scripts
- **Upper bound**: 8-10+ minutes for complex avatars, long scripts, or server congestion
- **Error codes**: `INSUFFICIENT_CREDIT` (actionable), `INVALID_REQUEST` (user error), `SERVICE_ERROR` (transient)

### Checklist for Future Polling Implementations

- [ ] Calculate and document total timeout
- [ ] Compare against service SLA/expected duration (target 95th percentile, not 50th)
- [ ] Show elapsed time for waits > 30s
- [ ] Write user-friendly timeout messages
- [ ] Consider "check later" flow for very long operations
- [ ] Handle all terminal states (completed, failed, cancelled, error codes)
- [ ] Add abort signal support for user cancellation
- [ ] Test the timeout path, not just the happy path

## Key Files

- `src/components/video/VideoWizardModal.tsx` -- `pollVideoStatus()` function, polling loop with 200 attempts
- `src/components/video/steps/GenerateStep.tsx` -- Elapsed time display, user-facing messaging

## Related Documentation

- [fire-and-forget-hero-image-generation.md](../architecture-decisions/fire-and-forget-hero-image-generation.md) -- Canonical polling pattern used for background image generation (setTimeout chains, 120s watchdog, ref-based state)
- [ffmpeg-shortest-flag-unreliable-video-duration.md](../runtime-errors/ffmpeg-shortest-flag-unreliable-video-duration.md) -- Video pipeline timing issues (related timing/duration problems)
- [video-studio-monolith-security-refactor.md](../security-issues/video-studio-monolith-security-refactor.md) -- HeyGen integration security hardening, error message propagation
- CLAUDE.md: "n8n Webhooks" section -- Fire-and-forget + progressive polling pattern
- CLAUDE.md: "Video Pipeline (VPS)" section -- Video generation timeouts via fire-and-forget + VPS worker polling
