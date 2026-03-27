---
title: "feat: Create authoritative DESIGN.md for AI agent consumption"
type: feat
status: completed
date: 2026-03-26
origin: docs/brainstorms/2026-03-26-master-design-system-requirements.md
deepened: 2026-03-26
---

# feat: Create authoritative DESIGN.md for AI agent consumption

## Overview

Create a single, flat DESIGN.md file at the project root that serves as the authoritative design system for A47 Media. Optimized for AI coding agent consumption — tables over prose, exact values, code blocks, three-column anti-patterns. Replaces scattered design rules across CLAUDE.md, docs/DESIGN-GUIDE.md, and docs/archive/design/UI-DESIGN-SPEC.md.

## Problem Frame

Design foundations are scattered across 4+ files. AI agents produce inconsistent UI — wrong radii, glassmorphism, hardcoded neutrals, marketing-vs-dashboard token confusion. The homepage represents A47 at its best but there's no single document that tells an AI agent "make everything look like this." (see origin: docs/brainstorms/2026-03-26-master-design-system-requirements.md)

## Requirements Trace

- R1. Single authoritative DESIGN.md at project root
- R2. Unified token system (merge marketing-* into semantic tokens)
- R3. Complete color system (brand, status, neutral, accessibility notes)
- R4. Typography scale (display through caption, responsive variants)
- R5. Spacing system (4px grid, canonical values)
- R6. Single border radius (rounded-lg for containers, rounded-[8px] for buttons)
- R7. Highly opinionated component specs (one canonical look each)
- R8. Shadows (Tailwind defaults only)
- R9. Iconography (Lucide, sizing conventions)
- R10. Purposeful motion system (duration tokens, easing, rules)
- R11. Loading, empty, and error state patterns
- R12. Data visualization color palette (6-color chart palette)
- R13. Copy and content guidelines
- R14. Mobile-first layout rules
- R15. Anti-patterns section (three-column DO NOT / DO INSTEAD / WHY)
- R16. Homepage as north star reference
- R17. Quick reference cheat sheet

## Scope Boundaries

- **In scope**: Writing DESIGN.md, updating CLAUDE.md reference, archiving superseded docs
- **Out of scope**: Refactoring existing pages to match the new system
- **Out of scope**: Creative workspace mode for AI Videos/Images pages
- **Out of scope**: Dark mode (light mode only — remove dark mode tokens from DESIGN.md)
- **Out of scope**: Changing actual CSS/Tailwind config files (the document describes what IS, decisions about what SHOULD change are flagged for future work)

## Context & Research

### Relevant Code and Patterns

- `tailwind.config.ts` — All color tokens, font families, border radius, animations, keyframes
- `src/app/globals.css` — CSS custom properties (HSL semantic tokens, brand hex, marketing tokens, sidebar tokens)
- `src/app/fonts.ts` — Google Font loading (Saira Semi Condensed + Montserrat)
- `src/components/ui/` — 19 shadcn components (button, card, input, badge, dialog, sheet, etc.)
- `src/lib/animations.ts` — Framer Motion transition/variant definitions
- `src/app/(marketing)/page.tsx` — Homepage (north star reference)
- `src/components/marketing/` — Marketing components (header, footer, carousel)
- `components.json` — shadcn config (new-york style, slate base)

### Institutional Learnings

- **Marketing tokens exist for a reason**: HSL conversion causes visible color drift from Figma hex values. `bg-muted` ≠ `#EAEBF2`. The project created `--marketing-*` CSS variables to solve this. (see `docs/solutions/best-practices/2026-03-25-marketing-design-tokens-extraction.md`)
- **7 responsive patterns established**: Fluid padding scale, tiered max-widths, responsive typography, full-width mobile CTAs, ScaledComposition wrapper, Server Component extraction, accessibility baseline. (see `docs/solutions/best-practices/2026-03-25-marketing-pages-mobile-responsive-patterns.md`)
- **Flex layout gotchas**: Fragment children in flex parents create unexpected layout items; percentage-width children need sized parents. (see `docs/solutions/ui-bugs/`)
- **Studio panel pattern**: 340px fixed left + flexible right for form+gallery layouts. (see `docs/solutions/architecture-decisions/ai-studio-horizontal-panel-layout-restructure.md`)
- **Never use `next/dynamic` with `{ ssr: false }` in Server Components**

### External References (from brainstorm research)

