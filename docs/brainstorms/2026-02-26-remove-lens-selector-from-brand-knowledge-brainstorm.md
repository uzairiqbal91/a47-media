---
title: Remove Lens Selector from Brand Knowledge Page
type: refactor
date: 2026-02-26
---

# Remove Lens Selector from Brand Knowledge Page

## What We're Building

Remove the House Lens dropdown selector from the Brand Knowledge page and make all features on the page purely document-driven. Brand documents are uploaded at the user level (not lens level), so the lens selector is a conceptual mismatch.

## Why This Approach

- **Brand documents are user-scoped**: The RAG system stores documents per `user_id`, not per lens. The lens selector creates a false impression that documents are lens-specific.
- **Simpler mental model**: The Brand Knowledge page should be about documents and what the AI learned from them — not about lens selection.
- **Self-contained page**: The page becomes fully independent, driven only by uploaded content.

## Key Decisions

1. **Remove lens selector dropdown entirely** — no lens UI on the Brand Knowledge page
2. **Brand News Discovery ("What's Trending for You")** — switch from lens-driven search queries to document-driven. Extract topics/themes from brand documents (via RAG or synthesis) to generate search queries instead of reading from lens data.
3. **Brand Synthesis** — purely document-driven. Remove the optional `lens_id` parameter from the synthesis API route. Synthesis is based only on uploaded brand documents.
4. **No silent lens fallback** — the lens is completely removed from this page's data flow.

## Scope of Changes

### Remove
- Lens selector dropdown from `brand-rag/page.tsx`
- `lensId` prop from `BrandNewsDiscovery` component
- `lensId` prop from `BrandSynthesisPanel` component
- Lens fetch logic (`/api/lens/list`) from the brand-rag page
- `LENS_STORAGE_KEY` localStorage persistence
- `lens_id` parameter from `POST /api/rag/synthesis`

### Modify
- `POST /api/search/brand` — currently requires a lens to generate search queries. Needs to work with brand documents only:
  - Fetch RAG chunks for the user (broad query)
  - Extract topics/themes from the chunks
  - Use those topics to generate search queries (instead of reading from lens)
- `BrandNewsDiscovery` — remove `lensId` prop, update API call to not send `lens_id`
- `BrandSynthesisPanel` — remove `lensId` prop, update API call

### Keep
- The lens system itself is unchanged (used in wizard Steps 2-6, automations, etc.)
- The brand search API route still exists — just changes its input source

## Open Questions

None — all key decisions resolved.
