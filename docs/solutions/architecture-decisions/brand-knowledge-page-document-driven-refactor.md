---
title: "Brand Knowledge Page: Remove Lens Selector, Make Purely Document-Driven"
category: architecture-decisions
tags: [rag, brand-knowledge, lens-system, supabase, ui-refactoring, document-storage, scope-mismatch]
module: Brand Knowledge RAG (/dashboard/brand-rag)
symptom: |
  Brand Knowledge page had a House Lens dropdown selector that controlled both Brand News
  Discovery and Brand Synthesis features. This created a false UI impression that brand
  documents were lens-specific. The `/api/search/brand` route required a lens and returned
  404 without one — blocking users who had documents but no lens.
root_cause: |
  Conceptual mismatch between lens selection (which scopes content generation and narrative
  framework) and document storage (which is user-scoped, not lens-scoped). The lens dropdown
  was cargo-culted from the content wizard architecture but had no semantic meaning for RAG
  operations. Brand documents are stored in Supabase with user_id as the sole organizational
  key, making lens_id a spurious parameter in /api/search/brand and /api/rag/synthesis routes.
date_resolved: "2026-02-26"
---

# Brand Knowledge Page: Remove Lens Selector, Make Purely Document-Driven

## Problem

The Brand Knowledge page (`/dashboard/brand-rag`) displayed a House Lens dropdown selector that controlled both Brand News Discovery and Brand Synthesis. Brand documents are stored per `user_id` (not per lens), making the selector a conceptual mismatch that created a false impression documents were lens-specific.

Key symptoms:

1. **API gate on wrong dependency**: `/api/search/brand` required a lens and returned 404 "No House Lens found" — users with documents but no lens were completely blocked from trending news
2. **Mixed concerns**: Brand Synthesis optionally enriched responses with lens data, conflating document synthesis with content generation context
3. **Unnecessary complexity**: The page maintained localStorage persistence (`LENS_STORAGE_KEY`), a `fetchLenses` effect, lens change handlers, and lens-based cache invalidation — all for a selector that shouldn't exist
4. **Error messaging mismatch**: 404 "No House Lens found" was technically correct but misleading — the real prerequisite was documents, not lens selection

## Root Cause

The original design assumed brand knowledge was lens-adjacent because both features live on the same platform. However:

- **Brand documents** are stored per `publisher_id` (user-level) in the `brand_knowledge_chunks` table
- **House Lens** is also stored per `publisher_id` but scopes content generation (wizard Steps 2-6, automations)
- The lens has no foreign key relationship to brand documents — they are independent systems
- The brand search API extracted topics from lens fields (`topics_covered`, `target_audience`, `editorial_perspective`) when it should have been extracting them from the RAG chunks themselves

## Solution

### Phase 1: Brand Search API (`/api/search/brand/route.ts`)

Removed all lens fetching logic. The API now fetches RAG chunks directly via `search_brand_knowledge` RPC:

```typescript
// BEFORE: Lens-dependent — required lens, returned 404 without one
const { lens_id, topic } = await request.json()
const { data: lenses } = await supabase
  .from('lenses')
  .select(`id, name, lens_versions!inner (json_payload)`)
  .eq('publisher_id', user.id)
  .eq('lens_versions.is_current', true)
// ... extract topics from lensData.topics_covered, lensData.target_audience
const queryGenInput = `## House Lens (Brand Identity)\n\n${lensMarkdown}`

