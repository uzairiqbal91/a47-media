---
title: HeyGen background type validation error - color value sent as video URL
category: integration-issues
severity: high
components:
  - src/components/video/VideoWizardModal.tsx
  - src/app/api/video-generation/heygen/generate-video/route.ts
  - src/types/video.ts
tags:
  - heygen
  - video-generation
  - api-payload
  - type-mismatch
date_resolved: 2026-03-02
symptoms:
  - "400 Bad Request from HeyGen API"
  - "Error: video_inputs.0.background.video is invalid: Value error, not a valid URL: #FFFFFF"
  - "Video generation fails when no background image uploaded"
root_cause_summary: Frontend sent background_type='video' with color hex value instead of 'color' type; API route used wrong field name (url vs value) for HeyGen color backgrounds
related_docs:
  - docs/solutions/logic-errors/heygen-formdata-empty-strings-silent-failure.md
  - docs/solutions/ui-bugs/heygen-polling-false-timeout-error.md
---

# HeyGen Background Type: Color Value Sent as Video URL

## Problem

When a user generated a HeyGen video **without uploading a custom background image**, the API returned a 400 error:

```
POST https://www.a47media.com/api/video-generation/heygen/generate-video 400 (Bad Request)
video_inputs.0.background.video is invalid: Value error, not a valid URL: #FFFFFF
```

Video generation was completely blocked for all users who skipped the optional background upload step.

## Investigation

1. Traced the error message — HeyGen received `#FFFFFF` where it expected a URL
2. Checked `generate-video/route.ts` — the background payload always used the `url` field regardless of type
3. Checked `VideoWizardModal.tsx` — the fallback `background_type` was `'video'` when no background was uploaded
4. Reviewed HeyGen v2 API docs — different background types require different field names

## Root Cause

Two bugs combined:

**Bug A: Wrong fallback type in `VideoWizardModal.tsx` (line 246)**

```typescript
// BEFORE — sends 'video' when there's no background URL
background_type: wizardData.backgroundUrl ? 'image' : 'video',
```

When the user skips background upload, `backgroundUrl` is null, so the code sent `'video'` as the type. It should have sent `'color'`.

**Bug B: Wrong field name in `generate-video/route.ts` (lines 43-48)**

```typescript
// BEFORE — always uses 'url' field for all background types
background: {
  type: body.background_type || 'color',
  url: body.background || '#FFFFFF',  // ← WRONG for color type
  play_style: 'freeze',
  fit: 'cover',
},
```

HeyGen API expects different fields per background type:
- `{ type: 'color', value: '#FFFFFF' }` — uses `value` field
- `{ type: 'image', url: 'https://...', fit: 'cover' }` — uses `url` field
- `{ type: 'video', url: 'https://...', play_style: 'freeze', fit: 'cover' }` — uses `url` field

Combined result: HeyGen received `{ type: "video", url: "#FFFFFF" }` and correctly rejected it.

## Solution

**Fix 1: Correct fallback type (`VideoWizardModal.tsx`)**

```typescript
// AFTER
background_type: wizardData.backgroundUrl ? 'image' : 'color',
```

**Fix 2: Conditional background payload (`generate-video/route.ts`)**

```typescript
// AFTER
background: body.background_type === 'color' || !body.background
  ? { type: 'color', value: body.background || '#FFFFFF' }
  : { type: body.background_type || 'image', url: body.background, play_style: 'freeze', fit: 'cover' },
```

**Fix 3: Add `'color'` to type union (`types/video.ts`)**

```typescript
// BEFORE
background_type: 'image' | 'video'

// AFTER
background_type: 'color' | 'image' | 'video'
```

## Verification

- TypeScript compilation passes with `'color'` in union
- No background upload → payload: `{ type: 'color', value: '#FFFFFF' }`
- With background upload → payload: `{ type: 'image', url: 'https://...', fit: 'cover' }`

## Prevention

- When integrating with external APIs that use **polymorphic payloads** (different shapes per type), document the field mapping in code comments
- Use TypeScript discriminated unions to enforce correct field names at compile time:
  ```typescript
  type HeyGenBackground =
    | { type: 'color'; value: string }
    | { type: 'image'; url: string; fit: string }
    | { type: 'video'; url: string; play_style: string; fit: string }
  ```
- Always unit-test the fallback/default code path — it's the most common source of silent bugs
