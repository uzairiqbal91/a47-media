---
title: "Brand Knowledge Synthesis — AI-Generated Brand Profile Summary"
category: architecture-decisions
tags: [brand-knowledge, rag, pgvector, synthesis, publishers, jsonb, openrouter, brand-rag, ui-feature]
module: Brand Knowledge RAG (Phase 4)
symptom: |
  Users uploaded brand documents (PDFs, URLs) to the Brand Knowledge page. Documents were
  chunked, embedded, and stored in pgvector, but users had no visibility into what the AI
  had actually learned. The only proof of brand knowledge working was through generated
  content (Phase 2). Users needed a direct answer to: "What does the AI know about my brand?"
root_cause: |
  No synthesis/visualization layer existed between the RAG storage system (embeddings,
  pgvector, search_brand_knowledge RPC) and the user-facing Brand Knowledge page. Embeddings
  are opaque — users cannot read vector representations. A structured summarization step
  was needed to bridge RAG storage and human comprehension.
date_resolved: "2026-02-26"
---

# Brand Knowledge Synthesis — AI-Generated Brand Profile Summary

## Problem

Users uploaded brand documents to the Brand Knowledge page where they were chunked, embedded, and stored in pgvector. However, there was no way for users to see what the AI had learned from these documents. The RAG system was working (Phase 2 proved this by injecting brand context into content generation), but users had no direct evidence — brand knowledge was invisible until content was generated.

Users asked "what does the AI know about my brand?" and there was no answer.

## Solution

### 1. Database Schema

Added `brand_synthesis JSONB` column to `publishers` table for server-side storage:

```sql
-- supabase/migrations/20260226_add_brand_synthesis_to_publishers.sql
ALTER TABLE publishers ADD COLUMN IF NOT EXISTS brand_synthesis JSONB;
```

Server-side storage (not localStorage) ensures persistence across devices and sessions.

### 2. AI Synthesis Prompt

Added `BRAND_SYNTHESIS_SYSTEM_PROMPT` to `src/lib/ai/search-prompts.ts`. The prompt instructs Claude to analyze uploaded brand documents and produce structured JSON with 8 sections:

- `brand_identity` — summary, industry, positioning
- `voice_and_tone` — characteristics, sample phrases, dos/donts
- `key_themes` — 3-7 core topics
- `target_audience` — description, segments
- `values_and_principles` — core values
- `content_guidelines` — formats, style notes, topics to cover/avoid
- `gaps` — missing brand elements not covered by documents
- `document_coverage` — assessment of document comprehensiveness

Key prompt constraint: "Base EVERY field on evidence from provided documents — never invent brand attributes." Empty arrays and "Not found in documents" used for missing data.

### 3. API Route (`/api/rag/synthesis`)

**GET** — returns cached synthesis from `publishers.brand_synthesis` (instant, no re-computation).

**POST** — regenerates synthesis:
1. Auth check (`supabase.auth.getUser()`)
2. Fetch RAG chunks via `search_brand_knowledge` RPC with **broader matching** (20 chunks, 0.15 threshold) vs content generation's tighter parameters (8 chunks, 0.30 threshold)
3. Optionally fetch lens data if `lens_id` provided (enriches synthesis with brand voice context)
4. Build prompt with document sections + lens markdown, capped at **8000 chars**
5. Call Claude via `callOpenRouter()` (temperature 0.3, maxTokens 2048)
6. Parse JSON response with `parseAIResponse()` + fallback regex extraction
7. Store in `publishers.brand_synthesis` with metadata (`generated_at`, `document_count`, `lens_used`)

### 4. UI Component (`BrandSynthesisPanel`)

Three-state component:

| State | Condition | Rendering |
|-------|-----------|-----------|
| Hidden | `hasDocuments === false` | Returns `null` |
| Empty | No synthesis in DB | CTA card with "Generate Summary" button |
| Full | Synthesis exists | Structured profile with all sections + "Regenerate" button |

