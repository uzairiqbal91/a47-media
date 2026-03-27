---
date: 2026-03-26
topic: master-design-system
---

# A47 Media — Master Design System (DESIGN.md)

## Problem Frame

A47 Media has design foundations scattered across `globals.css`, `tailwind.config.ts`, CLAUDE.md rules, and an archived `UI-DESIGN-SPEC.md`. There is no single authoritative design system document. This causes:

- AI agents produce inconsistent UI (wrong colors, wrong radius, glassmorphism, hardcoded neutrals)
- Marketing pages use `marketing-*` tokens while dashboard uses `bg-primary` — same colors, different names
- Mobile layouts are "shrunk desktop" rather than purpose-built
- No documented patterns for loading states, empty states, error states, data viz, or copy guidelines
- Design rules in CLAUDE.md are defensive ("don't do X") rather than prescriptive ("always do X")

The homepage represents A47 at its best — bold, energetic, polished. The rest of the app should match that standard.

## Requirements

### R1. Single authoritative DESIGN.md at project root
- One flat markdown file, no size cap
- Primary audience: AI coding agents (Claude, Cursor, etc.)
- Structured for machine parsing: tables over prose, exact values over ranges, code blocks for copy-paste patterns
- Replaces the design system section in CLAUDE.md (CLAUDE.md should reference DESIGN.md instead of duplicating rules)

### R2. Unified token system
- Merge all `marketing-*` tokens into the existing semantic token system (`bg-primary`, `text-foreground`, etc.)
- Eliminate dual naming — one name per color, used everywhere (marketing pages + dashboard + all pages)
- Document the full token-to-Tailwind-class mapping in a table with columns: Token, CSS Variable, Hex, Tailwind Class, Usage
- Base tokens (`a47-red`, `a47-navy`) are for reference only — never used directly in components

