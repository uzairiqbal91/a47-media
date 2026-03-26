---
date: 2026-03-26
title: "Analyze Video API: Client-Side Frame Capture for Vercel Serverless"
category: integration-issues
component: ai-videos
tags: [gemini-flash, openrouter, vercel-serverless, ffmpeg, client-side-processing]
severity: high
status: resolved
---

# Analyze Video API: Client-Side Frame Capture

## Problem

`POST /api/ai-videos/analyze-video` returned 500 (Internal Server Error) on every call.

## Root Cause Chain

1. **Original code** used native `ffprobe`/`ffmpeg` via `child_process.execFile()` to extract keyframes server-side
2. **Vercel serverless** doesn't have ffprobe/ffmpeg binaries → ENOENT failure
3. **First fix attempt**: Pass video URL directly to Gemini Flash via OpenRouter's `image_url` field
4. **OpenRouter rejected it**: `400 - Unsupported image format for URL... Supported formats: PNG, JPEG, WebP, GIF` — OpenRouter does not support video URLs even though Gemini natively does
5. **Final fix**: Capture frames client-side using HTML5 `<video>` + `<canvas>`, send base64 JPEGs to the API

## Solution

### Client (`useRefinementChat.tsx`)

Added `captureFrames()` function:
- Creates offscreen `<video>` element with `crossOrigin='anonymous'`
- Seeks to 3-4 timestamps (25%/40%/60%/80% of duration)
- Draws each frame to `<canvas>`, exports as JPEG base64 (quality 0.8)
- Sends `frames[]` array alongside `video_url` in the POST body

### Server (`analyze-video/route.ts`)

- Accepts optional `frames[]` (base64 string array) from client
- If frames provided: uses them directly (no ffmpeg needed)
- If no frames: falls back to server-side `extractKeyframes()` (works locally, not on Vercel)
- Passes frames to Gemini Flash via `callOpenRouterVision()` as `image_url` with base64 data URIs

## Key Learnings

- **OpenRouter `image_url` only supports static images** (PNG, JPEG, WebP, GIF) — not video URLs, even for Gemini models that natively support video
- **Vercel serverless has no ffmpeg** — never rely on native binaries in API routes
- **Client-side canvas extraction** is fast (~1-2s for a 10s video) and works with CORS-enabled video sources (Supabase public buckets)

## Files Modified

- `src/app/api/ai-videos/analyze-video/route.ts`
- `src/components/ai-videos/useRefinementChat.tsx`

## Prevention

- Always check third-party API format support before assuming feature parity with underlying model
- Avoid native binary dependencies (`ffmpeg`, `ffprobe`) in serverless API routes
- Prefer client-side media processing when possible — browsers have excellent video/canvas APIs
