---
title: "feat: House Lens UX Improvement"
type: feat
status: active
date: 2026-02-21
brainstorm: docs/brainstorms/2026-02-21-house-lens-ux-brainstorm.md
---

# feat: House Lens UX Improvement

## Overview

Redesign the House Lens creation experience and home page to be more interactive, informative, and engaging. The right panel during creation transforms from a static checklist into a dynamic section-by-section card display with real-time keyword tag chips. The home page lens cards gain section highlight tags so users can identify lens content at a glance without clicking in.

## Problem Statement / Motivation

**Right panel is redundant**: The current right panel during lens creation shows a simple checklist (filled/empty circles) and a progress bar. It's purely decorative — users ignore it because it doesn't add information beyond what the left panel already shows.

**Home page cards are opaque**: Lens cards show only the name, date, and a 3-line preview from the first non-empty section. Users can't tell what a lens covers (tone, audience, topics) without clicking into each one.

**Creation lacks engagement**: The wizard flow is functional but utilitarian. There's no visual payoff as users progress through steps — the right panel doesn't reward their effort with meaningful feedback.

## Proposed Solution

### Phase 1: Foundation — Tag Extraction & Storage

Build the core tag extraction utilities and extend the data model.

#### 1.1 Tag Schema in `json_payload`

Add a `section_tags` key to the existing `json_payload` JSONB. No new database columns needed.

```typescript
// New type to add alongside existing LensData
interface LensSectionTags {
  section_tags: {
    brand_voice: string[]      // 2-3 tags, e.g. ["Authoritative", "Empathetic"]
    target_audience: string[]   // e.g. ["Tech executives", "Startup founders"]
    topics_covered: string[]    // e.g. ["AI regulation", "Data privacy"]
    tone_style: string[]        // e.g. ["Professional", "Direct"]
    editorial_perspective: string[] // e.g. ["Industry insider", "Critical analysis"]
    content_goals: string[]     // e.g. ["Thought leadership", "Lead generation"]
  }
}
```

**Tag constraints**: Max 30 characters per tag, max 3 tags per section, short descriptive phrases (not full sentences).

**Files to modify**:
- `src/components/lens/StructuredLensEditor.tsx` — extend `LensData` type or add a companion type
- `src/lib/lens/lens-parser.ts` — no changes needed (tags are metadata, not markdown sections)

#### 1.2 Client-Side Tag Extraction Utility

Create a pure, isomorphic function that extracts keyword tags from text input. This function runs:
- In real-time during creation (debounced, client-side)
- As a server-side fallback for older lenses without stored AI tags on the home page

```
New file: src/lib/lens/extract-tags.ts
```

**Algorithm**: Simple stop-word removal + noun phrase extraction. Returns top 2-3 distinctive phrases, truncated to 30 chars. Exact implementation left to coding phase.

**Special handling for structured fields**:
- `tone` (from Q&A wizard radio grid): Use the selected tone label directly as the single tag (e.g. "Professional & Authoritative")
- `topics`: May already be list-like — split on commas/newlines if present

**Debounce**: 500ms delay for real-time extraction during creation.

#### 1.3 AI Tag Generation Prompt

Add tag extraction to the existing lens generation flow. At finalization ("Approve & Finish"), make a lightweight AI call to produce polished tags.

**Approach**: Add a new prompt (in `src/lib/ai/lens-prompts.ts`) that accepts the 6 finalized lens section texts and returns structured JSON tags.

**Synchronous during save**: The AI call is small (6 short text blocks in, 18 tags out) and should take 1-2 seconds. Include tag generation as part of the save flow — generate tags, then save the lens with tags already in `json_payload`. This is simpler and more reliable than async (the wizard redirects after save, so async `fetch()` from the client would be unreliable). If the tag call fails, save the lens without tags — client-side fallback handles display on the home page.

**Model**: Use Claude Sonnet 4.5 (same as lens generation). The input is small so cost is minimal.

**API route**:
```
New file: src/app/api/lens/generate-tags/route.ts
```

**Files to modify**:
- `src/lib/ai/lens-prompts.ts` — add `TAG_EXTRACTION_PROMPT`
- `src/components/lens/LensQAWizard.tsx` — `handleMarkDefinitive()` calls tag generation before save, includes tags in `json_payload`
- `src/components/lens/LensSamplesWizard.tsx` — same
- `src/components/lens/LensEditor.tsx` — regenerate tags when saving a new definitive version

---

