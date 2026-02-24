---
title: "Brand Knowledge RAG System - Code Review Security & Reliability Fixes"
date: 2026-02-24
category: security-issues
severity: critical
modules:
  - RAG API Routes (process, upload, query)
  - Brand Search Route
  - RAG Extractors
  - RAG Embeddings
  - RAG UI Components
  - Database Migrations
  - DashboardNav
tags:
  - code-review
  - security
  - ssrf
  - fire-and-forget
  - vercel-serverless
  - type-safety
  - design-system
  - rag
  - input-validation
  - migration-hygiene
symptoms:
  - "Document processing silently fails on Vercel production (fire-and-forget killed after response)"
  - "SSRF: internal IP ranges and cloud metadata endpoints accessible via URL extraction"
  - "Large file uploads could exhaust serverless memory"
  - "Extensive `any` usage prevents compile-time error detection"
  - "UI renders with glassmorphism instead of semantic design tokens"
  - "Destructive migration deletes all existing data on re-run"
root_cause: "Rapid prototyping shortcuts — fire-and-forget incompatible with serverless, no URL validation, no server-side limits, loose types, incremental migrations not squashed"
resolution: "Comprehensive code review with 6 specialized agents, all findings fixed before merge"
prevention: "Code review checklist for API routes, SSRF validation utility, TypeScript strict mode, design token enforcement"
pr_number: 48
related_issues:
  - "docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md"
  - "docs/solutions/security-issues/multi-agent-code-review-wizard-overhaul.md"
  - "docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md"
  - "docs/solutions/architecture-decisions/library-page-overhaul-filters-thumbnails-analytics.md"
---

# Brand Knowledge RAG System - Code Review Security & Reliability Fixes

## Problem Statement

PR #48 introduced a Brand Knowledge RAG system (upload documents, extract text, chunk, embed with pgvector, vector similarity search, auto-discover trending news). The review found **8 categories of critical issues** that would have caused silent failures in production, exposed internal infrastructure, and violated the project's design system.

All issues were fixed on the PR branch before merging to main.

## Root Cause Analysis

These issues existed because the RAG feature was built as a rapid prototype with common shortcuts:

1. **Vercel serverless model mismatch**: Document processing (extract -> chunk -> embed -> store) takes 10-60s, far exceeding typical response windows. The original code used a fire-and-forget `.catch()` pattern that fails silently on Vercel because the function terminates after the response is sent.

2. **No URL validation**: Upload and extraction routes accepted arbitrary URLs and fetched them server-side without validating the destination. Could probe internal infrastructure (169.254.x.x metadata endpoints, localhost services, private RFC 1918 ranges).

3. **Missing server-side validation**: File sizes only checked client-side. Query parameters passed directly to database RPC without bounds. Document IDs not format-validated.

4. **Accumulated dead code**: An entire UI component (`RAGQueryPanel.tsx`) was commented out but still imported. Two database tables (`brand_memory`, `rag_query_logs`) were created but never used.

5. **Loose typing**: `any` used extensively across API routes and library functions, preventing compile-time error detection.

6. **Migration sprawl**: Two separate migrations (initial setup with wrong vector dimensions, then a destructive fix that deletes all data). Since the feature hadn't shipped, these should have been squashed.

7. **Design system drift**: New components used glassmorphism (`bg-white/60 backdrop-blur-sm`) and hardcoded `text-neutral-*` colors instead of the project's semantic tokens established in the Feb 2026 redesign.

## Investigation Steps

Six specialized review agents were run in parallel:

- **security-sentinel**: Found SSRF vulnerability, missing file size limits, no UUID validation
- **performance-oracle**: Flagged unbounded query parameters, large batch sizes
- **kieran-typescript-reviewer**: Identified extensive `any` usage across 6+ files
- **architecture-strategist**: Found fire-and-forget pattern incompatible with Vercel
- **code-simplicity-reviewer**: Flagged dead code (RAGQueryPanel, unused tables/types)
- **data-integrity-guardian**: Found destructive migration, missing storage bucket + RLS

## Working Solution

### 1. Vercel Fire-and-Forget Fix

**Problem**: Long-running document processing killed by Vercel's serverless timeout.

**Pattern**: Use Next.js `after()` API to keep execution alive after the HTTP response.

```typescript
// src/app/api/rag/process/route.ts
import { after } from 'next/server'

export async function POST(request: NextRequest) {
  // ... auth + validate + fetch document ...

  // Mark as processing BEFORE responding
  await supabase.from('brand_documents')
    .update({ status: 'processing', error_message: null })
    .eq('id', document_id)

  // Schedule background work — runs AFTER response is sent
  after(async () => {
    try {
      await processDocument(doc as ProcessableDocument, user.id)
    } catch (err) {
      try {
        const serviceClient = await createServiceClient()
        await serviceClient.from('brand_documents').update({
          status: 'failed',
          error_message: err instanceof Error ? err.message : 'Processing failed',
        }).eq('id', document_id)
      } catch (updateErr) {
        console.error('Failed to mark document as failed:', updateErr)
      }
    }
  })

  // Return immediately with 202 Accepted
  return NextResponse.json({ success: true, status: 'processing' }, { status: 202 })
}
```

