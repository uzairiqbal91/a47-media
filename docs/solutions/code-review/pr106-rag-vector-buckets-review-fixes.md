---
title: "PR #106 RAG Vector Buckets Migration — Code Review Fixes"
category: code-review
date: 2026-03-12
tags: [rag, vector-store, type-safety, dry, performance, chunking, supabase]
pr: 106
severity: p1
modules: [src/lib/rag, src/app/api/rag, src/types/brand-rag]
---

# PR #106: RAG Vector Buckets Migration — Code Review Fixes

## Problem

PR #106 ("Route all RAG retrieval through Supabase Vector Buckets") migrated RAG retrieval from direct Supabase RPC calls to Vector Buckets API and added smart analysis chunking with section-type metadata. A 6-agent code review (security, performance, architecture, TypeScript, simplicity, learnings) found 13 issues: 3 P1, 6 P2, 4 P3.

## Key Findings

### P1 — Critical (Blocked Merge)

1. **Type safety regression to `any`**: `buildAnalysisChunks()` in `analysis-chunks.ts` changed params from typed interfaces (`DocumentSynthesis`, `DocumentVisualAnalysis`) to bare `any` with eslint-disable. The correct union types already existed in `src/types/brand-rag.ts` (`SocialPostVisualAnalysis`).

2. **~90 lines of duplicated code**: `SECTION_TYPE_MAP`, `extractSectionType()`, and the smart chunking loop were copy-pasted identically into both `analyze/route.ts` and `process/route.ts`, despite `analysis-chunks.ts` existing as the shared module.

3. **`getVectorIndex()` made 2 API calls per operation**: `createBucket` + `createIndex` called on every store/search/list/delete — no caching. At 50 concurrent users, 100 wasted API calls returning "already exists".

### P2 — Important

4. Unbounded `stype` fallback from regex (no length cap or character restriction)
5. Source prefix (`[Source: file.pdf]`) prepended to chunk content wasted embedding tokens — metadata already carries `fname`/`ftype`
6. Dynamic `await import()` for `deleteDocumentVectors` instead of static import
7. `(doc as any).chunk_count` unnecessary cast
8. `[key: string]: any` index signature on Chunk metadata interface
9. No documentation for abbreviated metadata keys (`ctype`, `stype`, `fname`)

## Root Cause

The PR was a feature restoration from a branch (`fix/rag-feature-restore`) that extended `buildAnalysisChunks` to handle social media visual analysis fields. Rather than creating a union type for the new `SocialPostVisualAnalysis` shape, the author used `any` as a shortcut. The smart chunking logic was added inline in both route files rather than in the existing shared module. The vector index initialization had no caching because it was written for correctness-first without performance consideration.

## Solution

### 1. Restored type safety with union types

```typescript
// Before (analysis-chunks.ts)
export function buildAnalysisChunks(
  fileName: string,
  synthesis: any,          // eslint-disable
  visualAnalysis: any      // eslint-disable
)

// After
export function buildAnalysisChunks(
  fileName: string,
  synthesis: DocumentSynthesis | null,
  visualAnalysis: DocumentVisualAnalysis | SocialPostVisualAnalysis | null
)
```

Extended `DocumentSynthesis.brand_elements` with `music_and_sound` and `verbal_identity` fields, and `content_structure` as `string | Record<string, unknown>` to match actual AI response shapes.

### 2. Extracted shared utilities into `analysis-chunks.ts`

Created `smartChunkAnalysisTexts()`, exported `SECTION_TYPE_MAP` and `extractSectionType()`. Both route files reduced their chunking blocks to single function calls:

```typescript
const allChunks = smartChunkAnalysisTexts(analysisChunks, doc.file_name)
```

Net: ~90 lines removed from routes, ~35 added to shared module.

### 3. Cached `getVectorIndex()` with lazy singleton

```typescript
let indexPromise: ReturnType<typeof initVectorIndex> | null = null

async function getVectorIndex() {
  if (!indexPromise) {
    indexPromise = initVectorIndex().catch(err => {
      indexPromise = null  // Reset on failure so next call retries
      throw err
    })
  }
  return indexPromise
}
```

### 4. Additional fixes

- Bounded `stype` fallback: sanitized to `[a-z0-9_]`, capped at 50 chars
- Removed source prefix from chunk content (metadata already carries fname/ftype)
- Static import for `deleteDocumentVectors`
- Exported `Chunk` interface from `chunker.ts`, removed `[key: string]: any`
- Added metadata schema documentation in `vector-store.ts` header
- Added `&apos;` to `escapeXml` for XML spec completeness
- Removed debug logging from `storeChunkVectors`
- Added truncation warning when chunk content exceeds 4000 chars

## Files Changed

- `src/types/brand-rag.ts` — Extended `DocumentSynthesis` type
- `src/lib/rag/analysis-chunks.ts` — Restored types, added shared utilities
- `src/lib/rag/chunker.ts` — Exported `Chunk`, removed index signature and source prefix
- `src/lib/rag/vector-store.ts` — Cached index, typed metadata, docs, truncation warning
- `src/lib/rag/brand-context.ts` — `escapeXml` fix, typeof guard for stype
- `src/app/api/rag/documents/analyze/route.ts` — Use shared utilities, fix cast
- `src/app/api/rag/process/route.ts` — Use shared utilities, static import
- Net: -20 lines

## Prevention

- **When adding `any` to bypass type errors**: Always check if a union type or interface extension solves it first. The types in `src/types/brand-rag.ts` already had `SocialPostVisualAnalysis` defined.
- **When writing logic in two route files**: Check if a shared module exists in `src/lib/rag/`. The `analysis-chunks.ts` file was created specifically for this purpose in PR #92.
- **Known pattern**: PR #92 previously flagged the same duplication issue and extracted `buildAnalysisChunks()`. This PR re-introduced the pattern. See `docs/solutions/architecture-decisions/rag-brand-knowledge-restore-code-review-multi-issue.md`.

## Verification

- `tsc --noEmit` passes (clean compile)
- `next build` succeeds
- Browser tests pass on all authenticated pages (Dashboard, Brand Knowledge, Content Wizard, Brand Kit, House Lens, Library, AI Videos)
- Brand Knowledge "View Analysis" modal renders correctly with existing indexed documents