### Phase 2: Right Panel Redesign — Q&A Wizard

Replace the current `LensPreviewHub` / `LensBuildingCard` / `GeneratingCard` / `LensCompleteCard` with new interactive section card components.

#### 2.1 Section Card Component

```
New file: src/components/lens/LensSectionCard.tsx
```

A reusable card that represents one lens section on the right panel:

**Collapsed state** (default):
- Section icon (reuse existing `stepIcons` map: Dna, MessageSquare, Users, Target, Compass, Eye)
- Section title (e.g. "Brand Voice")
- 2-3 tag chips displayed inline, animating in with stagger cascade
- Subtle expand affordance (chevron or "..." indicator)

**Expanded state** (on click):
- Same header as collapsed
- Full content the user typed, displayed in readable text on the navy background
- Collapse button

**Visual style**: Navy-on-navy cards (`bg-white/5 border border-white/10 rounded-xl`). Tag chips use `bg-white/10 text-white/80` with subtle border. Expanded content in `text-white/70`.

**Accessibility**:
- `role="button"` with `aria-expanded` on the collapsed/expanded toggle
- `aria-label` describing the section
- Keyboard: Enter/Space to toggle
- Tag chips: `role="list"` container with `role="listitem"` for each chip
- `prefers-reduced-motion`: skip stagger animation, show tags instantly

#### 2.2 Stagger Cascade Animation

```
Add to: src/lib/animations.ts
```

New animation variants for the stagger cascade:

```typescript
export const tagStagger = {
  container: {
    animate: { transition: { staggerChildren: 0.075 } }
  },
  chip: {
    initial: { opacity: 0, scale: 0.8, x: -8 },
    animate: { opacity: 1, scale: 1, x: 0, transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } }
  }
}
```

- 75ms stagger between chips
- 200ms per chip entrance
- Same ease curve as existing `panelSwap`
- Respects `prefers-reduced-motion` — instant appearance with no animation

#### 2.3 Right Panel Orchestrator

```
Modify: src/components/lens/LensQAWizard.tsx — replace LensPreviewHub and sub-components
```

**New behavior by wizard state**:

| State | Right Panel Content |
|-------|-------------------|
| Steps 1-5 (building) | Stacked section cards for all completed sections. Active step's card updates in real-time. Incomplete steps show nothing. |
| Step 6 (pre-generation) | All completed section cards visible + overall progress indicator |
| Step 6 (generating) | All section cards remain visible at top. Generating spinner card appears below. |
| Step 6 (generated) | All section cards visible. "Ready for Review" success card below. |

**Card appearance logic**: A section card appears when its corresponding form field meets the minimum threshold:
- `lensName`: any non-empty string
- `brandVoice`: > 20 characters
- `audience`: > 20 characters
- `topics`: > 10 characters
- `tone`: any selection made
- `perspective`: > 20 characters
- `contentGoals`: > 20 characters

This reuses the existing `filledSections` logic.

**Tag state management**: Extract tags in a separate `useMemo` or `useCallback` (debounced), NOT inside the wizard's `renderStepContent` callback. This prevents the entire wizard from re-rendering on tag updates.

```typescript
// New hook or utility
const sectionTags = useDebouncedTags(formData, 500) // returns Record<string, string[]>
```

#### 2.4 Q&A Step-to-Section Mapping

| Wizard Step | Form Field(s) | Section Card Title | Tag Source |
|-------------|--------------|-------------------|-----------|
| 1. Identity & Naming | `lensName` | "Identity" | Name itself (displayed as card title, no chips needed) |
| 2. Brand Voice | `brandVoice` | "Brand Voice" | Client-side extraction from text |
| 3. Target Audience | `audience` | "Target Audience" | Client-side extraction from text |
| 4. Topics & Tone | `topics` + `tone` | "Topics & Tone" | Topics: client-side extraction. Tone: selected label as chip |
| 5. Editorial Perspective | `perspective` + `contentGoals` | "Perspective & Goals" | Client-side extraction from both fields |
| 6. Review & Test | — | No new card | Existing cards remain |

---

### Phase 3: Right Panel Redesign — Samples Wizard

The Samples wizard has a fundamentally different flow: sections don't exist until AI generation. The right panel design adapts accordingly.

#### 3.1 Samples Wizard Right Panel States

