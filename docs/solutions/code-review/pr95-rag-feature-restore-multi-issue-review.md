---
title: "RAG Feature Restore — Migration in Poll Loop, Stale Closure, and Cleanup Debt"
date: 2026-03-09
category: code-review
severity: high
tags: [race-condition, stale-closure, dead-code, dependency-hygiene, debug-logging, type-safety, RFC-7231, GET-side-effects, N+1-updates, blob-cleanup]
components: [api/documents, RAG-pipeline, upload-UX, next.config, youtube-route]
root_cause: "Data migration logic placed inside a polled GET endpoint caused race conditions and RFC 7231 violations; React useCallback with empty deps caused stale closures on file drop"
resolution: "Moved blob cleanup to standalone POST endpoint, fixed useCallback dependency chain, removed dead deps and debug logging, added proper types"
pr: "#95"
---

# RAG Feature Restore — Multi-Issue Code Review (PR #95)

## Problem Summary

PR #95 restored the RAG document analysis pipeline after swapping pdf-parse for unpdf, adding Supabase blob cleanup, and improving upload UX. A 7-agent parallel code review surfaced 6 findings (2 P1, 3 P2, 1 P3) — all resolved before merge.

The most critical finding, flagged independently by 4 review agents (Security, Performance, Architecture, Simplicity), was that blob cleanup migration logic had been embedded inside a GET endpoint polled every 3 seconds. This created a race condition where concurrent poll requests triggered redundant N+1 database updates and violated RFC 7231 by producing side effects on a GET request. The second P1 was a stale closure bug: the `handleDrop` callback used `useCallback` with an empty dependency array, meaning dropped files would reference stale state after re-renders.

## Findings

| # | Severity | Finding | File |
|---|----------|---------|------|
| 120 | P1 | Blob cleanup in polled GET endpoint — race condition, N+1 updates | `src/app/api/rag/documents/route.ts` |
| 121 | P1 | `handleDrop` stale closure — empty useCallback deps | `src/components/rag/DocumentUploadZone.tsx` |
| 122 | P2 | Dead cleanup route duplicating inline logic | `src/app/api/rag/documents/cleanup/route.ts` |
| 123 | P2 | `pdf-parse` still in serverExternalPackages after replacement | `next.config.js`, `package.json` |
| 124 | P2 | Debug logging (JSON.stringify payload size) in production | `src/app/api/rag/youtube/analyze/route.ts` |
| 125 | P3 | `Record<string, any>` when proper types existed | `src/app/api/rag/youtube/analyze/route.ts` |

## Root Cause Analysis

### P1-120: Data Migration Inside Polled GET Endpoint

The GET `/api/rag/documents` handler contained `cleanupLegacyBlobs()` — a function that queried all user documents and issued individual UPDATE statements to strip base64 blobs from metadata. This was triggered by a blob-detection query on every GET request:

```typescript
// PROBLEM: Side-effect mutation inside a polled GET handler
const { data: blobCheck } = await supabase
  .from('brand_documents')
  .select('id')
  .not('metadata->image_base64', 'is', null)
  .limit(1)
if (blobCheck && blobCheck.length > 0) {
  await cleanupLegacyBlobs(user.id) // N+1 UPDATEs inside a GET!
}
```

The brand-rag page polled this endpoint every 3 seconds while documents were processing. If cleanup took >3s, a second GET would trigger concurrent cleanup — duplicate writes on the same JSONB metadata without transactions. The `_blobs_cleaned` flag was set but never checked by the detection query, making it useless.

### P1-121: Stale Closure in handleDrop

```typescript
// PROBLEM: Empty deps captures stale handleFileUpload
const handleDrop = useCallback((e: React.DragEvent) => {
  const file = e.dataTransfer.files[0]
  if (file) handleFileUpload(file) // stale reference!
}, []) // <-- empty dependency array
```

`handleFileUpload` → `uploadAndProcess` → `onUploadComplete` (a prop). After parent re-renders, the drop handler still called the original render's `onUploadComplete`.

## Solutions

### Fix 1: Remove Inline Cleanup from GET (P1-120)

Deleted `cleanupLegacyBlobs()` and the blob-detection query from the GET handler entirely (~35 lines). The GET endpoint is now pure read-only — it only strips blobs from the response payload in-memory:

```typescript
// AFTER: Pure read-only GET, strips blobs from response only
export async function GET() {
  const { data: documents } = await supabase
    .from('brand_documents').select('*').eq('user_id', user.id)...

  const cleanDocuments = (documents || []).map(doc => {
    if (doc.metadata && typeof doc.metadata === 'object') {
      const meta = { ...doc.metadata } as Record<string, unknown>
      delete meta.image_base64
      delete meta.embedded_images
      // ... strip nested blobs from response only, no DB writes
      return { ...doc, metadata: meta }
    }
    return doc
  })

  return NextResponse.json({ success: true, documents: cleanDocuments })
}
```