The `processDocument` function also cleans up partial chunks before starting, so retries are idempotent:

```typescript
async function processDocument(doc: ProcessableDocument, userId: string) {
  const serviceClient = await createServiceClient()
  // Clean up any partial chunks from a previous failed attempt
  await serviceClient.from('document_chunks').delete().eq('document_id', doc.id)
  // ... extract -> chunk -> embed -> store ...
}
```

### 2. SSRF Protection

**Problem**: User-supplied URLs could target internal infrastructure.

**Pattern**: `validateExternalURL()` guard applied at upload route and extraction layer.

```typescript
// Shared in extractors.ts and upload/route.ts
function validateExternalURL(url: string): void {
  const parsed = new URL(url)
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP and HTTPS URLs are supported')
  }
  const hostname = parsed.hostname.toLowerCase()
  const blockedPatterns = [
    /^localhost$/, /^127\./, /^10\./, /^172\.(1[6-9]|2\d|3[01])\./,
    /^192\.168\./, /^169\.254\./, /^\[::1\]$/, /^0\./, /^metadata\.google\./,
  ]
  if (blockedPatterns.some(p => p.test(hostname))) {
    throw new Error('Internal or private URLs are not allowed')
  }
}
```

URL extraction also streams with a 5MB size limit to prevent memory exhaustion:

```typescript
const MAX_URL_BODY_SIZE = 5 * 1024 * 1024
let totalSize = 0
while (true) {
  const { done, value } = await reader.read()
  if (done) break
  totalSize += value.length
  if (totalSize > MAX_URL_BODY_SIZE) {
    reader.cancel()
    throw new Error('URL response exceeds maximum allowed size (5 MB)')
  }
  chunks.push(value)
}
```

### 3. Input Validation

**Pattern**: Validate and clamp all user inputs at the API boundary.

```typescript
// UUID format validation (process route)
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
if (!document_id || !UUID_REGEX.test(document_id)) {
  return NextResponse.json({ error: 'Invalid document_id' }, { status: 400 })
}

// Query length + parameter clamping (query route)
if (query.length > 2000) {
  return NextResponse.json({ error: 'Query too long (max 2000 characters)' }, { status: 400 })
}
const safeMatchCount = Math.max(1, Math.min(match_count, 20))
const safeThreshold = Math.max(0.1, Math.min(match_threshold, 1.0))

// Server-side file size (upload route)
const MAX_FILE_SIZE = 10 * 1024 * 1024
if (file.size > MAX_FILE_SIZE) {
  return NextResponse.json({ error: `File too large. Maximum size is 10 MB.` }, { status: 413 })
}
```

### 4. Dead Code Removal

- Deleted `src/components/rag/RAGQueryPanel.tsx` (entirely commented out, rendered nothing)
- Removed `brand_memory` and `rag_query_logs` tables from migration (never used)
- Removed dead types from `brand-rag.ts`: `BrandMemory`, `RAGQueryLog`, `ChunkMetadata`
- Removed unused imports (`Cpu` icon, `RAGQueryPanel` import) from page
- Removed redundant `setTimeout(fetchDocuments, 3000)` after upload

### 5. Type Safety

Replaced all `any` with proper typed interfaces:

```typescript
// Raw Grok response (fields may be missing)
interface GrokSearchArticle {
  title?: string; summary?: string; executive_summary?: string;
  url?: string; source_name?: string; published_date?: string;
  relevance_score?: number
}

// Validated output (all fields guaranteed with defaults)
interface BrandSearchResult {
  title: string; summary: string; executive_summary: string;
  url: string; source_name: string; published_date: string;
  relevance_score: number
}

// Embedding response item
interface EmbeddingResponseItem {
  index: number; embedding: number[]; object: string
}
```

Changed all `Record<string, any>` to `Record<string, unknown>` across types and interfaces.

### 6. Migration Consolidation

Squashed two migration files into one at `supabase/migrations/2026-02-19-brand-rag-setup.sql`:

- Tables with correct `vector(1536)` dimensions from the start
- HNSW index with `vector_cosine_ops`
- Full RLS policies on `brand_documents` and `document_chunks`
- `search_brand_knowledge()` RPC function
- Storage bucket creation (was commented out) with folder-scoped RLS:

```sql
INSERT INTO storage.buckets (id, name, public)
VALUES ('brand-documents', 'brand-documents', false)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Users can upload to own folder"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'brand-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
```

### 7. Design Token Alignment

Replaced all hardcoded colors with semantic tokens across 4 files:

