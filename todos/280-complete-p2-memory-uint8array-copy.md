---
name: Uint8Array copy doubles peak memory in downloadAndReupload
description: new Uint8Array(buffer) creates unnecessary copy — pass buffer directly to Supabase
type: code-review
status: pending
priority: p2
issue_id: "280"
tags: [code-review, performance, memory, pr-121]
dependencies: []
---

## Problem Statement

In `downloadAndReupload()` (route.ts:99), `new Uint8Array(buffer)` creates a copy of the ArrayBuffer. For 4 parallel 2K images (~3-8MB each), peak memory doubles from ~16-32MB to ~32-64MB. Also, `createServiceClient()` is called per image instead of passing the shared one.

## Findings

- **Source**: Performance Oracle
- **File**: `src/app/api/ai-images/route.ts:90-99,94`
- `arrayBuffer()` returns an ArrayBuffer, then `new Uint8Array(buffer)` copies it
- Supabase storage accepts ArrayBuffer directly
- `createServiceClient()` on line 94 is called per image — the POST handler already creates one at line 225

## Acceptance Criteria

- [ ] Pass `buffer` directly to Supabase upload (or use `Buffer.from(buffer)` which shares memory)
- [ ] Pass shared `serviceClient` as parameter to `downloadAndReupload` instead of creating per call