Each section rendered via `SynthesisSection` sub-component with icon + title. Arrays rendered as `Tag` pills. `hasContent()` utility filters empty/placeholder arrays to prevent UI clutter.

### 5. Page Integration

Panel placed on `brand-rag/page.tsx` between DocumentLibrary and BrandNewsDiscovery. Receives `lensId` (page-level state) and `hasDocuments` (derived from `completedDocs.length > 0`).

## Key Design Decisions

1. **Server-side JSONB storage** over localStorage — persists across devices/sessions, enables future caching/invalidation strategies.

2. **Broader RAG matching for synthesis** (20 chunks @ 0.15 threshold) vs content generation (8 chunks @ 0.30 threshold) — synthesis needs comprehensive coverage of all brand aspects, while content generation needs focused, high-relevance chunks.

3. **8000-char document cap** — prevents prompt bloat while allowing room for lens context and instructions. Gracefully truncates with "[... additional documents truncated]" marker.

4. **Structured JSON output** (not markdown) — enables rich UI rendering with icons, tags, and section-level display. Also enables future features like export, comparison, or dashboard cards.

5. **Evidence-based prompt design** — temperature 0.3 + explicit instruction to never invent attributes + empty arrays for missing data. Prevents the AI from hallucinating brand characteristics.

6. **On-demand generation** — synthesis generated only when user clicks "Generate Summary", not automatically on document upload. This avoids unnecessary API calls and gives users control.

## Prevention Strategies

### 1. Stale Synthesis After New Uploads

Currently, synthesis is not automatically invalidated when new documents are uploaded. The user must click "Regenerate" manually.

**If this becomes a UX issue**: Add a `synthesis_stale` flag that flips when documents are added/removed. Show a "Your brand profile may be outdated" banner with a one-click regenerate button.

### 2. Prompt Bloat with Large Document Sets

The 8000-char cap handles this, but if users upload 50+ documents, the first 8000 chars may only cover a few documents. Consider: weight chunks by document diversity (ensure each document contributes at least one chunk) rather than pure similarity ranking.

### 3. Race Conditions on Regenerate

The current implementation doesn't prevent double-clicks — two POST requests could fire simultaneously. The `generating` state disables the button in the UI, which is sufficient for single-user scenarios. No server-side deduplication needed unless synthesis becomes expensive.

### 4. Publisher Row Must Exist

The UPDATE query on `publishers` assumes the row exists (it does — created on signup). If this ever changes, the synthesis route would fail silently. The GET fallback returns `null` gracefully.

## Related Documentation

- **RAG integration (Phases 0-3)**: `docs/solutions/integration-issues/rag-vector-db-disconnected-from-content-generation.md`
- **Brand Knowledge security review**: `docs/solutions/security-issues/brand-knowledge-rag-code-review-fixes.md`
- **Auth consistency**: `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md`
- **Brand Knowledge nav fix**: `docs/solutions/ui-bugs/brand-knowledge-page-missing-from-navigation.md`
- **Plan**: `docs/plans/2026-02-25-feat-brand-knowledge-rag-integration-and-topic-creation-plan.md` (Phase 4)
- **PR #57**: Brand Knowledge Synthesis panel

## Files Changed

| File | Change |
|------|--------|
| `supabase/migrations/20260226_add_brand_synthesis_to_publishers.sql` | NEW — adds `brand_synthesis JSONB` column |
| `src/lib/ai/search-prompts.ts` | Added `BRAND_SYNTHESIS_SYSTEM_PROMPT` |
| `src/lib/ai/index.ts` | Added barrel export |
| `src/app/api/rag/synthesis/route.ts` | NEW — GET (cached) + POST (regenerate) |
| `src/components/rag/BrandSynthesisPanel.tsx` | NEW — 3-state synthesis display component |
| `src/app/dashboard/brand-rag/page.tsx` | Added BrandSynthesisPanel between library and trending news |