// AFTER: Document-driven — uses brand docs directly
const { topic } = await request.json()
const queryEmbedding = await generateEmbedding(
  'brand identity topics audience industry values content strategy'
)
const { data: ragResults } = await serviceClient.rpc('search_brand_knowledge', {
  query_embedding: JSON.stringify(queryEmbedding),
  match_user_id: user.id,
  match_count: 10,
  match_threshold: 0.15,
})
const queryGenInput = `## Brand Knowledge Documents\n\n${brandContext}`
```

Error case changed from 404 to 400 with actionable message: "No brand documents found. Upload brand documents first to discover trending news."

### Phase 2: Component Cleanup

**BrandNewsDiscovery.tsx** — stripped all lens awareness:
- Removed `lensId` prop, `BrandNewsDiscoveryProps` interface (component now takes no props)
- Removed `lensName` state, `Sparkles` import, lens name UI display
- Removed `prevLensId` ref and lens change effect (cache invalidation on lens switch)
- Removed `lensId` from `CachedData` interface, `loadCache()`, `saveCache()`
- Removed `lens_id` from fetch body in `runSearch()`

**BrandSynthesisPanel.tsx** — removed lens from synthesis:
- Removed `lensId` from `BrandSynthesisPanelProps` (only `hasDocuments` remains)
- Changed `handleGenerate()` fetch body from `{ lens_id: lensId }` to `{}`
- Removed `lens_used` from `BrandSynthesis` interface

### Phase 3: Page State (`brand-rag/page.tsx`)

Removed all lens infrastructure:
- `LENS_STORAGE_KEY` constant and localStorage persistence
- `lenses` state, `selectedLensId` state, `LensOption` interface
- `fetchLenses` effect (the `/api/lens/list` call on mount)
- `handleLensChange` callback
- Lens dropdown UI (Select, SelectContent, SelectItem, SelectTrigger, SelectValue imports)
- `lensId` prop from `<BrandNewsDiscovery>` and `<BrandSynthesisPanel>` usage

### Phase 4: Synthesis API (`/api/rag/synthesis/route.ts`)

- Removed `lens_id` from request body parsing (POST handler now takes no body)
- Removed lens fetching block (Supabase query to `lenses` + `lens_versions` tables)
- Removed `lensMarkdown` from synthesis input (purely document context)
- Removed `lens_used` metadata field from synthesis output
- Removed `lensDataToMarkdown`, `LensData`, `LensVersionRow`, `NextRequest` imports

## Key Design Decisions

1. **Complete removal, not optional**: The lens could have been made optional (silent fallback). Instead, it was removed entirely to avoid a conceptual mismatch where some users see a dropdown and others don't, and to prevent the scope confusion from persisting.

2. **Broader RAG matching for search queries**: The brand search now uses threshold 0.15 (vs 0.30 for content generation) and a generic embedding query (`'brand identity topics audience...'`) to pull diverse brand chunks for topic extraction.

3. **Lens system unchanged elsewhere**: The House Lens is still used in wizard Steps 2-6, automations, and content generation. Only the Brand Knowledge page decoupled from it.

## Prevention Strategies

### 1. Scope Audit Before Adding Selectors

Before adding a dropdown/filter to any page, document:
- **Data scope**: What dimension is this data keyed on? (user, lens, template)
- **UI scope**: What does the selector imply to the user?
- **Mismatch check**: Do they align?

### 2. The "Required Selector Without Owner" Anti-Pattern

**Red flag**: An API requires a parameter, but the underlying data doesn't depend on it.

Questions to ask:
- "Is this selector fundamentally required to fetch the data?"
- "Would the feature still work correctly if the selector were removed?"
- If yes to question 2 → don't make it required.

### 3. Error Messages Must Match Actual Prerequisites

```
❌ "No House Lens found" (the gate is wrong — user needs documents, not a lens)
✅ "No brand documents found. Upload documents first." (matches the actual prerequisite)
```

### 4. Scope-First API Design

Let auth provide the scope. Let URL parameters provide optional filters.

```typescript
// ❌ Anti-pattern: UI selector convenience drives API design
// POST /api/brand-search  body: { lens_id: required, query }

// ✅ Pattern: Auth context provides scope, filters are optional
// POST /api/brand-search  body: { query }
// user_id from auth → brand documents → topic extraction → search
```

## Related Documentation

- **[RAG Vector DB Integration](docs/solutions/integration-issues/rag-vector-db-disconnected-from-content-generation.md)** — Phases 0-3 RAG foundation, `search_brand_knowledge` RPC
- **[Brand Knowledge Synthesis Panel](docs/solutions/architecture-decisions/brand-knowledge-synthesis-panel.md)** — Phase 4 synthesis (modified by this refactor)
- **[Brand Knowledge RAG Security Fixes](docs/solutions/security-issues/brand-knowledge-rag-code-review-fixes.md)** — PR #48 security review
- **[Brand Knowledge Nav Fix](docs/solutions/ui-bugs/brand-knowledge-page-missing-from-navigation.md)** — Prior navigation fix
- **Origin brainstorm**: [docs/brainstorms/2026-02-26-remove-lens-selector-from-brand-knowledge-brainstorm.md](docs/brainstorms/2026-02-26-remove-lens-selector-from-brand-knowledge-brainstorm.md)
- **Plan**: [docs/plans/2026-02-26-refactor-remove-lens-selector-from-brand-knowledge-plan.md](docs/plans/2026-02-26-refactor-remove-lens-selector-from-brand-knowledge-plan.md)
- **PR #57**: Brand Knowledge Synthesis + lens removal refactor

## Files Changed

| File | Change |
|------|--------|
| `src/app/api/search/brand/route.ts` | Rewritten — removed lens fetching, uses RAG chunks directly |
| `src/app/api/rag/synthesis/route.ts` | Removed lens_id param, lens fetch block, lensMarkdown |
| `src/components/rag/BrandNewsDiscovery.tsx` | Removed lensId prop, lens cache, lens UI display |
| `src/components/rag/BrandSynthesisPanel.tsx` | Removed lensId prop, lens_used field |
| `src/app/dashboard/brand-rag/page.tsx` | Removed lens dropdown, Select imports, localStorage, fetchLenses |

**Net impact**: -193 lines (257 removed, 64 added) across 5 files.
