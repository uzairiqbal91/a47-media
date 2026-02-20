---
title: "feat: Lens Card Summary Enhancement"
type: feat
status: completed
date: 2026-02-21
deepened: 2026-02-21
origin: docs/brainstorms/2026-02-21-lens-card-summary-brainstorm.md
---

# feat: Lens Card Summary Enhancement

## Enhancement Summary

**Deepened on**: 2026-02-21
**Research agents used**: TypeScript Reviewer, Performance Oracle, Architecture Strategist, Code Simplicity Reviewer, Security Sentinel, Frontend Races Reviewer, Pattern Recognition Specialist, Best Practices Researcher, Framework Docs Researcher, Learnings Researcher

### Key Improvements

1. **Race condition hardening** — Frontend races review found 7 exploitable race conditions in existing wizard code (double-click, navigate-during-save, regenerate-while-generating, concurrent test transforms, double-save). All addressed with a shared `useAbortable` hook pattern added to Phase 4/5.
2. **Safari 3D flip fixes** — Best practices research identified Safari-specific `backface-visibility` bugs requiring `-webkit-backface-visibility` and `translateZ(0)` force-layer hacks.
3. **API route must use direct `fetch()` to OpenRouter** — Pattern recognition confirmed existing lens routes (`generate-tags`, `generate-from-qa`) use direct `fetch()`, not `callOpenRouter()`. New route must match.
4. **`max_tokens: 256` not 512** — Performance review confirmed card summary output is ~80 tokens; 256 provides sufficient headroom without waste.
5. **Zod input validation required** — Security review requires structured validation on the new API route with max character limits.

### New Considerations Discovered

- Existing `LensEditor.tsx:155` has a bug: `setIsSaving(false)` is missing from the success path (only in catch). Fix opportunistically.
- Existing `handleMarkDefinitive()` in both wizards has no abort-on-unmount — if user navigates during save, `router.push` fires on unmounted component. Must fix when modifying these handlers.
- Animation replay bug in current `LensPreviewHub`: all section cards re-stagger on every new section (existing issue, removed by this change).
- Non-atomic version creation in `LensEditor.tsx` (mark all `is_current: false` then insert new) has a partial-failure risk. Out of scope but noted.

---

## Overview

Replace meaningless auto-extracted keyword tags on House Lens cards with AI-generated summary data — audience label, tone label, topic tags, and a prose summary. A unified card component serves three surfaces: the home page listing, the Q&A wizard right panel, and the Samples wizard right panel. The card supports a trading-card flip animation to show test transform output on its back (wizard-only).

(see brainstorm: docs/brainstorms/2026-02-21-lens-card-summary-brainstorm.md)

## Problem Statement / Motivation

Current lens cards display auto-extracted bigram/trigram tags ("Cream brings", "Audience beautifully", "Positions itself") that communicate nothing about the lens. Publishers must click into each lens to understand what it does. When choosing a lens for a news story, this forces serial exploration instead of at-a-glance scanning.

The existing right panels in the creation wizards show section-by-section cards that are being replaced by a single unified summary card — providing a consistent card experience from creation to selection.

## Proposed Solution

### Data Layer
- New AI prompt generates a `card_summary` object (audience, tone, topics, summary) from the 6 lens sections
- Stored in `json_payload.card_summary` alongside existing data (no migration)
- Generated at lens finalization time, replacing the current `section_tags` generation call
- Backfill script populates existing lenses

### Component Layer
- New `LensSummaryCard` component with front (summary) and back (test output) faces
- 3D CSS flip animation for the wizard test flow
- Staggered cascade animation when card populates after generation
- Three variants: `wizard` (animated, flippable), `listing` (static, action buttons), `selection` (static, selectable)

### Integration
- Home page: replace current card rendering
- Q&A wizard right panel: replace section cards with single summary card
- Samples wizard right panel: same treatment
- Content wizard Step 2: update lens selection cards

## Technical Considerations

### Data Schema

