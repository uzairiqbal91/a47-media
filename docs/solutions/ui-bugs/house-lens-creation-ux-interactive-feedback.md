---
title: House Lens Real-Time Tag Preview System
date: 2026-02-21
category: ui-bugs
tags:
  - lens-creation
  - real-time-preview
  - tag-extraction
  - ai-integration
  - ux-engagement
  - stagger-animation
  - isomorphic-utilities
severity: medium
component:
  - LensQAWizard
  - LensSamplesWizard
  - LensEditor
  - lens-home-page
  - animations-system
  - ai-prompts
resolution_time: 3-4 hours
symptoms:
  - Right panel in lens creation was static and non-functional, users ignored progress indicator
  - Home page lens cards lacked content preview, unclear what each lens covers at a glance
  - Lens creation workflow felt incomplete without visual feedback during step progression
root_cause: Static UI components and missing real-time content extraction made lens creation feel opaque; preview system relied on user clicking in rather than progressive content revelation
---

# House Lens Creation UX: Interactive Section Cards & Tag System

## Problem

The House Lens experience had three interconnected UX issues:

1. **Redundant right panel**: The right panel during lens creation showed a simple checklist (filled/empty circles + progress bar). It was purely decorative — users ignored it because it didn't add information beyond what the left panel already showed.
2. **Opaque home page cards**: Lens cards showed only the name, date, and a 3-line preview from the first non-empty section. Users couldn't tell what a lens covers (tone, audience, topics) without clicking in.
3. **Creation lacks engagement**: The wizard flow was functional but utilitarian. No visual payoff as users progressed through steps — the right panel didn't reward effort with meaningful feedback.

## Investigation Steps

### 1. Right Panel Approach
- **Option A**: Live card preview (full lens card rendering) — too heavy, mirrors home page prematurely
- **Option B**: Section-by-section cards with tag chips — provides incremental feedback per step
- **Option C**: Both approaches combined — overengineered
- **Chosen**: Option B — section cards appear as users complete each wizard step, with keyword tag chips animating in

### 2. Tag Extraction Strategy
- **Option A**: AI-only extraction (call AI for every field change) — too slow, expensive
- **Option B**: Client-side only (regex/NLP) — fast but low quality
- **Option C**: Hybrid (client-side real-time + AI at finalization) — best of both
- **Chosen**: Hybrid — instant feedback during creation, polished tags saved to DB

### 3. Samples Wizard Architecture Problem
- **Discovery**: The Samples wizard has no 1:1 mapping between wizard steps and lens sections — sections only exist after AI generation
- **Solution**: "Reveal" pattern — show sample progress cards during steps 1-2, then reveal section tag cards post-generation

### 4. Async Tag Generation Pitfall
- **Initial approach**: Fire-and-forget async tag generation after save
- **Problem**: Wizard redirects to `/dashboard/lens` after save, unmounting the component. Client-side `fetch()` is unreliable post-unmount.
- **Solution**: Synchronous AI call during save (1-2s overhead, small input/output). If it fails, save proceeds without tags — fallback extraction handles display.

### 5. Home Page Isomorphism Constraint
- **Discovery**: Home page is a server component — no React hooks or client APIs
- **Requirement**: Tag fallback for older lenses must be a pure isomorphic function
- **Solution**: `getSectionTags(jsonPayload)` checks for stored AI tags first, falls back to extraction

## Root Cause

The right panel was designed as a **passive progress indicator** rather than an **interactive information display**. Tags/metadata were never extracted from lens content, so:

- Cards on the home page had no structured data to display beyond a text snippet
- The right panel had nothing meaningful to show beyond a checklist
- The tag extraction gap meant no at-a-glance information was possible anywhere

## Solution

### Key Files Created/Modified

| File | Purpose |
|------|---------|
| `src/lib/lens/extract-tags.ts` | Isomorphic tag extraction utility |
| `src/app/api/lens/generate-tags/route.ts` | AI tag generation endpoint |
| `src/components/lens/LensSectionCard.tsx` | Reusable section card component |
| `src/lib/animations.ts` | Stagger cascade animation variants |
| `src/components/lens/LensQAWizard.tsx` | Right panel redesign + debounced tags |
| `src/components/lens/LensSamplesWizard.tsx` | Right panel redesign + reveal pattern |
| `src/app/dashboard/lens/page.tsx` | Conditional hero + section tags on cards |
| `src/components/lens/LensEditor.tsx` | AI tags on definitive save |
| `src/scripts/backfill-lens-tags.ts` | One-time backfill for existing lenses |

### Pattern 1: Debounced Tag Extraction (useEffect + useRef)

```typescript
// In LensQAWizard — separate from wizard render cycle
const [sectionTags, setSectionTags] = useState<SectionTags>({ ... })
const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

useEffect(() => {
  if (debounceRef.current) clearTimeout(debounceRef.current)
  debounceRef.current = setTimeout(() => {
    setSectionTags({
      brand_voice: extractTagsFromText(formData.brandVoice),
      target_audience: extractTagsFromText(formData.audience),
      topics_covered: extractTagsFromText(formData.topics),
      tone_style: extractToneTag(formData.tone),  // structured input
      editorial_perspective: extractTagsFromText(formData.perspective),
      content_goals: extractTagsFromText(formData.contentGoals),
    })
  }, 500)
  return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
}, [formData.brandVoice, formData.audience, ...])
```

