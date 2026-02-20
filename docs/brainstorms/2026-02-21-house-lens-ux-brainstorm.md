# House Lens UX Improvement Brainstorm

**Date**: February 21, 2026
**Status**: Draft
**Scope**: House Lens home page + creation wizard right panel (both Q&A and Samples paths)

---

## What We're Building

A redesign of the House Lens experience focused on two areas:

### 1. Interactive Right Panel During Creation

Transform the right panel (currently a static checklist) into a dynamic, engaging progress display:

- **Section cards** appear in real-time as users fill in each section of the wizard
- Each card shows the **section name + 2-3 compact keyword tag chips** extracted from user input
- Tags extracted **client-side in real-time** (debounced) as the user types — no AI calls during creation
- **Click to expand** any card to see the full content entered for that section
- **Stagger cascade animation**: chips within each card animate in one by one (left to right), creating a "building itself" feeling
- Cards stack vertically on the right panel, building up a visual representation of the lens identity

### 2. Informative Home Page Lens Cards

Replace the current minimal lens cards (DNA icon + name + 3-line preview) with richer cards:

- Show **section highlight tags** for each of the 6 lens sections (e.g. "Tone: Professional", "Audience: Tech executives", "Voice: Bold & direct")
- **Hybrid tag source**: direct input for structured fields (tone selection), AI-extracted summaries for free-text fields (brand voice, audience, perspective)
- AI-polished tags generated once at lens finalization and stored in `json_payload`
- Client-side fallback extraction for existing lenses without stored tags
- **Simplified page**: shrink or remove the large navy hero card ("Your Brand DNA") to give more space to the lens cards themselves

---

## Why This Approach

### Section-by-section cards over a single live preview
- A live preview of the final home page card would be underwhelming (it's just name + text)
- Individual section cards create a satisfying "building up" feeling as the user progresses
- Each card gives immediate visual feedback that their input was captured
- The same design language can be used on both the creation panel and the home page

### Compact tag chips over full excerpts
- Full excerpts would just mirror the left panel — redundant
- Tags are scannable and communicate the essence of each section instantly
- Works well at card-level on the home page where space is limited

### Hybrid tag extraction over pure AI
- Client-side during creation = instant, no latency, no cost
- AI-polished at finalization = clean, consistent tags for the home page
- Best of both worlds

### Stagger cascade over simpler animations
- Most engaging option — creates the impression of the lens assembling itself
- Draws attention to new content without being jarring
- Matches the "building" metaphor of creating a lens piece by piece

---

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Right panel content | Section-by-section cards with tag chips | More engaging than a single preview; creates "building" feeling |
| Card detail level | Compact tag chips (2-3 per section) | Scannable, not redundant with left panel |
| Tag extraction timing | Real-time client-side during creation, AI at finalization | Fast + polished |
| Card interactivity | Click to expand full content | Review without leaving current step |
| Animation style | Stagger cascade (chips animate in one by one) | Most engaging, matches "building" metaphor |
| Home page cards | Section highlight tags per lens | Know what a lens is about at a glance |
| Hero card | Shrink or remove | Give space back to the lens cards themselves |
| Scope | Both Q&A and Samples wizards | Consistent experience across both creation paths |
| Tag storage | In `json_payload` alongside lens data | No new DB columns needed |
| Existing lenses | One-time AI backfill | Consistent tag quality across all lenses |
| Hero card | Show only when zero lenses | Onboarding for new users, more space for returning users |

---

## Scope Boundaries

### In Scope
- Right panel redesign for Q&A wizard (6-step)
- Right panel redesign for Samples wizard (3-step)
- Home page lens card redesign with section highlights
- Home page simplification (hero card reduction)
- Client-side keyword extraction utility for real-time tags
- AI tag extraction added to lens generation prompts
- Tag storage in existing `json_payload` JSONB column
- Framer Motion stagger cascade animations

### Out of Scope
- Lens detail page (`/dashboard/lens/[id]`) — no changes
- Lens edit page (`/dashboard/lens/[id]/edit`) — no changes
- New database tables or columns
- Changes to AI lens generation quality/prompts (beyond adding tag extraction)
- Mobile layout for the right panel (already hidden on mobile, stays that way)
- Usage stats or analytics on lens cards

---

## Resolved Questions

1. **Existing lenses migration**: One-time AI backfill to generate tags for all existing lenses. Ensures consistent tag quality across old and new lenses.

2. **Hero card treatment**: Show only when the user has zero lenses (onboarding). Hide once they have at least one lens. Maximizes card space for returning users while keeping onboarding guidance for new users.