```typescript
// Stored in json_payload.card_summary
interface CardSummary {
  readonly audience: string    // max 50 chars, e.g., "Parents & Young Families"
  readonly tone: string        // max 50 chars, e.g., "Warm & Educational"
  readonly topics: readonly string[]    // 2-3 items, max 30 chars each
  readonly summary: string     // 1-2 sentences, max 200 chars
}
```

> **Research insight (TypeScript)**: Use `readonly` fields since card summary data is immutable once generated. Add a runtime type guard `isCardSummary(value): value is CardSummary` to validate JSONB data at the access boundary — this is the firewall between untyped DB data and typed component props.

### AI Prompt Strategy

A single new prompt replaces the current `TAG_EXTRACTION_PROMPT`. The new prompt generates `card_summary` in one call, deprecating the separate `section_tags` generation. Rationale: `section_tags` was only consumed by the home page card tags, which are being replaced entirely by `card_summary`.

The prompt receives all 6 lens sections and returns:
```json
{
  "audience": "concise audience label",
  "tone": "concise tone descriptor",
  "topics": ["Topic 1", "Topic 2", "Topic 3"],
  "summary": "One to two sentences capturing the lens identity."
}
```

> **Research insight (Performance)**: Use `max_tokens: 256` (not 512). The expected output is ~80 tokens of JSON. 256 provides 3x headroom without waste. Match existing lens route convention: `temperature: 0.3`.

> **Research insight (Pattern Recognition)**: Existing lens routes (`generate-tags`, `generate-from-qa`) use direct `fetch()` to OpenRouter, NOT `callOpenRouter()`. The new route MUST use the same pattern for consistency.

### Flip Animation Architecture

- CSS 3D transform: `rotateY(180deg)` with `backface-visibility: hidden` on both faces
- `perspective: 1000px` on the card container
- Framer Motion `animate` for orchestrating the flip via `rotateY` — NOT `layout` animations
- Duration: 0.5s with the project's standard ease `[0.23, 1, 0.32, 1]`
- Flip is wizard-only — home page and Step 2 cards are single-sided

> **Research insight (Best Practices — Safari)**: Safari has known `backface-visibility` bugs. Both faces MUST include:
> - `-webkit-backface-visibility: hidden` (vendor prefix still required in 2026 Safari)
> - `transform: translateZ(0)` on each face to force GPU layer compositing
> - Avoid `border-radius` on the rotating wrapper (apply to inner faces instead)
> - Avoid `overflow: hidden` on the rotating wrapper (breaks 3D context in Safari)

> **Research insight (Framework Docs — Framer Motion)**: Use `animate` prop with `rotateY` values, NOT `layout` animations. Use `useReducedMotion()` from `motion/react` to conditionally skip all 3D transforms. Use `onAnimationComplete` callback for sequencing post-flip actions.

> **Research insight (Performance)**: Pre-render the back face content (set `testOutput` state BEFORE triggering the flip). This avoids a layout shift mid-animation where the back face renders empty then pops in content.

### Test Transform — 60-Word Limit

The test transform prompt (`TEST_TRANSFORM_PROMPT`) gets an added instruction: "Your output must not exceed 60 words." This is enforced at the prompt level so the AI produces a complete, well-formed short output rather than a truncated one.

### Staggered Cascade Animation

When the card populates after lens generation, fields animate in sequentially:
1. Audience label (0ms delay)
2. Tone label (150ms delay)
3. Topic tags (300ms delay, with internal 75ms stagger per chip)
4. Summary text (450ms delay)

New animation variants added to `/src/lib/animations.ts`:
- `cardFieldStagger` — container with 150ms staggerChildren
- `cardFieldItem` — opacity 0→1, y 8→0, 250ms duration

> **Research insight (Framework Docs)**: Use `staggerChildren` in parent variant's `transition` object. Use `AnimatePresence` with individual items keyed by field name so only new fields animate — already-visible fields stay put. Use `when: "beforeChildren"` on the parent if the container itself needs to animate.

