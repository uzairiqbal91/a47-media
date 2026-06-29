---
title: "Story Studio R2V renders fail with InvalidParameter — oversized raw PNG references (and three wrong theories before the right one)"
category: integration-issues
date: 2026-06-29
tags: [story-studio, video, dashscope, happyhorse, invalidparameter, bucket-bridge, reference-image, sharp, forensics, retry, debugging]
components:
  - src/lib/story-studio/bucket-bridge.ts
  - src/lib/ai/dashscope-video-provider.ts
  - src/components/story-studio/Step6Shots.tsx
  - src/lib/story-studio/submit-shot-render.ts
related_features: [story-studio, ai-videos]
symptom: "Story Studio shots intermittently fail to render — HappyHorse/Wan R2V on DashScope returns a cryptic InvalidParameter (mapped to 'Invalid generation settings'); some shots render fine, others fail, and a failed re-render hides an already-good clip"
root_cause: "The bucket bridge silently shipped oversized RAW PNG references (4MB+) when sharp threw under concurrent-render memory pressure; DashScope rejects oversized cross-region reference fetches with InvalidParameter. The failure looked transient because it depended on memory pressure at copy time, not on the shot itself."
related_docs:
  - docs/solutions/integration-issues/story-studio-video-url-cdn-expiry-resync.md
  - docs/solutions/integration-issues/dashscope-video-url-ssrf-csp-dual-allowlist.md
  - docs/solutions/integration-issues/wan27-multi-provider-hardening-14-review-issues-2026-04-06.md
  - docs/solutions/integration-issues/happyhorse-1-0-video-models-ai-video-integration.md
  - docs/solutions/integration-issues/dashscope-failed-reupload-retry-recovery.md
---

# Story Studio R2V renders fail with `InvalidParameter` — oversized raw PNG references

## Symptom

Story Studio shots rendered intermittently. With HappyHorse/Wan R2V on DashScope:

- Some shots completed; others failed with a cryptic `InvalidParameter` (surfaced to the
  user as "Invalid generation settings").
- The same shot could fail once and succeed on a manual re-render — it *looked* transient.
- When a re-render of an already-completed shot failed, Step 6 dropped back to the keyframe
  + a red error, **hiding a perfectly good prior clip** (the video was still in storage,
  HTTP 200, but the UI only showed video for `video_status === 'completed'`).

## The debugging journey — three wrong theories before the right one

This is the durable lesson of the writeup: **don't assert a root cause from the render row
alone — prove it with forensic evidence.** It took three passes.

### ❌ Theory 1 — "stuck `processing` image-gen rows are starving the renders"
There were `ai_image_generations` rows stuck in `processing`. But on inspection
(`storage.objects` + the row `user_id`), they belonged to **another user** (`uzair@a47.ae`),
throttled by the per-user image-concurrency cap (`MAX_USER_CONCURRENT_IMAGES=4`) — not Ken's
renders at all. Falsified.

### ❌ Theory 2 — "the motion board filename clobbers the reference"
Plausible: the motion board was bridged under a shared/derived name and could overwrite a
ref. Falsified by experiment — bridging the motion board under a **unique** name
(`motion-board-${shot.id}.png`) and re-rendering still failed. So the name collision wasn't it.

### ✅ Theory 3 (correct) — the bridge shipped oversized RAW PNG references
The decisive evidence was **`storage.objects` metadata** (mimetype + size), NOT the render
row. Every failed render had **≥1 reference object that was a multi-MB `image/png`** in the
`ai_videos` uploads path; every successful render had only small downscaled `image/jpeg`
refs. The correlation was clean: **100% of failures had ≥1 oversized-png ref; 0% of
successes did.**

Root cause: `bucket-bridge.ts` downscales + JPEG-compresses each source keyframe/ref (source
PNGs are 2.5K, 4–7MB each). `sharp` can throw **transiently** under concurrent-render memory
pressure on those large PNGs (it processes them fine in isolation). The old code caught the
throw and **silently fell back to shipping the raw original bytes** — a 4MB+ PNG. DashScope's
cross-region fetch then rejected the oversized payload with `InvalidParameter`. The
intermittency was a memory-pressure artifact at *copy* time, which is why it tracked
concurrency, not the shot.

## The fix