### R3. Complete color system
- Brand colors: Red (#FF3C51) + Navy (#12122E) as primary/secondary
- Status colors: success, warning, destructive, info — each with a background tint variant
- Neutral scale: document 5-7 shades for backgrounds, borders, muted text
- Accessibility notes: document contrast ratios for primary color pairs, flag any that fail WCAG AA
- All colors specified as HSL in CSS variables (existing convention) with hex reference

### R4. Typography scale
- Two font families: Saira Semi Condensed (headings/display) + Montserrat (body/UI)
- Define exact sizes, weights, line-heights, and letter-spacing for: display, h1-h4, body-lg, body, body-sm, caption, overline
- Responsive variants where sizes change at breakpoints
- Specify which font family applies to each level

### R5. Spacing system
- 4px base grid (maps to Tailwind's spacing scale)
- Document the canonical spacing values used in the app
- Define rules: internal padding < external margin/gap
- Section spacing, card padding, component gaps — all prescribed

### R6. Single border radius
- One canonical radius: `rounded-lg` (var(--radius), 10px)
- Applied to all cards, inputs, modals, dropdowns — no exceptions
- Buttons: `rounded-[8px]` (the homepage standard)
- Badges/pills: `rounded-full`

### R7. Highly opinionated component specs
- One canonical look per component: Button, Card, Input, Badge, Modal/Dialog, Dropdown, Tabs, Table, Toast
- Each component documented with: exact Tailwind classes, states (hover, focus, disabled, loading), sizes, and "when to use"
- Component styles derived from homepage patterns (the north star)
- No variant proliferation — minimal variants, maximum consistency

### R8. Shadows
- Use Tailwind defaults only: `shadow-sm`, `shadow-md`, `shadow-lg`
- Document which shadow level applies to which component type

### R9. Iconography
- Lucide React only
- Document icon sizing conventions (16px inline, 20px buttons, 24px standalone)
- No custom icons, no other icon libraries

### R10. Purposeful motion system
- Duration tokens: fast (150ms), normal (300ms), slow (500ms)
- Easing: `ease-out` as default
- Document what gets animated: hover states, state changes, entrances, loading feedback
- Document what does NOT get animated: layout shifts, color changes on static elements
- Always respect `prefers-reduced-motion`
- Animate `transform` and `opacity` only (never `width`, `height`, `top`, `left`)

### R11. Loading, empty, and error state patterns
- Skeleton loaders: `animate-pulse bg-muted rounded` blocks matching page layout
- Empty states: structured as heading + description + CTA button, centered, max-w-[400px]
- Error states: field-level, section-level, full-page, toast — each with canonical pattern
- Loading buttons: spinner replaces label, button width maintained

### R12. Data visualization color palette
- Fixed 6-color chart palette derived from brand: Red, Navy, Teal, Purple, Amber, Slate
- Rules: never use color alone for meaning, 60% opacity for fills, 100% for lines
- Sequential data: single-hue gradient
- Diverging data: two-hue gradient through neutral

### R13. Copy and content guidelines
- Sentence case everywhere (headings, buttons, nav, labels)
- Button labels: verb or verb+noun, max 3 words ("Create video", "Save", "Delete workspace")
- Truncation: `truncate` with `title` for single-line, `line-clamp-2/3` for multi-line, never truncate errors/buttons/nav
- Error messages: calm, specific, actionable
- Success messages: brief, confirmatory
- Empty states: helpful, encouraging
- No "Loading..." text — use skeletons

### R14. Mobile-first layout rules
- Purpose-built mobile layouts, not shrunk desktop
- Touch targets: minimum 44x44px (`min-h-[44px] min-w-[44px]`)
- Single column below `md:` breakpoint
- Tables become card views on mobile
- Modals become full-screen on mobile
- Standard Tailwind breakpoints: sm (640), md (768), lg (1024), xl (1280)
- Document responsive behavior for each component type

### R15. Anti-patterns section
- Dedicated section with three-column table format: DO NOT | DO INSTEAD | WHY
- Cover: banned color patterns, banned layout patterns, banned typography patterns, banned component patterns
- Include code examples for both wrong and right
- Subsumes and replaces the "NEVER use" rules currently in CLAUDE.md

### R16. Homepage as north star reference
- DESIGN.md explicitly references the homepage (`/(marketing)/page.tsx`) as the visual benchmark
- Component specs derived from homepage patterns (button shadows, card styles, section rhythm)
- Any page in the app should feel like it belongs on the same site as the homepage

### R17. Quick reference section
- Cheat sheet at the bottom of DESIGN.md
- Most-used tokens, classes, and patterns in a single scannable table
- Optimized for AI agents doing quick lookups

## Success Criteria

- An AI agent reading only DESIGN.md can produce UI that is visually indistinguishable from the homepage's level of polish
- No design decisions require guesswork — every token, component, and pattern has one prescribed answer
- The CLAUDE.md design section can be replaced with a single line: "Follow DESIGN.md for all visual decisions"
- Mobile layouts feel purpose-built, not responsive-ified
- Zero use of `marketing-*` tokens after migration — one unified system

## Scope Boundaries

- **In scope**: DESIGN.md document creation, CLAUDE.md design section replacement
- **Out of scope**: Actually refactoring existing pages to match the new system (that's a separate task)
- **Out of scope**: Creative workspace mode for AI Videos/Images pages (deferred)
- **Out of scope**: Dark mode (light mode only)
- **Out of scope**: Design tool files (Figma, Sketch) — this is a code-facing document

## Key Decisions

- **Unified token system**: One set of semantic tokens for all pages, no marketing-specific tokens
- **Light mode only**: No dark mode support needed
- **Highly opinionated**: One canonical look per component, minimal variants
- **AI-agent-first**: Tables, exact values, code blocks — optimized for machine parsing over human aesthetics
- **Homepage as north star**: All component specs derived from homepage patterns
- **Bold & energetic aesthetic**: Red/navy signature, speed/AI-first identity

## Dependencies / Assumptions

- The homepage design is considered stable and representative of the desired aesthetic
- shadcn/ui remains the component foundation (Radix primitives + Tailwind)
- Tailwind CSS v3.4 configuration continues as-is (no migration to v4 planned)

## Outstanding Questions

### Deferred to Planning
- [Affects R2][Technical] What's the migration path for removing `marketing-*` tokens without breaking existing pages?
- [Affects R7][Needs research] Should component specs reference shadcn/ui's existing variant system or override it entirely?
- [Affects R14][Needs research] Which specific dashboard pages have the worst mobile experience and should be prioritized for mobile-first patterns?
- [Affects R4][Technical] Should the typography scale use Tailwind's text-* utilities or custom font-size classes for precise Figma alignment?
- [Affects R3][Needs research] Exact contrast ratios for all primary color pairs — need to verify which fail WCAG AA and document minimum font sizes for those

## Next Steps

→ `/ce:plan` for structured implementation planning