### `section_tags` Deprecation

`section_tags` in `json_payload` is no longer generated for new lenses. Existing `section_tags` data remains in the DB but is not consumed by any component after this change. The `extract-tags.ts` utility and `getSectionTags()` function become dead code and can be removed.

The `/api/lens/generate-tags` route is replaced by a new `/api/lens/generate-card-summary` route.

### Race Condition Hardening (Cross-Cutting)

> **Research insight (Frontend Races — Critical)**: The races reviewer found 7 exploitable race conditions in the existing wizard code. Since this plan modifies `handleGenerate`, `handleMarkDefinitive`, `handleSave`, and `LensTestFlow`, we MUST fix these as part of the change:
>
> **Pattern**: Extract a `useAbortable` hook (6 lines, no dependency):
> ```typescript
> function useAbortable() {
>   const ref = useRef<AbortController | null>(null)
>   const start = useCallback(() => {
>     ref.current?.abort()
>     const ac = new AbortController()
>     ref.current = ac
>     return ac
>   }, [])
>   useEffect(() => () => { ref.current?.abort() }, [])
>   return start
> }
> ```
>
> Apply to:
> 1. `handleGenerate()` in both wizards — prevents double-click firing two AI calls
> 2. `handleMarkDefinitive()` in both wizards — aborts on unmount, prevents double-click
> 3. `handleSave()` in both wizards — prevents duplicate lens row creation
> 4. `handleGenerateTest()` in LensTestFlow — prevents concurrent test transforms
> 5. "Regenerate from scratch" handler — must call `abort()` on in-flight generation
>
> Each handler also needs a **synchronous ref guard** (`useRef<boolean>`) alongside the React state flag, since `setState` is batched and a fast double-click can dispatch before re-render.

## System-Wide Impact

- **Interaction graph**: Finalization flow in both wizards calls new `/api/lens/generate-card-summary` instead of `/api/lens/generate-tags`. Home page reads `card_summary` from `json_payload` instead of calling `getSectionTags()`. Content wizard Step 2 reads `card_summary` for display.
- **Error propagation**: If `card_summary` generation fails, lens saves without it (existing try/catch pattern). Card falls back to name + badge only.
- **State lifecycle risks**: No risk — `card_summary` is append-only to existing JSONB. No column changes, no migration.
- **API surface parity**: Home page (server component), Q&A wizard (client component), Samples wizard (client component), and Step 2 (client component) all consume the same `CardSummary` interface.

## Acceptance Criteria

### Functional Requirements

- [x]**Home page cards** show audience label, tone label, 2-3 topic tags, and 1-2 sentence summary (no more meaningless extracted tags)
- [x]**Home page cards** no longer show creation date
- [x]**Q&A wizard right panel** shows title-only card during steps 1-5, populates with staggered animation after Generate
- [x]**Samples wizard right panel** same behavior as Q&A
- [x]**Test transform** flips the right-panel card to show 60-word output on the back
- [x]**Click flipped card** flips it back to the summary side
- [x]**Regenerate from scratch** resets card to title-only state AND aborts any in-flight generation
- [x]**"Approve & Finish"** generates and stores `card_summary` in `json_payload`
- [x]**Backfill script** populates `card_summary` for all existing definitive lenses
- [x]**Fallback**: Lenses without `card_summary` show name + badge only (no broken UI)
- [x]**Content wizard Step 2** lens selection cards show `card_summary` data
- [x]**No double-submission**: All Generate/Save/Finalize handlers are double-click safe

### Non-Functional Requirements

- [x]Card flip respects `prefers-reduced-motion` (instant transition, no 3D)
- [x]Card is keyboard accessible (Enter/Space to flip, `role="button"`, `aria-label`)
- [x]Stagger animation completes within 700ms total
- [x]`card_summary` generation adds no more than 2s to finalization
- [x]All async handlers abort on component unmount (no leaked requests)
- [x]API route validates input with zod and sanitizes error messages

## Dependencies & Risks