### 1. Bridge — never ship an oversized raw reference (`bucket-bridge.ts`)
- Retry `sharp` up to 3× with `{ failOn: 'none', limitInputPixels: false }` before giving up.
- Only fall back to the raw original when it is already provider-safe-small
  (`MAX_RAW_FALLBACK_BYTES = 1_500_000`); otherwise **throw a `BridgeError`** so a credit-free
  retry can succeed instead of submitting a doomed render.

```ts
const original = Buffer.from(await file.arrayBuffer())
let body: Buffer | null = null
for (let attempt = 0; attempt < 3 && !body; attempt++) {
  try {
    body = await sharp(original, { failOn: 'none', limitInputPixels: false })
      .resize(BRIDGE_MAX_DIM, BRIDGE_MAX_DIM, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: BRIDGE_JPEG_QUALITY })
      .toBuffer()
  } catch (e) {
    console.error(`[story-studio] bridge downscale attempt ${attempt + 1}/3 failed:`, e)
  }
}
if (!body) {
  if (original.length <= MAX_RAW_FALLBACK_BYTES) { body = original /* small enough */ }
  else { throw new BridgeError('Could not prepare a reference image for rendering — please retry') }
}
```

**Verified:** post-fix, 100% of failures had ≥1 oversized-png ref and 0% of successes did;
renders complete.

### 2. Reliability follow-up — retry transient `InvalidParameter` (`dashscope-video-provider.ts`)
With the bridge now guaranteeing provider-safe refs, a residual `InvalidParameter` on submit
is almost always DashScope's **flaky cross-region FETCH** of the ref images (the same shot
succeeds on retry), not a genuinely bad option. So let it ride the existing exponential
backoff instead of failing the render outright. Moderation and copyright stay hard fails:

```ts
// Genuine rejections — never retry: content moderation + copyright/IP.
if (errorCode === 'DataInspectionFailed' || errorCode === 'IPInfringementSuspect') {
  throw lastError
}
// InvalidParameter is most often DashScope's flaky cross-region fetch of the
// reference images (transient) — let it retry with the backoff above.
if (errorCode !== 'InvalidParameter' && !isRetryableStatus(res.status)) {
  throw lastError
}
```

### 3. Reliability follow-up — don't hide a good clip behind a failed re-render (`Step6Shots.tsx`)
The server never clears `story_shots.video_url` on failure, so a failed re-render still has the
previous good clip's URL. Step 6 now shows that clip with a muted note instead of dropping to
the keyframe + error. A first-render failure (no prior URL) is unchanged.

```tsx
// A FAILED re-render keeps the previous good clip (server never clears video_url),
// so show it rather than hiding a working video behind the failure.
const failedKeptVideo = shot.video_status === 'failed' && !!mediaUrl
const showVideo = !!mediaUrl && (shot.video_status === 'completed' || failedKeptVideo)
// …in render: failedKeptVideo → amber "Re-render failed — showing your previous render."
```

## Not the same as `InputImageSensitiveContentDetected`
Seedance's separate `InputImageSensitiveContentDetected.PrivacyInformation` is **provider
real-person moderation** of a photorealistic keyframe — that is the model rejecting a likeness,
not our bridge. The fix there is to switch model/visual style, not to touch the bridge.

## Prevention

- **Forensic-first debugging.** When a provider error is cryptic and intermittent, inspect the
  actual artifact the provider received (`storage.objects` mimetype + byte size), not just the
  application row. The size/mimetype of the bridged ref was the single decisive signal here;
  three plausible theories died against it.
- **A silent fallback is a landmine.** The raw-PNG fallback "succeeded" at the copy step and
  failed invisibly downstream at the provider. Fallbacks that change the payload shape/size must
  be bounded by the *downstream* contract (here: provider-safe ref size), and must fail loudly
  (throw → retryable) when they can't meet it.
- **Distinguish transient from terminal at the provider boundary.** Retry transient fetch
  failures (`InvalidParameter` here) on backoff; never retry moderation/copyright
  (`DataInspectionFailed` / `IPInfringementSuspect`) — they will fail identically every time and
  just burn time + tokens.
- **Never let a recoverable failure destroy good state in the UI.** A failed re-render must not
  hide an existing good render; key the display off "do we have a playable URL?", not solely off
  the latest status.

## Verification
- `npx tsc --noEmit -p tsconfig.json` — clean.
- `npx vitest run` — 1088 pass / 0 fail.
- Correlation check on live `storage.objects`: 100% of failures had ≥1 oversized-png ref;
  0% of successes did. Post-fix renders complete.