The standalone `POST /api/rag/documents/cleanup` endpoint remains for one-time admin use.

### Fix 2: useCallback Dependency Chain (P1-121)

```typescript
// AFTER: Correct dependency chain
const uploadAndProcess = useCallback(async (...) => {
  // ... calls onUploadComplete
}, [onUploadComplete])

const handleFileUpload = useCallback(async (file: File) => {
  // ... calls uploadAndProcess
}, [uploadAndProcess])

const handleDrop = useCallback((e: React.DragEvent) => {
  // ... calls handleFileUpload
}, [handleFileUpload])
```

Chain: `onUploadComplete` -> `uploadAndProcess` -> `handleFileUpload` -> `handleDrop`. When the prop changes, the entire chain rebuilds with fresh references.

### Fix 3: Remove Dead Dependency (P2-123)

```diff
// next.config.js
- serverExternalPackages: ['pdf-parse', 'jszip', 'mammoth'],
+ serverExternalPackages: ['jszip', 'mammoth'],

// package.json — removed "pdf-parse": "^2.4.5" entirely
```

### Fix 4: Strip Debug Logging (P2-124)

Removed `JSON.stringify(analysisPayload).length` payload size measurement, `.select().single()` verification query, and `hasYtAnalysis` check from YouTube route. Kept only error logging.

### Fix 5: Proper Types (P3-125)

```typescript
// BEFORE
let visualAnalysis: Record<string, any> | null = null
let synthesisResult: Record<string, any> | null = null
async function indexYouTubeForRAG(..., analysis: any, serviceClient: any)

// AFTER
import type { YouTubeVisualAnalysis, YouTubeSynthesis, YouTubeAnalysis } from '@/types/brand-rag'
import type { SupabaseClient } from '@supabase/supabase-js'

let visualAnalysis: YouTubeVisualAnalysis | null = null
let synthesisResult: YouTubeSynthesis | null = null
visualAnalysis = parseAIResponse<YouTubeVisualAnalysis>(visionResponse)
async function indexYouTubeForRAG(..., analysis: YouTubeAnalysis, serviceClient: SupabaseClient)
```

## Prevention Strategies

### GET Endpoints Must Be Read-Only
Never perform write operations (INSERT, UPDATE, DELETE) inside a GET handler, especially one that is polled on a timer. Migrations belong in standalone POST endpoints, background jobs, or SQL scripts.

**Review check:** Search for `.update(`, `.insert(`, `.delete(` inside files that export `GET`.

### React Hook Dependency Discipline
Every `useCallback` must list all referenced variables in its dependency array. Promote `react-hooks/exhaustive-deps` ESLint rule to `"error"`.

**Review check:** Flag any `useCallback` with `[]` deps whose body references functions, state, or props.

### Atomic Dependency Replacement
When replacing a library, remove the old package from `package.json` AND framework config in the same PR.

**Review check:** When a PR adds a new dependency, grep for the functionality it replaces.

### No Debug Logging in Production Routes
Never commit `JSON.stringify` debug statements in API routes. Use structured logging with level control, or gate behind `NODE_ENV === 'development'`.

**Review check:** Search diffs for `console.log` and `JSON.stringify` inside `src/app/api/`.

### Use Existing Types
Never use `Record<string, any>` when a defined interface exists for that data shape. Enable `@typescript-eslint/no-explicit-any` as a warning.

**Review check:** Search diffs for `: any` and `Record<string, any>`, cross-reference with `types/` directory.

## Review Agents Used

7 agents ran in parallel:
- **Security Sentinel** — Auth checks, SSRF, error leakage
- **Performance Oracle** — N+1 updates, polling overhead, memory
- **TypeScript Reviewer** — Type safety, React hooks, code quality
- **Architecture Strategist** — RFC compliance, DRY, abstractions
- **Code Simplicity Reviewer** — Dead code, unnecessary complexity
- **Learnings Researcher** — Past solutions from docs/solutions/
- **Agent-Native Reviewer** — API parity (12/12 actions accessible)

## Related Documentation

- [`docs/solutions/architecture-decisions/rag-brand-knowledge-restore-code-review-multi-issue.md`](../architecture-decisions/rag-brand-knowledge-restore-code-review-multi-issue.md) — PR #92 RAG review (8 issues)
- [`docs/solutions/security-issues/brand-knowledge-rag-code-review-fixes.md`](../security-issues/brand-knowledge-rag-code-review-fixes.md) — PR #48 RAG security review
- [`docs/solutions/logic-errors/use-callback-stale-closure-video-autosave-failure.md`](../logic-errors/use-callback-stale-closure-video-autosave-failure.md) — Prior stale closure bug (same pattern)
- [`docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md`](../architecture-decisions/fire-and-forget-hero-image-generation.md) — Serverless async pattern
- [`docs/solutions/code-review/multi-agent-review-fork-pr-security-hardening.md`](multi-agent-review-fork-pr-security-hardening.md) — PR #93 multi-agent review