| State | Right Panel Content |
|-------|-------------------|
| Step 1 (naming) | Lens name card (identity card only, similar to Q&A step 1) |
| Step 2 (samples) | Sample count progress cards: each sample shows a card with a word count chip and a "valid" / "too short" status. Stagger cascade as samples are pasted. |
| Step 3 (pre-generation) | Sample cards remain visible + "Ready to generate" indicator |
| Step 3 (generating) | Sample cards remain. Generating spinner below. |
| Step 3 (generated) | Sample cards collapse/minimize. **Section tag cards appear** — the 6 lens section cards with AI-generated tags (from the just-generated lens content). This is the "reveal" moment. |

**Key insight**: For the Samples wizard, the right panel tells a different story — "here's what we're working with" (samples) transforms into "here's what we found" (section tags). The post-generation reveal makes the right panel genuinely useful during review.

#### 3.2 Files to Modify

```
Modify: src/components/lens/LensSamplesWizard.tsx — replace SamplesPreviewHub
```

Reuse the `LensSectionCard` component from Phase 2 for the post-generation display. Create a lightweight `SampleCard` component for the sample progress display.

---

### Phase 4: Home Page Redesign

#### 4.1 Conditional Hero Card

```
Modify: src/app/dashboard/lens/page.tsx
```

- Show the "Your Brand DNA" hero card **only** when the user has zero definitive lenses (serves as onboarding context alongside the existing empty state CTAs)
- When the user has 1+ lenses, hide the hero card entirely — the space goes to lens cards

**Implementation**: Simple conditional render based on `lensesWithVersions.length === 0`.

#### 4.2 Enhanced Lens Cards with Section Tags

```
Modify: src/app/dashboard/lens/page.tsx
```

Replace the current 3-line text preview with section highlight tags:

**New card layout**:
- Colored DNA icon + Lens name + Version badge + Active badge (keep existing)
- **Section tags area** (NEW): Show tags grouped by section, each as a small chip. Display up to 4-5 sections (truncate with "+2 more" if space is tight). Each chip group has a subtle section label.
- Created date (keep existing)
- View / Edit buttons (keep existing)

**Tag source priority**:
1. AI-polished tags from `json_payload.section_tags` (preferred)
2. Client-side extraction from `json_payload` section text (fallback for older lenses)

**Server-side extraction**: Since the home page is a server component, use the same `extractTags()` pure function from Phase 1.2 directly in the server render. No client component boundary needed — the function is isomorphic.

**Visual design for tags on cards**:
- Chips: `bg-muted text-muted-foreground text-xs rounded-full px-2 py-0.5`
- Section labels: `text-[10px] text-muted-foreground uppercase tracking-wider`
- Grouped in a flex-wrap container with small gaps

#### 4.3 Card Grid

Keep the existing 3-column responsive grid (`grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6`). The enhanced cards will be slightly taller to accommodate tags, but the grid structure works fine.

---

### Phase 5: Backfill Existing Lenses

#### 5.1 Backfill Script

```
New file: src/scripts/backfill-lens-tags.ts
```

A one-time script that:
1. Queries all `lens_versions` where `is_definitive = true` AND `json_payload` does not contain `section_tags`
2. For each, calls the AI tag generation endpoint with the 6 section texts
3. Merges `section_tags` into existing `json_payload` using Supabase's JSONB merge:
   ```sql
   UPDATE lens_versions
   SET json_payload = json_payload || '{"section_tags": {...}}'::jsonb
   WHERE id = $1
   ```
4. Logs progress and handles failures gracefully (skip failed lenses, log for manual review)

**Scope**: Only `is_definitive = true` versions (those shown on the home page).

**Execution**: Run manually via `npx tsx src/scripts/backfill-lens-tags.ts` or as a Supabase Edge Function.

---

## Technical Considerations

### Performance
- **Debounced tag extraction**: 500ms debounce prevents excessive re-computation during typing
- **Separate tag state**: Tags managed in a separate `useMemo`/hook, not inside `renderStepContent`, to avoid full wizard re-renders
- **Server-side extraction**: The home page remains a server component — no hydration cost for tag display
- **Synchronous AI tags**: Tag generation is part of the save flow (1-2s overhead). Simpler and more reliable than async since the wizard navigates away after save.

### Architecture
- `extractTags()` is a pure, isomorphic function — works on server and client
- `LensSectionCard` is a reusable component shared between both wizards
- Tag storage in existing `json_payload` JSONB avoids schema migrations
- AI tag generation is a separate endpoint, called during save flow but decoupled from lens content generation

