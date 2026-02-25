---
title: "refactor: Remove Lens Selector from Brand Knowledge Page"
type: refactor
status: completed
date: 2026-02-26
origin: docs/brainstorms/2026-02-26-remove-lens-selector-from-brand-knowledge-brainstorm.md
---

# Remove Lens Selector from Brand Knowledge Page

## Overview

Remove the House Lens dropdown from the Brand Knowledge page. Make all features on the page purely document-driven. Brand documents are stored per `user_id` (not per lens), so the lens selector is a conceptual mismatch. (see brainstorm: docs/brainstorms/2026-02-26-remove-lens-selector-from-brand-knowledge-brainstorm.md)

## Problem Statement

The Brand Knowledge page currently has a lens dropdown that controls two features:
1. **Brand News Discovery** — uses lens topics/audience to generate news search queries
2. **Brand Synthesis** — optionally enriches synthesis with lens data

This creates a false impression that brand documents are lens-specific. The page should be self-contained, driven only by uploaded brand documents.

## Proposed Solution

### Phase 1: Refactor Brand Search API (`/api/search/brand`)

This is the **critical path** — the route currently requires a lens and returns 404 without one.

**Current flow**: Fetch lens → extract topics from lens → generate search queries → Grok search

**New flow**: Fetch RAG chunks → extract topics from brand documents → generate search queries → Grok search

- [x] **`src/app/api/search/brand/route.ts`**: Remove lens fetching logic (lines 57-98). Replace with:
  1. Fetch brand document chunks via `search_brand_knowledge` RPC (broad query, ~10 chunks, 0.20 threshold)
  2. Extract topic keywords from chunk content (first 500 chars of each, concatenated)
  3. Pass extracted topics + optional `brandContext` to `GENERATE_BRAND_QUERIES_PROMPT`
  4. Remove `lens_id` from request body destructuring
  5. Remove `lensMarkdown` from query generation input
  6. Remove `lens_name` from response (replace with static "Your Brand" or similar)
  7. Keep the rest of the route unchanged (Grok search, dedup, scoring)

**Error case**: If user has **no brand documents AND no lens**, the route should return 400 with "Upload brand documents first to discover trending news."

### Phase 2: Remove Lens Props from Components

- [x] **`src/components/rag/BrandNewsDiscovery.tsx`**:
  - Remove `lensId` prop from `BrandNewsDiscoveryProps` interface
  - Remove `lensId` from `runSearch()` body (`body.lens_id = lensId`)
  - Remove `lensName` state and its UI display (Sparkles icon + lens name)
  - Remove lens-based cache invalidation (`prevLensId` ref, lens change effect)
  - Remove `lensId` from `CachedData` interface and `loadCache`/`saveCache` functions
  - Update subtitle text from "News and conversations that match your brand" (no lens name)

- [x] **`src/components/rag/BrandSynthesisPanel.tsx`**:
  - Remove `lensId` prop from `BrandSynthesisPanelProps` interface
  - Remove `lens_id` from `handleGenerate()` fetch body

### Phase 3: Remove Lens State from Page

- [x] **`src/app/dashboard/brand-rag/page.tsx`**:
  - Remove `LENS_STORAGE_KEY` constant
  - Remove `lenses` state and `selectedLensId` state
  - Remove `fetchLenses` effect (the `/api/lens/list` call)
  - Remove `handleLensChange` callback
  - Remove lens dropdown UI (Select component, lines 123-138)
  - Remove Select/SelectContent/SelectItem/SelectTrigger/SelectValue imports
  - Remove `LensOption` interface
  - Update `BrandNewsDiscovery` usage: remove `lensId` prop
  - Update `BrandSynthesisPanel` usage: remove `lensId` prop

### Phase 4: Clean Up Synthesis API

- [x] **`src/app/api/rag/synthesis/route.ts`**:
  - Remove `lens_id` from request body parsing
  - Remove lens fetching block (lines ~100-122)
  - Remove `lensMarkdown` from synthesis input
  - Set `lens_used: false` in metadata (or remove the field)

## Acceptance Criteria

- [x] Brand Knowledge page has no lens dropdown
- [x] "What's Trending for You" works using brand documents only (no lens required)
- [x] Brand Synthesis generates from documents only (no lens enrichment)
- [x] Page works for users who have brand documents but no lens
- [x] Page shows appropriate error/empty state if user has no brand documents
- [x] `npm run build` passes cleanly
- [x] No orphaned lens-related state, props, or imports

## Sources

- **Origin brainstorm:** [docs/brainstorms/2026-02-26-remove-lens-selector-from-brand-knowledge-brainstorm.md](docs/brainstorms/2026-02-26-remove-lens-selector-from-brand-knowledge-brainstorm.md) — Key decisions: remove lens entirely, use brand documents for trending news, purely document-driven synthesis
- **Related solution:** `docs/solutions/integration-issues/rag-vector-db-disconnected-from-content-generation.md` (Phase 0-3 RAG integration)
- **Related solution:** `docs/solutions/architecture-decisions/brand-knowledge-synthesis-panel.md` (Phase 4 synthesis)
- **PR #57**: Brand Knowledge Synthesis panel (just created, will be modified)