**Why useEffect+useRef, not useMemo**: `useMemo` couples to the render cycle. Debounced side-state updates need `useEffect` cleanup to cancel timers properly.

### Pattern 2: Synchronous AI Enrichment During Save

```typescript
const handleMarkDefinitive = async () => {
  // ... validation, DB prep ...

  // Generate AI-polished tags BEFORE save (synchronous)
  let aiTags: SectionTags | null = null
  try {
    const tagResponse = await fetch('/api/lens/generate-tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        brand_voice: lensData.brand_voice,
        target_audience: lensData.target_audience,
        // ... all 6 sections
      }),
    })
    if (tagResponse.ok) {
      const { section_tags } = await tagResponse.json()
      aiTags = section_tags
    }
  } catch {
    // Tag generation failed — save proceeds without tags
  }

  const metadata = {
    ...lensData,
    is_definitive: true,
    ...(aiTags ? { section_tags: aiTags } : {}),  // include tags if available
  }

  // Save to DB, then redirect
  await supabase.from('lens_versions').insert({ json_payload: metadata, ... })
  router.push('/dashboard/lens')
}
```

**Why synchronous**: The wizard redirects after save. Async fetch would be orphaned when the component unmounts. 1-2s overhead is acceptable for a finalization action.

### Pattern 3: Isomorphic Tag Fallback (Server + Client)

```typescript
// src/lib/lens/extract-tags.ts — pure function, no React imports
export function getSectionTags(jsonPayload: any): SectionTags | null {
  if (!jsonPayload) return null

  // Prefer stored AI-polished tags
  if (jsonPayload.section_tags) {
    return jsonPayload.section_tags as SectionTags
  }

  // Fallback: extract from lens content (works on server)
  return extractAllSectionTags({
    brand_voice: jsonPayload.brand_voice || '',
    target_audience: jsonPayload.target_audience || '',
    // ... all 6 sections
  })
}
```

**Why isomorphic**: Home page is a server component. This function runs during SSR for older lenses without stored tags, and on client for real-time preview.

### Pattern 4: Stagger Cascade Animation

```typescript
// src/lib/animations.ts
export const tagStaggerContainer: Variants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.075 } },
}

export const tagStaggerChip: Variants = {
  hidden: { opacity: 0, scale: 0.8, x: -8 },
  visible: {
    opacity: 1, scale: 1, x: 0,
    transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] },
  },
}
```

75ms stagger between chips, 200ms per chip entrance. Same ease curve as existing `panelSwap` for visual consistency.

### Pattern 5: Samples Wizard "Reveal"

Pre-generation: Sample progress cards show word count + valid/invalid status.
Post-generation: Cards are replaced by section tag cards extracted from the generated lens data.

```typescript
// Pre-generation: sample progress
{!lensData && !isGenerating && (
  <motion.div variants={sectionCardStagger} initial="hidden" animate="visible">
    {samples.map((sample, i) => (
      <SampleProgressCard key={i} wordCount={...} isValid={...} />
    ))}
  </motion.div>
)}

// Post-generation: section tag reveal
{lensData && sectionTags && (
  <motion.div variants={sectionCardStagger} initial="hidden" animate="visible">
    {LENS_SECTION_CARDS.map((section) => (
      <LensSectionCard
        icon={section.icon}
        title={section.title}
        tags={sectionTags[section.key].slice(0, 3)}
        content={lensData[section.key]}
      />
    ))}
  </motion.div>
)}
```

## Prevention Strategies

### 1. Async Operations After Save
Always check: **Does the component redirect or unmount after this save?** If yes, any async operations must be synchronous within the save handler, or persisted to DB for background processing.

### 2. Server Component Data Extraction
When building features that render on both server (home page) and client (wizards), create **isomorphic pure functions** in `/src/lib/` — no React imports, no hooks, no side effects. Import them in both contexts.

### 3. Wizard Right Panels
Design right panels around **progressive information disclosure**, not passive progress indicators. Each wizard step should add meaningful content to the right panel. For wizards where output doesn't exist until generation, use the "progress → reveal" pattern.

### 4. Debounced Computations
Use `useEffect` + `useRef` for debounced operations that update state. Reserve `useMemo` for pure value transformations that don't trigger side effects.

### 5. Structured vs Free-Text Input Extraction
Create separate extraction functions per input type:
- **Structured inputs** (radio, select): Map value directly to display label
- **Free-text inputs**: Use NLP/bigram scoring with stop-word removal
- **List-like inputs**: Split on commas/newlines first, fall back to text extraction

## Key Decisions & Rationale

| Decision | Rationale |
|----------|-----------|
| Synchronous AI during save | Wizard redirects post-save — async would be orphaned |
| Hybrid extraction (client + AI) | Fast real-time feedback + polished final tags |
| Stagger cascade animation | Visual payoff for completing sections, engagement hook |
| Tags in `json_payload` JSONB | No schema migration needed, stored alongside lens data |
| Conditional hero card | Onboarding context for new users, reclaim space for returning users |

## Cross-References

- Brainstorm: `docs/brainstorms/2026-02-21-house-lens-ux-brainstorm.md`
- Implementation plan: `docs/plans/2026-02-21-feat-house-lens-ux-improvement-plan.md`
- Security patterns: `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md`
- Animation system: `src/lib/animations.ts`
- AI prompt barrel: `src/lib/ai/index.ts` (exports `TAG_EXTRACTION_PROMPT`)
- CLAUDE.md: AI System Reference section (prompt structure, model choices)