- **Risk**: AI prompt quality — card summaries must be concise and genuinely useful. Mitigated by testing prompt against real lenses before integration.
- **Risk**: Removing progressive right-panel feedback during wizard steps. The title-only card is a quieter experience than the current section cards. Mitigated by keeping the card visually present as a placeholder.
- **Risk (new)**: Safari 3D rendering — `backface-visibility` bugs can cause both faces to show simultaneously. Mitigated by vendor prefixes and `translateZ(0)` force-layer technique.
- **Dependency**: Existing animation system in `/src/lib/animations.ts` — extending, not replacing.

---

## Implementation Plan

### Phase 1: Data Layer — AI Prompt + API Route

**Goal**: Generate high-quality `card_summary` data from lens sections.

**Files to create/modify**:

| File | Action | Description |
|---|---|---|
| `src/lib/ai/lens-prompts.ts` | Modify | Add `CARD_SUMMARY_PROMPT` constant, deprecate `TAG_EXTRACTION_PROMPT` |
| `src/app/api/lens/generate-card-summary/route.ts` | Create | New POST route: accepts 6 lens sections, returns `CardSummary` |
| `src/lib/lens/types.ts` | Create | `CardSummary` interface + validation utility |

**Tasks**:
- [x]Define `CardSummary` TypeScript interface with `readonly` fields in new `src/lib/lens/types.ts`
- [x]Add `isCardSummary(value: unknown): value is CardSummary` runtime type guard — validates structure and field types at the JSONB boundary
- [x]Write `CARD_SUMMARY_PROMPT` in `src/lib/ai/lens-prompts.ts` — instruct AI to generate audience (max 50 chars), tone (max 50 chars), topics (2-3, max 30 chars each), summary (max 200 chars) from all 6 sections
- [x]Create `/api/lens/generate-card-summary` POST route:
  - Auth check: `createClient()` + `getUser()`, null guard before any DB operation
  - Input validation: zod schema with max character limits on each lens section field
  - OpenRouter call: direct `fetch()` (NOT `callOpenRouter()`), `temperature: 0.3`, `max_tokens: 256`
  - Response parsing: `parseAIResponse()` with fallback regex
  - Field validation via `validateCardSummary()` — truncate if AI exceeds limits
  - Error sanitization: never expose raw AI/DB errors to client
- [x]Add `validateCardSummary()` utility to `types.ts` — enforce structure and truncate if AI exceeds limits
- [x]Test prompt against 3+ real lens payloads to verify quality

#### Research Insights — Phase 1

**Security (HIGH)**:
- Add zod validation for ALL input fields with max length constraints (prevent abuse via oversized payloads)
- Sanitize error messages: return generic "Failed to generate card summary" to client, log details server-side
- Auth null guard: `if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })` — BEFORE any DB/AI operation

**Pattern Consistency**:
- Match existing `generate-tags/route.ts` structure exactly: `createClient()`, `getUser()`, direct `fetch()` to OpenRouter
- Use `temperature: 0.3` (matches existing lens routes)
- Use `parseAIResponse()` from `@/lib/ai` for JSON extraction with fallback regex

### Phase 2: Component — LensSummaryCard

**Goal**: Build the unified card component with front/back faces and animations.

**Files to create/modify**:

| File | Action | Description |
|---|---|---|
| `src/components/lens/LensSummaryCard.tsx` | Create | New unified card component |
| `src/lib/animations.ts` | Modify | Add `cardFieldStagger`, `cardFieldItem` variants |

**Tasks**:
- [x]Create `LensSummaryCard` component with props:
  ```typescript
  interface LensSummaryCardProps {
    lensName: string
    cardSummary?: CardSummary | null
    testOutput?: string | null
    variant: 'wizard' | 'listing' | 'selection'
    isFlipped?: boolean
    onFlipBack?: () => void
    isAnimated?: boolean
    isSelected?: boolean
    onSelect?: () => void
    actions?: React.ReactNode  // View/Edit buttons for listing variant
    iconColor?: string
  }
  ```