- **AI-agent-optimized docs**: Tables with Usage column, exact values not ranges, DO/DON'T with code examples, keep under ~400 lines for context window efficiency (Google Stitch design-md format)
- **Three-column anti-patterns**: DO NOT | DO INSTEAD | WHY — most effective format for constraining AI output (Carbon Design System pattern)
- **Component documentation**: What it is, when to use, when NOT to use, anatomy, variants table, states (GOV.UK, Carbon)
- **Motion tokens**: fast (150ms), normal (300ms), slow (500ms) with productive/expressive easing (Carbon)
- **Accessibility**: Red #FF3C51 on white = ~3.9:1 contrast ratio — fails WCAG AA for small text. Must document minimum font size/weight for red-on-white.

## Key Technical Decisions

- **Token unification — prescriptive voice, not migration instructions**: DESIGN.md documents only the canonical semantic tokens (`bg-primary`, `text-foreground`, etc.) as the single correct system. The `marketing-*` tokens are NOT mentioned in DESIGN.md at all — their existence is a code-level implementation detail, not a design system concern. If an AI agent is writing new code or modifying existing code, it uses semantic tokens. Period. The fact that some marketing pages currently use `marketing-*` tokens is out of scope (existing page refactoring is excluded). This avoids the "which one do I use?" confusion that a "current vs target" framing would create. The HSL-to-hex drift (institutional learning: `bg-muted` ≠ `#EAEBF2`) is addressed by documenting the exact hex values alongside each semantic token — AI agents use the semantic class, and the hex is reference-only for visual verification.
- **Border radius unification**: DESIGN.md prescribes `rounded-lg` (10px) for all containers and `rounded-[8px]` for buttons. The current `rounded-[4px]` on dashboard cards is NOT mentioned in DESIGN.md — the document states the canonical system, not the current deviations. This matches the homepage north star.
- **Document voice — prescriptive only**: DESIGN.md describes what TO DO, never "what currently exists but should change." Migration notes, deviation callouts, and "current vs desired" framing are excluded. This prevents AI agents from accidentally treating migration notes as instructions to refactor existing code (violating the out-of-scope boundary). The anti-patterns section covers what NOT to do.
- **Document structure**: 14 sections following the order: Overview → Colors → Typography → Spacing → Radius → Shadows → Components → Icons → Motion → States → Data Viz → Copy → Mobile → Anti-Patterns → Quick Reference. Tokens/foundations before components (Carbon/Material convention).
- **File location**: `DESIGN.md` at project root (same level as `CLAUDE.md`) for maximum AI agent visibility. Claude Code auto-reads CLAUDE.md but not DESIGN.md — the reference line in CLAUDE.md (`Follow DESIGN.md for all visual decisions`) is critical for AI agent discovery.
- **Shadows — homepage custom shadows ARE the canonical system**: The origin requirement R8 says "Tailwind defaults only," but the homepage north star (R16) uses specific custom shadows (e.g., `shadow-[0px_10px_15px_rgba(255,60,81,0.2)]` on primary buttons, `shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]` on cards). Since the homepage IS the north star and the user wants "highly opinionated / one look per component," DESIGN.md documents the homepage's exact shadow values as the canonical component shadows. Tailwind defaults (`shadow-sm`, `shadow-md`) are used only for contexts not covered by a specific component spec (e.g., generic utility shadows).
- **No dark mode section**: Light mode only per user decision. Dark mode tokens in globals.css remain in code but are not documented in DESIGN.md.

## Open Questions

### Resolved During Planning

- **Should DESIGN.md describe current state or desired state?**: Desired state only. DESIGN.md is purely prescriptive — it states what the canonical system IS, not what deviations exist in current code. This prevents AI agents from treating migration notes as refactoring instructions (see Key Technical Decisions: "Document voice"). An AI agent writing new code follows DESIGN.md unconditionally; existing code that deviates is a separate migration task.
- **What about the premature `docs/DESIGN.md` created by research agent?**: Delete it. It wasn't built to the requirements spec.
- **Should component specs include the homepage's custom shadow values?**: Yes. The homepage IS the north star, so its exact shadows are the canonical component shadows (see Key Technical Decisions: "Shadows"). Tailwind defaults are fallback for unspecified contexts only.
- **Should component specs reference shadcn/ui's variant system or override it?** (promoted from Deferred): Reference the existing shadcn variant system. DESIGN.md documents which variant to use for each context (e.g., Button: `default` variant for primary CTAs, `outline` for secondary, `ghost` for tertiary). It does not override shadcn's CVA definitions — it prescribes which variant + which additional classes produce the canonical look.
- **Which components to document?** (promoted from Deferred): Document all 19 existing components in `src/components/ui/` plus Sonner toast. For components the codebase lacks (Checkbox, RadioGroup, Tooltip, etc.), do NOT document them — agents should add them via shadcn CLI when needed, which auto-applies the project's theme.

