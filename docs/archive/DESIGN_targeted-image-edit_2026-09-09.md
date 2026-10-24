# Design (archived 22 Oct 2026)

> Archived by ENG-1248. This was the repo root `DESIGN.md` from 9 Sep 2026: a design brief for the Seedream targeted image edit, not the design system. The design system now lives in `/DESIGN.md`. Kept for the edit feature's history only.

## Source of truth
- Status: Active
- Last refreshed: 2026-09-09
- Primary product surfaces: Creator AI Images and the staff client workspace content feed.
- Evidence reviewed: `README.md`, `src/app/globals.css`, `src/components/shared/PreviewDialogShell.tsx`, `src/components/ai-images/ImageLightbox.tsx`, and `src/components/workspace/ContentDetailPanel.tsx`.

## Brand
- Personality: Editorial, calm, precise, and operationally trustworthy.
- Trust signals: Explicit state, costs before action, preserved originals, review before selection, and plain-language provider errors.
- Avoid: Photoshop-like complexity, hidden charges, provider jargon, decorative controls, and ambiguous source/result state.

## Product goals
- Goals: Let operators target a Seedream 5.0 Pro edit with one point or box and protect important regions.
- Non-goals: Freehand drawing, arrows, direct mutation of transparent layers, or automatic replacement of approved content.
- Success signals: Accurate selection, fast queue acknowledgement, durable background completion, and an explicit review result.

## Personas and jobs
- Primary personas: Creator users editing generated images and staff operators refining client carousel slides.
- User jobs: Mark what should change, state the change, protect what must not change, leave safely, and return to review the result.
- Key contexts of use: Desktop precision work and touch-capable mobile review.

## Information architecture
- Primary navigation: The editor opens from the image or slide being reviewed; it does not add a new top-level route.
- Core routes/screens: `/dashboard/ai-images` and `/w/[workspaceId]/library` content detail.
- Content hierarchy: Immutable source, target controls, instruction and cost, job status, then source/result comparison.

## Design principles
- Preserve context: Open from the source and return to the same review surface.
- State is truth: Queued, processing, ready, failed, and unknown states reflect durable records.
- Make consequences explicit: The source remains unchanged and the result is flattened and costs at most one credit.
- Tradeoffs: Prefer constrained point/box precision over a general drawing canvas.

## Visual language
- Color: Existing semantic product tokens only; primary orange for the submit action and functional red for errors.
- Typography: Existing product sans typography and hierarchy.
- Spacing/layout rhythm: Existing 4px-based utilities and full-screen preview proportions.
- Shape/radius/elevation: Reuse `PreviewDialogShell`, rounded 14px controls, and existing dialog elevation.
- Motion: Existing dialog transitions; no selection animation required.
- Imagery/iconography: Lucide icons and aspect-preserved source images.

## Components
- Existing components to reuse: `PreviewDialogShell`, `Button`, shared textarea/form primitives, and existing layer panels alongside—not inside—the editor.
- New/changed components: A feature-owned targeted-edit dialog, selection canvas, and pure coordinate conversion helper.
- Variants and states: Point, edit box, protected box, idle, confirming, queued, processing, ready, failed, and provider unknown.
- Token/component ownership: Feature components own edit interactions; shared preview components own the full-screen shell.

## Accessibility
- Target standard: WCAG 2.1 AA behavior using existing product primitives.
- Keyboard/focus behavior: Dialog focus trap, Escape closes or cancels an in-progress selection, and all actions are keyboard reachable.
- Contrast/readability: Semantic theme colors and text labels in addition to overlay color.
- Screen-reader semantics: Named controls, live status text, and readable normalized coordinates.
- Reduced motion and sensory considerations: No essential information conveyed by motion.

## Responsive behavior
- Supported breakpoints/devices: Current supported desktop and mobile browser range.
- Layout adaptations: Canvas beside a fixed rail on desktop; canvas above a scrollable form on mobile.
- Touch/hover differences: Pointer Events support both mouse and touch; no hover-only action.

## Interaction states
- Loading: Durable queued/processing status remains visible after reopen.
- Empty: Prompt asks the operator to place one target.
- Error: Safe actionable copy preserves the source and distinguishes provider policy from retryable failures.
- Success: Side-by-side source/result review with explicit use/select action.
- Disabled: Submit remains disabled until target, valid instruction, confirmation, and sufficient request identity exist.
- Offline/slow network: Queue acknowledgement is separate from provider completion; lost responses replay by request key.

## Content voice
- Tone: Direct, factual, and non-technical.
- Terminology: “Edit image/slide,” “Point,” “Box,” “Protect area,” “Source,” and “New result.”
- Microcopy rules: Say “at most one credit”; never claim an existing layer is modified or that an identical moderation retry will succeed.

## Implementation constraints
- Framework/styling system: Next.js 16, React 19, TypeScript, Tailwind, Radix, Supabase, and Workflow DevKit already in the repo.
- Design-token constraints: Use semantic tokens; do not introduce a new token layer.
- Performance constraints: Queue response target under two seconds; provider work must not remain request-bound.
- Compatibility constraints: Seedream 5.0 Pro only; one source image; coordinates normalized to integer `[0, 999]`.
- Test/screenshot expectations: Unit selection math, pointer/touch component tests, route/auth/billing tests, production build, then manual staging E2E.

## Open questions
- [ ] Confirm final comparison control after staging fidelity testing; begin with side-by-side because it is accessible and predictable.