- [x]**Front face**: DNA icon + lens name + Active badge (top), Audience label, Tone label, Topic tags, Summary text, optional action buttons
- [x]**Back face** (wizard variant only): 60-word test output text, "(click to flip back)" hint
- [x]**Flip animation**: CSS structure with `perspective: 1000px` container > rotating inner div > two face divs with `backface-visibility: hidden`. Use Framer Motion `animate={{ rotateY: isFlipped ? 180 : 0 }}` on the inner div.
- [x]**Safari fixes**: Add `-webkit-backface-visibility: hidden` and `transform: translateZ(0)` to both faces. Apply `border-radius` to faces, not the rotating wrapper. No `overflow: hidden` on the wrapper.
- [x]**Stagger animation**: When `isAnimated=true` and `cardSummary` transitions from null to populated, fields cascade in (audience -> tone -> topics -> summary, 150ms stagger)
- [x]**Title-only state**: When `cardSummary` is null, show only DNA icon + lens name centered
- [x]Add new animation variants to `/src/lib/animations.ts`: `cardFieldStagger` (staggerChildren: 0.15), `cardFieldItem` (opacity 0->1, y 8->0, 250ms)
- [x]Support `prefers-reduced-motion`: use `useReducedMotion()` from `motion/react` — skip 3D flip (instant show/hide), skip stagger (instant appear)
- [x]Keyboard: `tabIndex={0}`, `role="button"`, `aria-label="Flip card"`, `onKeyDown` handler for Enter/Space to flip (wizard variant)
- [x]**Pre-render back face**: Set `testOutput` state BEFORE triggering `isFlipped=true` to avoid empty-back-face flash during animation
- [x]**Styling**: Follow design system — `bg-card` background, `rounded-lg` radius, `border` token, `font-['Saira_Semi_Condensed']` for name, `font-['Montserrat']` for labels/summary, `text-muted-foreground` for labels, `text-foreground` for values, `bg-muted rounded-full` for topic chips

#### Research Insights — Phase 2

**CSS 3D Transform Structure** (from best practices research):
```
.perspective-container  { perspective: 1000px }
  .card-inner           { transform-style: preserve-3d; transition: transform 0.5s }
  .card-inner.flipped   { transform: rotateY(180deg) }
    .card-front         { backface-visibility: hidden; -webkit-backface-visibility: hidden; transform: translateZ(0) }
    .card-back          { backface-visibility: hidden; -webkit-backface-visibility: hidden; transform: rotateY(180deg) translateZ(0) }
```

**Framer Motion integration**: Use `animate` prop with `rotateY` on the inner div. Use `onAnimationComplete` to sequence post-flip actions. Do NOT use `AnimatePresence` for the flip itself (both faces must exist in DOM simultaneously for 3D to work).

**Performance**: Wrap with `React.memo` if parent re-renders frequently (wizard panels update on every keystroke).

### Phase 3: Home Page Integration

**Goal**: Replace current card rendering with `LensSummaryCard`.

**Files to modify**:

| File | Action | Description |
|---|---|---|
| `src/app/dashboard/lens/page.tsx` | Modify | Replace card grid content with `LensSummaryCard variant="listing"` |

**Tasks**:
- [x]Remove the current card rendering block (lines ~138-236): DNA icon, date, section tags, "+N more sections"
- [x]Remove `getSectionTags()` import and usage
- [x]Remove `SECTION_LABELS` constant
- [x]Replace with `<LensSummaryCard variant="listing" lensName={lens.name} cardSummary={lens.currentVersion?.json_payload?.card_summary} iconColor={iconColors[i % 6]} actions={<ViewEditButtons />} />`
- [x]Keep the grid layout (`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3`)
- [x]**Fallback**: If `card_summary` is null, card shows name + badge only (no tags)

#### Research Insights — Phase 3