### Deferred to Implementation

- **Exact WCAG contrast ratios for all color pairs**: Calculate during writing. Key pair to verify: Red #FF3C51 on white (~3.9:1, likely fails AA for body text). Document minimum font size/weight for red-on-white usage.
- **Sonner toast exact configuration**: Read the existing Sonner setup in the codebase during implementation to document the canonical position, theme, and options.

## Implementation Units

- [ ] **Unit 1: Clean up and prepare**

**Goal:** Remove the premature `docs/DESIGN.md` and prepare the workspace.

**Requirements:** R1

**Dependencies:** None

**Files:**
- Delete: `docs/DESIGN.md` (premature file created by research agent)

**Approach:**
- Delete the prematurely created file
- Verify `docs/DESIGN-GUIDE.md` and `docs/archive/design/UI-DESIGN-SPEC.md` still exist as reference material for the next unit

**Verification:**
- `docs/DESIGN.md` no longer exists
- Reference files are intact

---

- [ ] **Unit 2: Write DESIGN.md — Foundations (Sections 1-6)**

**Goal:** Create the first half of DESIGN.md covering the foundational tokens: overview, colors, typography, spacing, border radius, and shadows.

**Requirements:** R1, R2, R3, R4, R5, R6, R8, R16

**Dependencies:** Unit 1

**Files:**
- Create: `DESIGN.md` (project root)
- Read (reference only): `tailwind.config.ts`, `src/app/globals.css`, `src/app/fonts.ts`, `docs/DESIGN-GUIDE.md`, `src/app/(marketing)/page.tsx`

**Approach:**
- Start with a concise overview: what this file is, who it's for (AI agents), the homepage as north star, and a clear statement: "This document is purely prescriptive. Use these values for all new UI work."
- Color system: single canonical table (Token → CSS Variable → Hex → Tailwind Class → Usage). Do NOT mention `marketing-*` tokens — only semantic tokens exist in the design system. Include brand colors, semantic tokens, status colors (success/warning/destructive/info with bg tints), neutral scale. Add accessibility notes for red-on-white contrast with minimum font size/weight guidance.
- Typography: table per role (display, h1-h4, body-lg, body, body-sm, caption, overline) with columns for Size, Weight, Line Height, Letter Spacing, Font Family, Tailwind Classes. Include responsive size variants.
- Spacing: document the 4px grid values used in the app (4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80px). Section spacing, card padding, component gaps. Internal padding < external gap rule.
- Border radius: single table — containers get `rounded-lg`, buttons get `rounded-[8px]`, badges get `rounded-full`. No migration notes — just state the canonical values.
- Shadows: document the homepage's exact shadow values as canonical component shadows (primary button shadow, card shadow, dropdown shadow). Tailwind defaults (`shadow-sm`, `shadow-md`) as fallback for unspecified contexts only.

**Patterns to follow:**
- `docs/DESIGN-GUIDE.md` for existing table structures
- Three-column format from Carbon Design System research
- Homepage component extraction from brainstorm research

**Test scenarios:**
- Every token has all five columns filled (Token, CSS Variable, Hex, Tailwind, Usage)
- No ranges — only exact values
- Responsive typography has explicit mobile/tablet/desktop columns

**Verification:**
- DESIGN.md exists at project root with sections 1-6 complete
- All color tokens from globals.css are represented
- Typography scale covers every heading level + body variants

---

- [ ] **Unit 3: Write DESIGN.md — Components (Section 7)**

**Goal:** Add the highly opinionated component specs section.

**Requirements:** R7, R16

**Dependencies:** Unit 2

**Files:**
- Modify: `DESIGN.md`
- Read (reference only): `src/components/ui/button.tsx`, `src/components/ui/card.tsx`, `src/components/ui/input.tsx`, `src/components/ui/badge.tsx`, `src/components/ui/dialog.tsx`, `src/components/ui/tabs.tsx`, `src/components/ui/select.tsx`, homepage components

**Approach:**
- Document each component with: exact Tailwind classes for the canonical look, states (hover, focus, disabled, loading), sizes, "when to use"
- Components to cover: Button (primary/secondary/ghost/destructive), Card, Input, Textarea, Badge, Dialog/Modal, Dropdown Menu, Tabs, Select, Sheet (sidebar), Separator, Switch, Label
- Derive the canonical look from the homepage patterns (the north star)
- One canonical look per component — minimal variants, maximum consistency
- Include Sonner toast configuration