### Accessibility
- All expandable cards: `aria-expanded`, keyboard toggle (Enter/Space)
- Tag chips: semantic `role="list"` + `role="listitem"`
- Stagger animation: respects `prefers-reduced-motion`
- Color contrast: all text on navy background meets WCAG AA 4.5:1

---

## Acceptance Criteria

### Right Panel — Q&A Wizard
- [x] Section cards appear on the right panel as users complete each wizard step
- [x] Each card shows 2-3 keyword tag chips extracted in real-time (debounced 500ms)
- [x] Tag chips animate in with stagger cascade (75ms stagger, 200ms per chip)
- [x] Clicking a card expands it to show full content entered
- [x] Cards persist across step navigation (going back/forward preserves cards)
- [x] Generating and complete states coexist with section cards (cards don't disappear)
- [ ] Animation respects `prefers-reduced-motion`

### Right Panel — Samples Wizard
- [x] Step 1-2: Sample progress cards show per-sample status
- [x] Step 3 (post-generation): Section tag cards appear showing extracted lens sections
- [x] Reuses `LensSectionCard` component from Q&A wizard

### Home Page
- [x] Hero card shown only when user has zero definitive lenses
- [x] Lens cards display section highlight tags (2-3 per section, up to 5 sections visible)
- [x] Tags sourced from AI-polished `section_tags` in `json_payload` when available
- [x] Falls back to client-side extraction for older lenses without stored tags
- [x] Cards remain in 3-column responsive grid

### Tag Generation & Storage
- [x] AI generates polished tags at lens finalization (synchronous, included in save flow)
- [x] Tags stored as `section_tags` in `json_payload`
- [x] Tags regenerated when editing and saving a new definitive version
- [x] Backfill script generates tags for all existing definitive lens versions

### Testing
- [ ] Tag extraction utility has unit tests (various input lengths, empty input, structured input)
- [ ] Wizard right panel renders correctly with 0, partial, and all sections completed
- [ ] Home page renders correctly with lenses that have/lack stored tags
- [ ] Expand/collapse keyboard navigation works
- [ ] Reduced motion preference disables animations

---

## Dependencies & Risks

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Client-side tag extraction produces low-quality tags | Medium | Medium | Tune stop-word list; AI tags at finalization provide polished version |
| AI tag generation adds 1-2s to finalization | Low | Low | Small input/output; if it fails, save proceeds without tags |
| Backfill fails for some lenses | Low | Low | Client-side fallback handles missing tags gracefully |
| Right panel feels cluttered with 6 cards | Medium | Medium | Test with real data; adjust card sizing/spacing as needed |

---

## Implementation Phases Summary

| Phase | Scope | Key Files |
|-------|-------|-----------|
| 1. Foundation | Tag schema, extraction utility, AI tag prompt + endpoint | `extract-tags.ts`, `lens-tag-prompts.ts`, `generate-tags/route.ts` |
| 2. Q&A Right Panel | Section card component, stagger animation, Q&A panel orchestrator | `LensSectionCard.tsx`, `animations.ts`, `LensQAWizard.tsx` |
| 3. Samples Right Panel | Adapt right panel for samples flow, post-generation reveal | `LensSamplesWizard.tsx` |
| 4. Home Page | Conditional hero, enhanced lens cards with tags | `lens/page.tsx` |
| 5. Backfill | One-time script for existing lenses | `backfill-lens-tags.ts` |

---

## References & Research

### Internal References
- Brainstorm: `docs/brainstorms/2026-02-21-house-lens-ux-brainstorm.md`
- Q&A Wizard: `src/components/lens/LensQAWizard.tsx`
- Samples Wizard: `src/components/lens/LensSamplesWizard.tsx`
- Home Page: `src/app/dashboard/lens/page.tsx`
- LensData Interface: `src/components/lens/StructuredLensEditor.tsx:11`
- Animation System: `src/lib/animations.ts`
- Lens Prompts: `src/lib/ai/lens-prompts.ts`
- Lens Parser: `src/lib/lens/lens-parser.ts`
- Lens Editor: `src/components/lens/LensEditor.tsx`

### Design System
- Brand Colors: Red (#FF3C51) + Navy (#12122E)
- Fonts: Saira Semi Condensed (headings) + Montserrat (body)
- Semantic tokens only — no hardcoded `text-neutral-*` or glassmorphism
- Card radius: `rounded-lg` (standard), `rounded-[4px]` (dashboard cards only)