**Server component boundary**: Home page is a server component. `LensSummaryCard` with `variant="listing"` has no interactivity (no flip, no animation), so it can remain a server-rendered component. Only mark `'use client'` if the listing variant needs client-side behavior (it shouldn't — View/Edit are plain links).

### Phase 4: Q&A Wizard Right Panel + Race Condition Fixes

**Goal**: Replace section cards with single `LensSummaryCard` in wizard variant. Fix existing race conditions in all async handlers.

**Files to modify**:

| File | Action | Description |
|---|---|---|
| `src/components/lens/LensQAWizard.tsx` | Modify | Replace `LensPreviewHub` right panel content, add race condition guards |

**Tasks**:
- [x]**Extract `useAbortable` hook** — either in a local `hooks.ts` or inline in the component. Provides `startAbortable()` that returns an `AbortController`, auto-aborts previous in-flight request, and cleans up on unmount.
- [x]**Guard `handleGenerate()`**: Use `useAbortable` + synchronous ref guard. Pass `signal` to fetch. On abort, return early. On "Regenerate from scratch", call `abort()` before resetting state and force-clear `isGenerating = false`.
- [x]**Guard `handleMarkDefinitive()`**: Use `useAbortable` + synchronous ref guard. Pass `signal` to fetch for card summary generation. Check `signal.aborted` before `router.push`. Add `finally` block to always reset `isSaving`.
- [x]**Guard `handleSave()`**: Add synchronous `isSavingRef` guard to prevent duplicate lens row creation on double-click.
- [x]Remove `LensPreviewHub` section card rendering (lines ~655-805) — all `LensSectionCard` usage, `filledSections` tracking, section tag extraction during steps
- [x]Remove `sectionTags` state and debounced tag extraction logic (lines ~59-78)
- [x]Replace with `<LensSummaryCard variant="wizard" lensName={formData.lensName} cardSummary={cardSummary} testOutput={testOutput} isFlipped={isFlipped} onFlipBack={() => setIsFlipped(false)} isAnimated={true} />`
- [x]Add state: `cardSummary: CardSummary | null` (populated after generation), `isFlipped: boolean`, `testOutput: string | null`
- [x]After `handleGenerate()` completes and `lensData` is set, derive `cardSummary` from the generated data (the generated lens sections contain the source data — call the API route to produce the summary)
- [x]Wire up test transform: when `LensTestFlow` returns a result, set `testOutput` FIRST, then set `isFlipped = true` (pre-render back face before flip)
- [x]When user clicks "Regenerate from scratch": abort in-flight request, reset `cardSummary` to null, `isFlipped` to false, `testOutput` to null, force-clear `isGenerating = false`
- [x]Update `handleMarkDefinitive()` to call `/api/lens/generate-card-summary` instead of `/api/lens/generate-tags`, merge result into `json_payload.card_summary`

#### Research Insights — Phase 4

**Race condition details** (from frontend races review):

1. **Double-click on Generate** (Critical): React batches `setIsGenerating(true)` — second click fires before re-render disables button. Two concurrent AI calls race, second overwrites first, stagger animation fires twice. Fix: `useRef` guard checked synchronously.

2. **Navigate during save** (Critical): `handleMarkDefinitive` fires async tag generation then `router.push`. If user clicks Back during the 5-6s wait, component unmounts, awaits resolve on unmounted component, `router.push` fires causing page ping-pong. Fix: `AbortController` + check `signal.aborted` before `router.push`.

3. **Regenerate while generating** (High): "Regenerate from scratch" resets UI state but doesn't cancel the in-flight fetch. First fetch completes and overwrites the reset state. Fix: abort controller on regenerate.

**Learnings** (from `docs/solutions/ui-bugs/house-lens-creation-ux-interactive-feedback.md`):
- Synchronous AI during save pattern: card_summary generation must complete BEFORE navigation, not fire-and-forget
- Stagger cascade timing: keep total animation under 700ms for perceived responsiveness

### Phase 5: Samples Wizard Right Panel

**Goal**: Same treatment as Q&A wizard.

**Files to modify**:

| File | Action | Description |
|---|---|---|
| `src/components/lens/LensSamplesWizard.tsx` | Modify | Replace `SamplesPreviewHub` with `LensSummaryCard`, add race condition guards |

**Tasks**:
- [x]Apply same `useAbortable` + ref guard pattern to `handleGenerate()`, `handleMarkDefinitive()`, `handleSave()` (same fixes as Phase 4)
- [x]Remove `SamplesPreviewHub` (lines ~566-748) — sample progress cards and section card reveal
- [x]Replace with `<LensSummaryCard variant="wizard" ... />` (same pattern as Q&A)
- [x]Add same state management: `cardSummary`, `isFlipped`, `testOutput`
- [x]Wire generation -> card populate, test -> flip, regenerate -> reset (with abort)
- [x]Update `handleMarkDefinitive()` to call `/api/lens/generate-card-summary`

### Phase 6: Test Transform — 60-Word Limit

**Goal**: Ensure test output fits on the card back.

**Files to modify**:

| File | Action | Description |
|---|---|---|
| `src/lib/ai/lens-prompts.ts` | Modify | Add 60-word constraint to `TEST_TRANSFORM_PROMPT` |
| `src/components/lens/LensTestFlow.tsx` | Modify | Pass transformed text up to parent for card flip, add abort guard |

**Tasks**:
- [x]Add to `TEST_TRANSFORM_PROMPT`: "Your transformed output MUST NOT exceed 60 words. Write a complete, self-contained piece within this limit."
- [x]Modify `LensTestFlow` to accept an `onTransformComplete(text: string)` callback prop
- [x]**Add `useAbortable` guard** to `handleGenerateTest` — prevents concurrent test transforms when user selects different articles rapidly
- [x]When transform API returns, call `onTransformComplete(transformedContent)` so the parent wizard can set `testOutput` and trigger the flip
- [x]Keep the existing left-panel comparison view (original vs transformed) — the card back is a condensed preview, the left panel shows the full comparison
- [x]Add client-side safety net: if AI returns >60 words, truncate to 60 words at the nearest sentence boundary + ellipsis

#### Research Insights — Phase 6

**Race condition** (from frontend races review): If user selects Article A, clicks Generate, then clicks "Try Different Article" before the first call completes, then selects Article B and clicks Generate — Article A's result briefly appears then gets overwritten by Article B. The `isTransforming` flag gets cleared by the first call's `finally`, killing the spinner while the second call is still in flight. Fix: AbortController aborts previous on each new `handleGenerateTest`.

### Phase 7: Content Wizard Step 2

**Goal**: Update lens selection cards to use `card_summary`.

**Files to modify**:

| File | Action | Description |
|---|---|---|
| `src/components/wizard/Step2SelectLens.tsx` | Modify | Replace current lens card content with `LensSummaryCard variant="selection"` |

**Tasks**:
- [x]Remove current `getLensDescription()` excerpt hack and replace with `LensSummaryCard variant="selection"`
- [x]Pass `isSelected` prop for highlight state, `onSelect` for click handler
- [x]Ensure selected card has `border-primary` styling (existing pattern)

### Phase 8: Backfill Script

**Goal**: Populate `card_summary` for all existing definitive lenses.

**Files to create/modify**:

| File | Action | Description |
|---|---|---|
| `src/scripts/backfill-card-summary.ts` | Create | One-time backfill script |

**Tasks**:
- [x]Model after existing `backfill-lens-tags.ts` pattern
- [x]Query all `lens_versions` where `is_definitive = true` and `json_payload` lacks `card_summary`
- [x]For each: call OpenRouter with `CARD_SUMMARY_PROMPT` (inline the prompt — can't use `@/` aliases in scripts), validate response, merge into `json_payload`
- [x]**1000ms delay** between API calls (not 500ms — performance review recommends more headroom)
- [x]**429 retry handling**: if OpenRouter returns 429, exponential backoff (2s, 4s, 8s) with max 3 retries
- [x]Idempotent: skip versions that already have `card_summary`
- [x]**Dry-run mode**: `--dry-run` flag that logs what would be updated without writing
- [x]Log success/failure/skip counters
- [x]Run: `npx tsx src/scripts/backfill-card-summary.ts`

#### Research Insights — Phase 8

**Security**: Add `--dry-run` flag for safe testing. Log each update (lens ID, version ID) for audit trail. The script uses `createClient` from `@supabase/supabase-js` directly (not the app's utility) — must use service role key.

**Performance**: If the script is killed mid-run (Ctrl+C, OOM), partially-updated versions are fine because the filter (`json_payload` lacks `card_summary`) makes re-running idempotent.

**Pattern Consistency**: Must inline the prompt string (can't use `@/` aliases). Match existing `backfill-lens-tags.ts` structure exactly.

### Phase 9: Cleanup

**Goal**: Remove dead code.

**Tasks**:
- [x]Remove `getSectionTags()` from `src/lib/lens/extract-tags.ts` (no longer consumed)
- [x]Remove `extractAllSectionTags()`, `extractTagsFromText()`, `extractToneTag()` if no other consumers
- [x]Remove `TAG_EXTRACTION_PROMPT` from `src/lib/ai/lens-prompts.ts`
- [x]Remove `/api/lens/generate-tags/route.ts` (replaced by `/api/lens/generate-card-summary`)
- [x]Remove `LensSectionCard.tsx` if no longer used outside wizard previews (check lens detail page first)
- [x]Remove animation variants that are no longer used (`tagStaggerContainer`, `tagStaggerChip`, `sectionCardStagger`, `sectionCardItem`) — only if not used elsewhere
- [x]Update barrel export in `src/lib/ai/index.ts` to export new prompt, remove old

## Success Metrics

- Publishers can identify the right lens for a story without clicking into any lens
- Card information is meaningful: audience, tone, topics, and summary are accurate to the lens content
- Card flip animation is smooth and intuitive during test flow
- No regressions to lens creation, saving, or finalization flows
- No double-click or race condition bugs in any async handler

## Sources & References

### Origin

- **Brainstorm document**: [docs/brainstorms/2026-02-21-lens-card-summary-brainstorm.md](docs/brainstorms/2026-02-21-lens-card-summary-brainstorm.md) — Key decisions: AI-generated at creation time, labels-on-top layout, stored in json_payload.card_summary, trading card flip for test output, 60-word limit on back

### Internal References

- Home page cards: `src/app/dashboard/lens/page.tsx:138-236`
- Q&A wizard right panel: `src/components/lens/LensQAWizard.tsx:655-805`
- Samples wizard right panel: `src/components/lens/LensSamplesWizard.tsx:566-748`
- Current tag extraction: `src/lib/lens/extract-tags.ts`
- Current tag generation route: `src/app/api/lens/generate-tags/route.ts`
- Test transform: `src/components/lens/LensTestFlow.tsx`, `src/app/api/lens/test-transform/route.ts`
- Lens prompts: `src/lib/ai/lens-prompts.ts`
- Animation system: `src/lib/animations.ts`
- Existing backfill: `src/scripts/backfill-lens-tags.ts`
- Lens finalization: `LensQAWizard.tsx:210-292` (handleMarkDefinitive)
- Content wizard Step 2: `src/components/wizard/Step2SelectLens.tsx`

### Institutional Learnings

- `docs/solutions/ui-bugs/house-lens-creation-ux-interactive-feedback.md` — Synchronous AI during save pattern, async-after-save pitfalls, stagger animation timing
- `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md` — Error sanitization pattern, auth null guard before DB operations

### Research References

- CSS 3D flip card best practices: Safari vendor prefix requirements, GPU layer compositing, border-radius placement
- Framer Motion v12 (`motion/react`): `useReducedMotion`, `staggerChildren`, `animate` with `rotateY`, `onAnimationComplete`
- React 18 concurrent rendering: `setState` batching means UI guards need synchronous ref checks for double-click prevention