**Approach detail — shadcn variant mapping:**
- Do NOT override shadcn CVA definitions. Instead, document which variant + which additional Tailwind classes produce the canonical look. Example: "Button (primary): shadcn `default` variant + `shadow-[0px_10px_15px_rgba(255,60,81,0.2)]`"
- For components where the shadcn default already matches the north star, just reference the variant name
- For components where additional classes are needed (e.g., homepage button shadow), document the full class string

**Patterns to follow:**
- Homepage button: `bg-primary text-white font-bold rounded-[8px] px-6 py-3 text-lg shadow-[0px_10px_15px_rgba(255,60,81,0.2)]`
- Homepage card: `bg-white rounded-lg shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)] p-6 hover:shadow-[0px_30px_40px_0px_rgba(0,0,0,0.1)] hover:-translate-y-1 transition-all duration-300`
- GOV.UK component documentation format (what/when/when-not/anatomy/variants/states)

**Test scenarios:**
- Every component has exact Tailwind classes, not prose descriptions
- Every interactive component has hover, focus, and disabled states
- Button has loading state pattern (spinner replaces label)

**Verification:**
- All 14+ components documented with copy-paste-ready Tailwind classes
- States are explicit for each component

---

- [ ] **Unit 4: Write DESIGN.md — Systems (Sections 8-14)**

**Goal:** Add icons, motion, loading/empty/error states, data viz palette, copy guidelines, mobile rules, and anti-patterns.

**Requirements:** R9, R10, R11, R12, R13, R14, R15

**Dependencies:** Unit 2

**Files:**
- Modify: `DESIGN.md`
- Read (reference only): `src/lib/animations.ts`, `docs/solutions/best-practices/2026-03-25-marketing-pages-mobile-responsive-patterns.md`