| Before (hardcoded) | After (semantic token) |
|---|---|
| `bg-white/60 backdrop-blur-sm` | `bg-card` |
| `text-neutral-900` | `text-foreground` |
| `text-neutral-500` | `text-muted-foreground` |
| `border-neutral-200`, `border-white/80` | `border` |
| `bg-neutral-50` | `bg-muted` |
| `text-a47-red` (brand accent) | `text-primary` |
| `bg-a47-red` (brand buttons) | `bg-primary` |
| `bg-red-50 text-red-700` (errors) | `bg-destructive/5 text-destructive` |

## Prevention Strategies

### Code Review Checklist for API Routes

- [ ] Async operations that outlive response use `after()` from `next/server` (not `.catch()`)
- [ ] All user-supplied URLs validated with `validateExternalURL()` before fetching
- [ ] File sizes validated server-side (not just client-side)
- [ ] Query parameters bounded with `Math.max()/Math.min()` clamping
- [ ] UUIDs validated with regex before database queries
- [ ] No `any` types — use proper interfaces or `unknown`
- [ ] No commented-out code or unused imports
- [ ] All UI components use semantic design tokens (no raw colors)
- [ ] Migrations are idempotent, non-destructive, and include RLS
- [ ] Storage buckets have folder-scoped RLS policies

### Key Patterns

**Vercel serverless**: Always use `after()` for background tasks. Return 202 Accepted. Mark resource as "processing" before firing async work. Double-wrap error handling (catch in callback + catch on status update).

**SSRF defense**: Create shared `validateExternalURL()` and import everywhere URLs are fetched. Block: localhost, 127.*, 10.*, 172.16-31.*, 192.168.*, 169.254.*, [::1], 0.*, metadata.google.*.

**Input validation**: Validate at API boundary. Clamp numerics. Limit string lengths. Sanitize filenames (`replace(/[^a-zA-Z0-9._-]/g, '_')`). Use type guards before use.

**Design tokens**: Never use `text-neutral-*`, `bg-white/*`, `backdrop-blur-*`. Always use `bg-card`, `text-foreground`, `text-muted-foreground`, `border`, `bg-primary`, `text-primary-foreground`.

### Automated Checks That Would Catch These

- `@typescript-eslint/no-explicit-any`: Catches all `any` usage
- `noImplicitAny` in tsconfig: Prevents loose function params
- Custom lint rule flagging bare `fetch()` without SSRF validation
- Custom lint rule flagging `text-neutral-*` and `bg-white/` patterns
- Pre-commit `tsc --noEmit` to catch type errors
- CI migration lint: flag `DELETE FROM` and `DROP` without `WHERE`

## Related Documentation

- [Fire-and-forget hero image generation](../architecture-decisions/fire-and-forget-hero-image-generation.md) — Same async pattern, different solution (`after()` vs webhook)
- [Multi-agent code review: wizard overhaul](./multi-agent-code-review-wizard-overhaul.md) — Similar comprehensive review structure
- [Inconsistent error sanitization and auth guards](./inconsistent-error-sanitization-and-auth-guards.md) — Error handling and auth patterns
- [Library page overhaul](../architecture-decisions/library-page-overhaul-filters-thumbnails-analytics.md) — Type-safe Supabase joins, AbortController patterns

## Files Changed

| File | Change |
|---|---|
| `src/app/api/rag/process/route.ts` | Fire-and-forget -> `after()`, typed interfaces, UUID validation |
| `src/app/api/rag/upload/route.ts` | SSRF protection, file size limit, filename sanitization |
| `src/app/api/rag/query/route.ts` | Query validation, parameter clamping, removed dead table insert |
| `src/app/api/search/brand/route.ts` | Typed interfaces, topic sanitization, import LensData |
| `src/lib/rag/extractors.ts` | SSRF protection, streaming size limit, typed YouTube transcript |
| `src/lib/rag/embeddings.ts` | Typed EmbeddingResponseItem, generic error messages |
| `src/types/brand-rag.ts` | Removed dead types, `Record<string, unknown>` |
| `src/app/dashboard/brand-rag/page.tsx` | Removed dead imports, design tokens |
| `src/components/rag/BrandNewsDiscovery.tsx` | Design tokens |
| `src/components/rag/DocumentLibrary.tsx` | Design tokens |
| `src/components/rag/DocumentUploadZone.tsx` | Design tokens, updated file size hint |
| `src/components/rag/RAGQueryPanel.tsx` | **Deleted** (dead code) |
| `supabase/migrations/2026-02-19-brand-rag-setup.sql` | Squashed, added bucket + RLS |
| `supabase/migrations/2026-02-19-fix-vector-dimensions.sql` | **Deleted** (squashed) |
| `src/components/dashboard/DashboardNav.tsx` | Merge conflict resolved (kept both nav items) |
