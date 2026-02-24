# Library Page Overhaul Brainstorm

**Date**: February 24, 2026
**Status**: Draft
**Scope**: My Library page — filters, analytics tab, card redesign, consolidation

---

## What We're Building

A significantly improved Library page that serves as the single home for all generated content. Three main improvements:

1. **Smart filters** — Format category, specific format, and House Lens filters on the Generated tab
2. **Analytics tab** — New third tab with simple usage statistics (format breakdown, generation trends, top lenses) using Recharts
3. **Content thumbnails** — Visual previews on Generated tab cards (hero images, carousel first slides, video thumbnails)
4. **Page consolidation** — Library absorbs the standalone History page's role; `/dashboard/history` list page is removed (detail page at `/dashboard/history/[id]` stays)

---

## Why This Approach

The Library page is currently text-search-only with no visual previews and no way to filter by format or lens. Users generating dozens of content pieces have no efficient way to find past work. Adding focused filters (without overloading with secondary filters) keeps the interface clean while solving the core findability problem.

A Simple Analytics tab fills a gap — the app has zero analytics anywhere despite rich data in `runs`, `content_outputs`, and `credit_transactions`. Recharts provides clean, customizable charts without over-engineering.

Consolidating the duplicate History list page into Library eliminates confusion about where to find content.

---

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Consolidate History into Library | Yes | Eliminate duplicate pages; Library becomes single source of truth |
| Primary filters | Format category + Specific format + House Lens | Core dimensions users care about; keeps it minimal |
| Secondary filters (date, category, automation) | Skipped | Keep UI clean; format + lens covers main use cases |
| Sorting | Newest first only | Simple and predictable; no toggle needed |
| Analytics level | Simple tab (3-4 chart cards) | Enough to be useful without over-engineering |
| Chart library | Recharts | Popular, good React/shadcn integration |
| Analytics content | Format breakdown, generation trend over time, top lenses used | The most actionable insights from available data |
| Card thumbnails | Yes, visual previews | Hero images for text, first slide for carousels, video thumbnails, audio icon |
| View modes | Grid only | Thumbnails look best in grid; simpler to maintain |
| Saved tab changes | None planned | Focus improvements on Generated tab and new Analytics tab |

---

## Scope

### In Scope
- Filter bar on Generated tab (format category, specific format, House Lens dropdowns)
- Text search (already exists, keep it)
- New "Analytics" tab with 3-4 stat/chart cards using Recharts
- Content thumbnail previews on Generated tab cards
- Remove `/dashboard/history/page.tsx` (list page only)
- Keep `/dashboard/history/[id]/page.tsx` (detail page)
- "Load More" pagination (keep existing pattern)

### Out of Scope
- Saved tab redesign
- Date range filtering
- List/table view toggle
- Full analytics dashboard
- Batch actions (delete, export)
- Content preview modals from the grid

---

## Analytics Tab — Proposed Cards

1. **Format Breakdown** — Donut or bar chart showing runs by format category (Video, Audio, Text, Graphic) with counts
2. **Generation Over Time** — Line or area chart showing runs per week/month over the last 3 months
3. **Top Lenses** — Horizontal bar chart showing most-used House Lenses
4. **Summary Stats Row** — Total generated, most-used format, last generation date (simple stat cards above charts)

---

## Open Questions

None — all key decisions resolved through discussion.

---

## Next Steps

Proceed to `/workflows:plan` for implementation planning.