**Approach:**
- **Icons (R9)**: Lucide only, sizing table (16/20/24px), stroke width convention
- **Motion (R10)**: Duration tokens (fast/normal/slow), `ease-out` default, what to animate vs not, reduced motion rule, performance rule (transform+opacity only)
- **Loading states (R11)**: Skeleton pattern (`animate-pulse bg-muted rounded`), spinner pattern, empty state structure (heading + description + CTA, centered, max-w-[400px]), error state levels (field/section/page/toast) with exact classes
- **Data viz (R12)**: 6-color palette table (Red #FF3C51, Navy #12122E, Teal #1A7F7F, Purple #7B3FF2, Amber #FFD600, Slate #6A7282), area fill at 60% opacity, rules for sequential/diverging data
- **Copy (R13)**: Sentence case everywhere, button label rules (verb/verb+noun, max 3 words), truncation rules, tone for errors/success/empty/loading
- **Mobile (R14)**: Touch targets (44x44px min), responsive behavior table per component type (nav, grid, cards, tables, modals, forms), 7 responsive patterns from institutional learnings, breakpoints documented
- **Anti-patterns (R15)**: Three-column table (DO NOT / DO INSTEAD / WHY) covering colors, typography, layout, components, and common AI agent mistakes

**Patterns to follow:**
- Carbon Design System motion token structure
- Institutional learnings for responsive patterns
- Three-column anti-patterns format from brainstorm research

**Test scenarios:**
- Anti-patterns section has at least 10 entries covering the most common AI agent mistakes
- Every loading/empty/error pattern has exact Tailwind classes
- Mobile section has a responsive behavior table covering all major component types

**Verification:**
- All 7 remaining sections complete
- Anti-patterns are specific with code examples for both wrong and right
- Mobile patterns are concrete (not just "make it responsive")

---

- [ ] **Unit 5: Write DESIGN.md — Quick Reference + Final Review**

**Goal:** Add the quick reference cheat sheet and do a final quality pass on the complete document.

**Requirements:** R17, R1 (quality bar)

**Dependencies:** Units 2, 3, 4

**Files:**
- Modify: `DESIGN.md`

**Approach:**
- Quick reference: single table with the 15-20 most-used tokens, classes, and patterns
- Final review checklist:
  - Every token has a Tailwind class mapping
  - No prose where a table would be clearer
  - No ranges — only exact values
  - Every component has copy-paste-ready classes
  - Anti-patterns cover all CLAUDE.md "NEVER use" rules
  - Homepage patterns are reflected in component specs
  - Document is scannable — an AI agent can find any answer in <3 seconds
- Check total line count — aim for 300-500 lines (comprehensive but within context window efficiency)

**Verification:**
- Quick reference section exists at the bottom
- Document passes the quality checklist
- An AI agent reading this document alone could produce consistent A47-branded UI

---

- [ ] **Unit 6: Update CLAUDE.md and archive superseded docs**

**Goal:** Replace the inline design section in CLAUDE.md with a reference to DESIGN.md. Archive superseded design docs.

**Requirements:** R1

**Dependencies:** Unit 5

**Files:**
- Modify: `CLAUDE.md`
- Move: `docs/DESIGN-GUIDE.md` → `docs/archive/design/DESIGN-GUIDE.md`

**Approach:**
- In CLAUDE.md, replace the "Design System (Redesign Feb 2026)" section with a prominent reference. Place it early and clearly:
  ```
  ## Design System
  **All visual decisions**: Follow [DESIGN.md](DESIGN.md) — colors, typography, spacing, components, motion, mobile patterns, anti-patterns. DESIGN.md is the single source of truth for all UI work.
  ```
- Remove ALL inline design rules from CLAUDE.md (colors, fonts, "NEVER use" rules, component specs, card radius, etc.) — DESIGN.md now covers everything including anti-patterns. No duplication.
- Keep the reference doc link to DESIGN.md in the reference docs list at the top of CLAUDE.md
- Move `docs/DESIGN-GUIDE.md` to `docs/archive/design/` since DESIGN.md supersedes it
- `docs/archive/design/UI-DESIGN-SPEC.md` is already archived — no action needed

**Verification:**
- CLAUDE.md no longer has inline design rules (colors, fonts, component specs)
- CLAUDE.md references DESIGN.md
- `docs/DESIGN-GUIDE.md` is archived
- No design rules are duplicated between CLAUDE.md and DESIGN.md

## System-Wide Impact

- **AI agent discovery chain**: Claude Code auto-reads CLAUDE.md at session start. DESIGN.md is NOT auto-read. The discovery chain is: CLAUDE.md → reference line "Follow DESIGN.md for all visual decisions" → agent reads DESIGN.md when doing UI work. If the reference line is missing or vague, agents will miss the design system entirely. Unit 6 must make this reference prominent (not buried in a list of links).
- **Prescriptive voice prevents accidental refactoring**: Because DESIGN.md states the canonical system without mentioning current deviations, an AI agent cannot confuse "migrate dashboard cards to `rounded-lg`" as an instruction to refactor. It simply uses `rounded-lg` for new work. Existing code that uses `rounded-[4px]` is left alone unless the user explicitly asks for a migration.
- **Component code vs. DESIGN.md divergence**: Some existing shadcn components (e.g., `button.tsx` default variant) may produce slightly different output than what DESIGN.md prescribes. When an agent reads both the component source and DESIGN.md, DESIGN.md wins for new work. The anti-patterns section should include: "DO NOT copy classes from existing component files if they differ from DESIGN.md — DESIGN.md is the source of truth."
- **Marketing pages working with semantic tokens**: AI agents writing new marketing page sections will use semantic tokens per DESIGN.md. If the semantic HSL value produces a visibly different color than the Figma hex, this is a CSS config issue to fix in `globals.css` (out of scope for this plan), not a DESIGN.md issue. DESIGN.md documents the hex as reference so agents can verify visually.

## Risks & Dependencies

- **Document length vs. comprehensiveness**: If DESIGN.md exceeds ~500 lines, it may be too large for some AI context windows. Mitigated by keeping entries terse (tables, not paragraphs) and the quick reference section at the bottom. Target: 300-450 lines.
- **Prescriptive voice may surprise agents on existing code**: An agent asked to "fix the card styling on this page" might apply the canonical `rounded-lg` to a page that currently uses `rounded-[4px]`, which could be the right behavior OR an unwanted change depending on the user's intent. Mitigated by: this is actually the desired behavior — the design system IS the target state. If the user wants to preserve existing styling, they can say so.
- **Homepage as north star may evolve**: If the homepage is redesigned, DESIGN.md needs updating. Mitigated by deriving design tokens from the homepage rather than hardcoding screenshots.
- **CLAUDE.md reference visibility**: If the reference to DESIGN.md in CLAUDE.md is buried or unclear, agents may never discover it. Mitigated by placing the reference prominently at the top of the Design System section, not inline with other doc links.

## Sources & References

- **Origin document:** [docs/brainstorms/2026-03-26-master-design-system-requirements.md](docs/brainstorms/2026-03-26-master-design-system-requirements.md)
- Related code: `tailwind.config.ts`, `src/app/globals.css`, `src/app/fonts.ts`, `src/components/ui/`
- Related docs: `docs/DESIGN-GUIDE.md`, `docs/archive/design/UI-DESIGN-SPEC.md`
- Institutional learnings: `docs/solutions/best-practices/2026-03-25-marketing-design-tokens-extraction.md`, `docs/solutions/best-practices/2026-03-25-marketing-pages-mobile-responsive-patterns.md`
- External: Carbon Design System, Google Stitch design-md, GOV.UK component docs, Material Design 3
