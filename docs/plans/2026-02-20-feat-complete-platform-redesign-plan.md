---
title: "feat: Complete Platform Redesign from Figma Make"
type: feat
status: active
date: 2026-02-20
deepened: 2026-02-20
figma: https://www.figma.com/make/mRFvKOIs7NH4XEar8LE58E/A47-Media-Dashboard---Desktop
---

# Complete Platform Redesign from Figma Make

## Enhancement Summary

**Deepened on:** 2026-02-20
**Research agents used:** 12 (Architecture Strategist, Performance Oracle, Security Sentinel, TypeScript Reviewer, Pattern Recognition Specialist, Code Simplicity Reviewer, Best Practices Researcher, Framework Docs Researcher, Spec Flow Analyzer, Font Optimization Researcher, Sidebar Pattern Researcher, Frontend Race Conditions Reviewer)

### Key Improvements
1. **Phase 0 added** — Pre-migration cleanup: rename conflicting files, remove dead dependencies, fix critical security vulnerabilities
2. **Dependency reduction** — Cut recharts, react-hook-form, sonner; motion + lucide-react + cva already installed
3. **Font loading corrected** — Saira Semi Condensed is NOT a variable font; must specify discrete weights
4. **Sidebar pattern specified** — Overlay (not push), CSS transitions, hover intent delays, touch device handling
5. **14 security vulnerabilities identified** — Including CRITICAL open redirect in OAuth callback
6. **22 spec flow gaps identified** — Including 5 existing pages missing from plan, Analytics/Schedule routing unclear
7. **Button migration path defined** — Rename existing Button.tsx before shadcn init to avoid macOS case collision

### New Considerations Discovered
- 476 occurrences of `bg-brand`/`text-brand` across 67 files will ALL change simultaneously in Phase 1
- Step7GenerateContent has 15+ useState hooks — highest regression risk, className-only changes required
- class-variance-authority, lucide-react, zod already in package.json but unused/underused
- gsap, @gsap/react, lenis are dead dependencies (zero imports) — remove for ~200KB savings
- Dark mode must be decided in Phase 1 (CSS variable architecture), not Phase 10 polish
- AnimatePresence for page transitions requires a client boundary wrapper, not converting layout.tsx to client

---

## Overview

Full visual overhaul of the A47 Media Workbench platform based on the Figma Make design at `mRFvKOIs7NH4XEar8LE58E`. This redesign touches **every page** in the application — the public-facing news site, landing page, authentication, and the entire workbench dashboard. The backend logic, AI integration, and Supabase data layer remain untouched; this is a **UI/UX transformation** with the same functional core.

## Problem Statement / Motivation

The current platform uses a teal-branded, glassmorphism-heavy design with Inter font and custom-built UI components. The new design establishes a professional news-media identity with:
- **Red (#FF3C51) + Navy (#12122E)** brand colors
- **Saira Semi Condensed + Montserrat** dual-font system
- **shadcn/ui** component library for consistent, production-ready UI
- **Hover-to-expand sidebar** navigation pattern
- **Clean/flat design** replacing glassmorphism
- Several **new pages** (Landing, Login, Analytics, Sources, Schedule & Automation)
- A **public-facing news website** with dark theme

## Decisions Made

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Scope | Everything (workbench + public news site + landing + login) | Full rebrand |
| New pages | Redesign existing Sources & Automations + visual shell for Analytics | Sources/Automations already have backend logic |
| Component library | Adopt shadcn/ui | Matches Figma design, production-ready |
| Content wizard | Restyle existing, keep all AI logic | Avoid rewiring OpenRouter/Grok integrations |
| Routing | Keep Next.js App Router file-based routing | Adapt Figma SPA patterns to Next.js architecture |

---

## Technical Approach

### Architecture

The redesign follows a **layered approach**: foundation first (theme, fonts, components), then layout shell, then page-by-page restyling. This ensures each phase produces a working application.

The Figma Make source files serve as **design reference** — we extract the visual patterns, colors, typography, and component styles, but adapt them to the existing Next.js + Supabase architecture rather than porting the Vite SPA code directly.

### Key Technical Changes

1. **Theme system**: Replace current Tailwind config (teal brand) with new CSS custom properties matching `theme.css` from Figma
2. **Font system**: Replace Inter with Saira Semi Condensed (headlines) + Montserrat (body)
3. **Component library**: Install shadcn/ui components incrementally (install as needed per phase, not all upfront)
4. **Icon library**: Migrate from inline SVGs to `lucide-react` consistently (already installed, 0 imports currently)
5. **Animation library**: `motion/react` already installed as `motion` v12.34.1 — use directly, do NOT re-install
6. **Charts**: Pure CSS/SVG bar chart for Analytics mock data (no recharts — YAGNI)

### Research Insights

**Dependencies Already Present (do NOT install):**
- `motion` v12.34.1 (provides `motion/react`) — already in package.json
- `lucide-react` v0.574.0 — installed but zero imports across codebase
- `class-variance-authority` v0.7.0 — installed but unused
- `clsx` + `tailwind-merge` — both present, used in existing `cn()` utility
- `zod` v4.3.6 — installed, used in search routes

**Dependencies to Remove (dead code):**
- `gsap`, `@gsap/react`, `lenis` — zero imports, ~200KB wasted
- Investigate: `express`, `openai`, `@google/genai` — may be unused or server-only dead weight

**Dependencies NOT Needed (YAGNI):**
- `recharts` — Analytics page is mock data only; use pure CSS/SVG bar chart
- `react-hook-form` — existing useState-based forms work fine; no complex multi-step validation needed
- `sonner` — no toast requirement in the Figma design; existing error banners suffice

**shadcn/ui `components.json` Configuration:**
```json
{
  "$schema": "https://ui.shadcn.com/schema.json",
  "style": "new-york",
  "rsc": true,
  "tsx": true,
  "tailwind": {
    "config": "tailwind.config.ts",
    "css": "src/app/globals.css",
    "baseColor": "slate",
    "cssVariables": true,
    "prefix": ""
  },
  "aliases": {
    "components": "@/components",
    "utils": "@/lib/utils",
    "ui": "@/components/ui",
    "lib": "@/lib",
    "hooks": "@/hooks"
  }
}
```

**Critical: cn() Path Alias** — shadcn expects `cn()` at `@/lib/utils`. Current location is `@/lib/utils/cn.ts`. Either move the file or configure the alias in `components.json` to point to `@/lib/utils/cn`.

**CSS Variable Architecture (HSL without wrapper):**
```css
:root {
  --background: 240 20% 97%;     /* #F5F6FC (a47-white) */
  --foreground: 240 44% 13%;     /* #12122E (a47-navy) */
  --primary: 346 100% 62%;       /* #FF3C51 (a47-red) */
  --primary-foreground: 0 0% 100%;
  --secondary: 240 44% 13%;      /* #12122E (a47-navy) */
  --secondary-foreground: 0 0% 100%;
  --muted: 220 9% 87%;           /* #DDE0E3 (a47-gray) */
  --muted-foreground: 240 5% 40%;
  --card: 0 0% 100%;
  --card-foreground: 240 44% 13%;
  --border: 220 9% 87%;
  --ring: 346 100% 62%;
  --sidebar-background: 240 44% 13%;
  --sidebar-foreground: 0 0% 100%;
  --sidebar-primary: 346 100% 62%;
  --sidebar-accent: 240 50% 19%;
}
```

**Dark Mode Decision:** Must be made in Phase 1. If supporting dark mode, the CSS variable architecture must include `.dark` class overrides from day one. If NOT supporting dark mode (recommended — cuts CSS testing in half), skip the `.dark` block entirely. The Figma design's dark tokens exist but doubling every color definition adds significant complexity for no current user requirement.

---

## Implementation Phases

### Phase 0: Pre-Migration Cleanup

**Goal**: Remove dead code, fix naming conflicts, and address critical security issues before any UI work begins.

#### Tasks

- [ ] **Remove dead dependencies** — `gsap`, `@gsap/react`, `lenis` (zero imports, ~200KB savings). Verify `express`, `openai`, `@google/genai` usage and remove if dead.
  - File: `package.json`
- [ ] **Rename existing Button.tsx** — Rename `src/components/ui/Button.tsx` to `src/components/ui/LegacyButton.tsx`. Update all 28 import sites. This prevents a case-insensitive collision when shadcn generates `button.tsx`.
  - File: `src/components/ui/Button.tsx` → `src/components/ui/LegacyButton.tsx`
  - Update imports in 28 files
- [ ] **Fix CRITICAL open redirect** — `src/app/auth/callback/route.ts` accepts unvalidated `next` parameter. Sanitize to only allow relative paths starting with `/`.
  ```typescript
  const next = requestUrl.searchParams.get('next') ?? '/dashboard'
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard'
  ```
- [ ] **Remove exposed API key** — `NEXT_PUBLIC_GEMINI_API_KEY` in `next.config.js`. Move to server-side only or remove if unused.
- [ ] **Audit `any` types in critical paths** — `parseAIResponse()` returns `any` (should be `unknown`), `PipelineResult.data` is `any`, `database.ts` has `json_payload: LensJson | any`. Fix the most egregious ones.
  - Files: `src/lib/ai/openrouter.ts`, `src/types/database.ts`

#### Research Insights

**Security Findings (from Security Sentinel — 14 total):**
- CRITICAL: Open redirect in OAuth callback (`/auth/callback/route.ts`) — `next` param not validated
- HIGH: XSS via rendered markdown (no `rehype-sanitize`) — add sanitization when implementing markdown views
- HIGH: No security headers (CSP, X-Frame-Options, etc.) — add `next.config.js` headers config
- HIGH: `NEXT_PUBLIC_GEMINI_API_KEY` exposed client-side
- MEDIUM: Hardcoded IP `72.62.254.27` for Figma proxy — move to env var

**TypeScript Cleanup Priorities:**
- `parseAIResponse()` return type: `any` → `unknown` (forces callers to validate)
- Library page: `any[]` for articles and runs → explicit view model types
- Database types: Replace `| any` patterns with proper union types

**Success criteria**: No dead dependencies, Button naming conflict resolved, critical security vulnerability fixed, build still passes.

---

### Phase 1: Foundation (Theme, Fonts, Components)

**Goal**: Establish the new design system foundation without breaking existing pages.

#### Tasks

- [ ] **Install shadcn/ui** — Run `npx shadcn@latest init` with components.json config above. Install only `button` and `card` initially (more components installed per-phase as needed).
  - Files: `package.json`, `components.json`, `src/components/ui/button.tsx`, `src/components/ui/card.tsx`
- [ ] **Update Tailwind config** — Replace teal brand colors with new palette, add shadcn color mappings
  - `--a47-navy-dark: #0A0A1F`, `--a47-navy: #12122E`, `--a47-navy-light: #1C1C47`
  - `--a47-red: #FF3C51`, `--a47-red-hover: #E7000B`
  - `--a47-white: #F5F6FC`, `--a47-gray: #DDE0E3`
  - Add: `background: "hsl(var(--background))"`, `foreground: "hsl(var(--foreground))"`, `primary: "hsl(var(--primary))"`, etc.
  - File: `tailwind.config.ts`
- [ ] **Add CSS theme variables** — Port `theme.css` from Figma using HSL values without wrapper (see CSS Variable Architecture above). Map existing `--brand` → `--primary`, `--brand-surface` → `--muted`.
  - File: `src/app/globals.css`
- [ ] **Add fonts via next/font/google** — Saira Semi Condensed (weights: 400, 600, 700, 800) + Montserrat (variable font, single file). Apply as CSS variables on `<html>`.
  - File: `src/app/fonts.ts` (new) + update `src/app/layout.tsx`
- [ ] **Create A47Logo component** — Red square badge with "A47" text, `icon` and `full` variants
  - File: `src/components/brand/A47Logo.tsx`
- [ ] **Verify cn() utility path** — Ensure `src/lib/utils/cn.ts` is accessible at the alias configured in `components.json`
  - File: `src/lib/utils/cn.ts`
- [ ] **Create brand `--brand` → `--primary` migration map** — Document the 476 occurrences of `bg-brand`/`text-brand` across 67 files. These will be migrated page-by-page in subsequent phases (not all at once).

#### Research Insights

**Font Loading (CRITICAL — Saira Semi Condensed is NOT a variable font):**
```typescript
// src/app/fonts.ts
import { Saira_Semi_Condensed, Montserrat } from 'next/font/google'

export const sairaSemiCondensed = Saira_Semi_Condensed({
  subsets: ['latin'],
  weight: ['400', '600', '700', '800'],  // MUST specify — not variable
  display: 'swap',
  variable: '--font-saira-sc',
})

export const montserrat = Montserrat({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-montserrat',  // Variable font — single file covers all weights
})
```

```typescript
// src/app/layout.tsx
import { sairaSemiCondensed, montserrat } from './fonts'

<html className={`${sairaSemiCondensed.variable} ${montserrat.variable}`}>
```

```css
/* Base font rules in globals.css */
body { font-family: var(--font-montserrat), sans-serif; }
h1, h2, h3, h4, h5, h6 { font-family: var(--font-saira-sc), sans-serif; }
```

**shadcn Button Extension with Custom Variants:**
```typescript
// After installing shadcn button, extend with project-specific variants
const buttonVariants = cva("...", {
  variants: {
    variant: {
      default: "bg-primary text-primary-foreground hover:bg-primary/90",
      secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
      ghost: "hover:bg-accent hover:text-accent-foreground",
      outline: "border border-input bg-background hover:bg-accent",
      // Custom A47 variants:
      brand: "bg-[hsl(346,100%,62%)] text-white hover:bg-[hsl(346,100%,48%)]",
      navy: "bg-[hsl(240,44%,13%)] text-white hover:bg-[hsl(240,50%,19%)]",
    },
    size: {
      default: "h-10 px-4 py-2",
      sm: "h-9 rounded-md px-3",
      lg: "h-11 rounded-md px-8",
      icon: "h-10 w-10",
    },
  },
})
```

**Tailwind Config Bridge Pattern:**
```typescript
// tailwind.config.ts — bridge CSS variables to Tailwind classes
theme: {
  extend: {
    colors: {
      background: "hsl(var(--background))",
      foreground: "hsl(var(--foreground))",
      primary: { DEFAULT: "hsl(var(--primary))", foreground: "hsl(var(--primary-foreground))" },
      secondary: { DEFAULT: "hsl(var(--secondary))", foreground: "hsl(var(--secondary-foreground))" },
      muted: { DEFAULT: "hsl(var(--muted))", foreground: "hsl(var(--muted-foreground))" },
      card: { DEFAULT: "hsl(var(--card))", foreground: "hsl(var(--card-foreground))" },
      border: "hsl(var(--border))",
      ring: "hsl(var(--ring))",
      // Keep brand as alias during migration
      brand: "hsl(var(--primary))",
    },
    fontFamily: {
      sans: ['var(--font-montserrat)', 'sans-serif'],
      display: ['var(--font-saira-sc)', 'sans-serif'],
    },
  },
}
```

**Performance Consideration:** Loading only weights 400/600/700/800 for Saira Semi Condensed saves ~400-600KB compared to loading all weights. Never use CSS `@import` for fonts — always use `next/font/google`.

**Success criteria**: All new dependencies installed, theme variables applied, fonts loading correctly (verify no FOUT), shadcn/ui button and card available. Existing pages will have color changes (brand → primary) but remain functional. `npm run build` passes.

---

### Phase 2: Layout Shell (Sidebar + Header)

**Goal**: Replace the current navigation structure with the new hover-to-expand sidebar and redesigned header.

#### Tasks

- [ ] **Install shadcn components** — `dropdown-menu`, `avatar`, `tooltip`, `separator`, `sheet` (for mobile sidebar)
- [ ] **Redesign DashboardNav (Sidebar)** — Dark navy background (`#12122E`), hover-to-expand (80px → 280px), 5 nav items (Dashboard, Create, My Library, House Lens, Templates), red active pill with shadow, "Need Help?" card in expanded state, A47Logo in header
  - File: `src/components/dashboard/DashboardNav.tsx`
  - Reference: `WorkbenchLayout.tsx` from Figma
- [ ] **Redesign DashboardHeader** — White background, page title on left, header metrics (Credits + Lenses counts) in center-right, notification bell with red dot, avatar dropdown (Profile, Settings, Log out with red text)
  - File: `src/components/dashboard/DashboardHeader.tsx`
  - Reference: `WorkbenchLayout.tsx` header section from Figma
- [ ] **Update dashboard layout.tsx** — Change `md:pl-64` to `md:pl-20` (80px collapsed). Keep as server component; wrap children with client boundary for AnimatePresence.
  - File: `src/app/dashboard/layout.tsx`
- [ ] **Mobile sidebar** — Use shadcn `Sheet` component for full-screen slide-in overlay on mobile
- [ ] **Replace inline SVGs** — Migrate the 14 inline SVGs in DashboardNav to `lucide-react` icons
- [ ] **Remove old nav items** — Remove Video, Settings, Help from sidebar (Settings accessible via header dropdown, Help via sidebar card)

#### Research Insights

**Sidebar Hover Pattern (Overlay, Not Push):**
```
Collapsed (80px):     Expanded (280px):
┌──────┐              ┌──────────────────┐
│ ICON │              │ ICON  Dashboard  │  ← Overlays content
│ ICON │              │ ICON  Create     │     (no layout shift)
│ ICON │              │ ICON  Library    │
│      │              │ ICON  Lens       │
│      │              │ ICON  Templates  │
└──────┘              └──────────────────┘
```

**Implementation Pattern:**
- Use CSS `transition: width 200ms ease` on the sidebar container
- Sidebar has `position: fixed` + `z-index: 40` — always overlays content area
- Content area has a static `pl-20` (80px) left padding — never changes
- Inner text/labels use `opacity` + `transition-delay` for staggered reveal
- NO motion/react needed for the sidebar width — CSS transitions are smoother and simpler

**Hover Intent (prevent accidental triggers):**
```typescript
// Use 250ms expand delay, 150ms collapse delay
const expandTimer = useRef<NodeJS.Timeout>()
const collapseTimer = useRef<NodeJS.Timeout>()

const handleMouseEnter = () => {
  clearTimeout(collapseTimer.current)
  expandTimer.current = setTimeout(() => setExpanded(true), 250)
}

const handleMouseLeave = () => {
  clearTimeout(expandTimer.current)
  collapseTimer.current = setTimeout(() => setExpanded(false), 150)
}
```

**Touch Device Handling:**
```css
/* Disable hover expand on touch devices */
@media (hover: hover) and (pointer: fine) {
  .sidebar:hover { width: 280px; }
}
```

**Accessibility Requirements:**
- `aria-expanded` on sidebar container
- `aria-label` on collapsed icon-only buttons
- `role="navigation"` + `aria-label="Main navigation"`
- Focus trap when expanded on keyboard navigation
- `Escape` key to collapse

**AnimatePresence for Page Transitions:**
```typescript
// src/components/dashboard/PageTransitionWrapper.tsx (client component)
'use client'
import { AnimatePresence, motion } from 'motion/react'
import { usePathname } from 'next/navigation'

export function PageTransitionWrapper({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={pathname}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.15 }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  )
}
```

**Performance Note:** Do NOT use motion/react for the sidebar animation itself. CSS transitions perform better for simple width/opacity changes. Reserve motion/react for page transitions and complex orchestrated animations only.

**Z-Index Scale:**
```
z-10: Dropdowns, tooltips
z-20: Sticky headers
z-30: Mobile nav overlay backdrop
z-40: Sidebar (expanded overlay)
z-50: Modals, sheets
```

**Success criteria**: Sidebar hover-expands on desktop with 250ms delay, collapses with 150ms delay. No layout shift when expanding. Mobile uses Sheet component. Header shows page title + avatar dropdown. All dashboard routes still accessible. Touch devices show collapsed sidebar with tap-to-expand.

---

### Phase 3: Dashboard Page

**Goal**: Redesign the main dashboard with welcome banner and article grid.

#### Tasks

- [ ] **Install shadcn components** — `badge`, `input`, `select`, `popover` (for filter dropdown)
- [ ] **Welcome section** — "Welcome back, {userName}" heading (font-display), subtitle, "Schedule & Automate" shortcut link
  - File: `src/app/dashboard/page.tsx`
- [ ] **Trending Sources grid** — 2-col mobile / 3-col desktop grid of article cards with images, category badge, title (font-display), excerpt (font-sans), time + verification score
  - Reference: `Dashboard.tsx` ArticleCard from Figma
- [ ] **Search bar** — Search input with icon for filtering articles
- [ ] **Filter dropdown** — Multi-column overlay: Source Types, Categories, Regions with chip selection, count badges, "Clear All", showing "X of Y articles"
  - Reference: `Dashboard.tsx` filter section from Figma
- [ ] **Quick-create action** — Red arrow button slides in from right on article card hover
- [ ] **Article Detail Page** — In-dashboard article viewer when clicking a card (back button, article content, "Create Content" CTA)
  - File: `src/components/dashboard/ArticleDetailPage.tsx` (new)
  - Reference: `ArticleDetailPage.tsx` from Figma
- [ ] **Load More button** — "Load More" with chevron, end state "That's it?" message
- [ ] **Remove old components** — Remove `StatsStrip.tsx`, `ContentPipeline.tsx`, `TrendingSources.tsx` (functionality absorbed into new dashboard)

#### Research Insights

**Image Loading Performance:**
- Use `next/image` for ALL article images with proper `sizes` attribute
- Apply `content-visibility: auto` on news grid cards for off-screen rendering optimization
- Consider converting the dashboard page from client to server component if feasible (7 parallel Supabase queries could be server-side)

**Article Detail "Create Content" Flow:**
- The "Create Content" CTA should navigate to `/dashboard/create?article={articleId}` — pre-populating the wizard's Step 1
- Verify the wizard's Step1SelectArticle can accept a pre-selected article via URL params

**Quick-Create Arrow — Hover Only on Desktop:**
```css
@media (hover: hover) and (pointer: fine) {
  .article-card:hover .quick-create { transform: translateX(0); opacity: 1; }
}
/* On mobile, show always or use long-press */
```

**Success criteria**: Dashboard shows article grid fetched from Supabase `news` table with working search, filters, pagination, article detail view, and quick-create navigation to wizard.

---

### Phase 4: Library Page

**Goal**: Redesign the unified library with Generated + Saved tabs.

#### Tasks

- [ ] **Install shadcn components** — `tabs`, `switch`, `progress` (if needed for relevance bars)
- [ ] **Tab structure** — Two tabs: "Generated (N)" and "Saved (N)" with red active state, using shadcn Tabs
  - File: `src/app/dashboard/library/page.tsx`
- [ ] **Generated cards** — Title (font-display), format badge (Article/Social Post/Newsletter with Zap icon), Published/Draft status badge, date, lens name, relevance %, trending score
  - Reference: `LibraryPage.tsx` generated section from Figma
- [ ] **Saved cards** — Title (font-sans bold), category + region badges, saved date, arrow on hover
- [ ] **Search + filter** — Search input + filter icon button
- [ ] **Detail view** — Split layout: content preview left (format badge, title, relevance/trending stats, generated content prose, Export button), quick info panel right (format, lens, status)
  - Reference: `LibraryPage.tsx` DetailView from Figma
- [ ] **Wire to Supabase** — Map existing `content_runs` / `artifacts` data to the new card format. Create explicit view model types.

#### Research Insights

**YAGNI Items to Skip:**
- Platform distribution selectors (Twitter/LinkedIn/Facebook icons) — no backend for posting exists
- Scheduling toggle with datetime picker — no scheduling backend
- "Post" button — no publishing API
- These can be added when the actual posting/scheduling feature is built

**View Model Types (TypeScript):**
```typescript
// Create explicit types instead of using any[]
interface LibraryCardViewModel {
  id: string
  title: string
  format: 'Article' | 'Social Post' | 'Newsletter' | 'Audio' | 'Video'
  status: 'Published' | 'Draft'
  date: string
  lensName: string
  relevancePercent?: number
}

function mapRunToViewModel(run: ContentRunRow): LibraryCardViewModel { ... }
```

**Success criteria**: Library shows real generated content and saved articles in the new design. Detail view works with content preview and info panel. No platform/scheduling UI (deferred to future feature).

---

### Phase 5: Content Wizard (Restyle)

**Goal**: Apply the new visual design to the existing 6-step wizard without changing the AI logic.

#### Tasks

- [ ] **Typography update** — Replace all Inter references with font-display (headings) + font-sans (body) across all wizard steps
  - Files: `src/components/wizard/ContentWizard.tsx`, `Step1SelectArticle.tsx`, `Step2SelectLens.tsx`, `Step3SelectFormat.tsx` (if exists), `Step4GenerateAngles.tsx`, `Step6ReviewStoryboard.tsx`, `Step7GenerateContent.tsx`
- [ ] **Color update** — Replace teal brand colors with red `#FF3C51` for CTAs, active states, accents. Navy `#12122E` for secondary elements
- [ ] **Button styles** — Use shadcn Button with new color variants
- [ ] **Card styles** — Use shadcn Card for content sections
- [ ] **Remove glassmorphism** — Replace `.glass`, `.glass-card` classes with clean white cards + subtle borders
- [ ] **Keyword Search panel** — Restyle search results, processing overlay
  - Files: `src/components/wizard/KeywordSearchPanel.tsx`, `SearchResultCard.tsx`, `ProcessingOverlay.tsx`
- [ ] **Content display components** — Restyle all format displays (Blog, Tweet, LinkedIn, Newsletter, Audio, Podcast)
  - Files: `src/components/content-display/*.tsx`

#### Research Insights

**CRITICAL — Step7GenerateContent is Highest Risk:**
- Has 15+ `useState` hooks and multiple `useRef` timers for image polling
- Three-way polling logic (all images present / partial / zero) MUST be preserved exactly
- **Rule: className-only changes.** Do NOT refactor state, extract hooks, or change any logic.
- Test the complete flow (generate → poll → images arrive) after EVERY change to Step7

**Race Condition Risks in Wizard:**
1. Step7 image polling with `setInterval` — ensure cleanup on unmount (already has `useEffect` cleanup, verify it works with new layout)
2. Step navigation during AI generation — verify loading states block premature advancement
3. Content refinement (6 presets) — verify concurrent refinement requests are debounced

**Glassmorphism Removal Scope:**
- 14 files use `.glass-card` — remove per-phase as each page is restyled, not all at once
- Phase 5 handles wizard files only; leave dashboard/library glass-card removal to their respective phases

**Success criteria**: All 6 wizard steps render with the new design. AI generation, search, storyboard editing, and content refinement all still work exactly as before. Step7 image polling verified end-to-end.

---

### Phase 6: House Lens Page

**Goal**: Redesign the House Lens management with new landing page and creation wizards.

#### Tasks

- [ ] **Install shadcn components** — `dialog`, `label`, `textarea`, `scroll-area` (as needed)
- [ ] **Landing page** — Grid of existing lenses as cards with icon, name, description, edit/delete actions. Two creation CTAs: "Answer Questions" and "Upload Samples"
  - File: `src/app/dashboard/lens/page.tsx`
  - Reference: `HouseLensPage.tsx` from Figma
- [ ] **Q&A wizard** — 6 visual steps with animated transitions: Identity & Naming (with color picker), Content Goals, Brand Voice & Personality (tone selector), Target Audience, Editorial Perspective, Review & Test
  - File: `src/components/lens/LensQAWizard.tsx`
- [ ] **Samples wizard** — Upload samples interface with file drag-and-drop
  - File: `src/components/lens/LensSamplesWizard.tsx`
- [ ] **Lens editor** — Collapsible sections for each lens domain, version history panel
  - Files: `src/components/lens/StructuredLensEditor.tsx`, `LensVersionHistory.tsx`
- [ ] **Restyle existing lens components** — Apply new colors/fonts to all lens components
  - Files: `src/components/lens/*.tsx`

**Success criteria**: Lens landing shows real lenses from Supabase. Both creation flows work with new visual design. Editor and version history functional.

---

### Phase 7: Templates, Settings Pages

**Goal**: Redesign Templates and Settings pages.

#### Tasks

- [ ] **Install shadcn components** — `switch`, `select` (if not already installed)
- [ ] **Templates page** — Simple grid of template cards with category icon (Audio/Graphics/Text/Video), image preview, title, description, "Use Template" button, "Browse More" placeholder
  - File: `src/app/dashboard/templates/page.tsx`
  - Reference: `TemplatesPage.tsx` from Figma
- [ ] **Settings page** — 2 tabs: Profile and Preferences
  - **Profile**: Avatar display, personal info form (name, email), account security card (change password with current password verification)
  - **Preferences**: Automation rules dropdown, hot news alerts toggle, content generation alerts toggle
  - File: `src/app/dashboard/settings/page.tsx`
  - Reference: `SettingsPage.tsx` from Figma

#### Research Insights

**YAGNI Items Cut from Settings (Simplicity Review):**
- 200+ interests picker with add modal — over-engineered; start with a simple text tags input or skip entirely
- Avatar randomizer — cosmetic fluff with no user value
- Social platform connections (Twitter/LinkedIn/Facebook/Instagram) — no posting backend exists
- Automation Rules Engine promo card + modal — premature, no rules engine built
- Integrations tab entirely — defer until actual integrations exist

**Analytics Page — Deferred:**
- Analytics was originally in this phase but has been removed. Pure mock data with no backend is wasted effort.
- When real analytics data is available, build the page then.
- The sidebar can include an "Analytics (Coming Soon)" disabled item if desired.

**Settings Persistence:**
- Use localStorage for preferences (toggles, display prefs) — simple, no backend needed
- Profile data (name, email) reads/writes to Supabase `auth.users` metadata
- **Password change MUST verify current password** (security finding)

**Success criteria**: Templates grid renders with real template data. Settings tabs work with localStorage persistence for preferences and Supabase for profile data.

---

### Phase 8: Sources & Schedule Pages (Redesign Existing)

**Goal**: Restyle the existing Articles and Automations pages to match the new Figma design.

#### Tasks

- [ ] **Sources page** — Restyle existing `/dashboard/articles/` to match Figma Sources design: article cards with image + category + priority + verification score, search + filter panel
  - File: `src/app/dashboard/articles/page.tsx`
  - Reference: `SourcesPage.tsx` from Figma
  - Keep existing Supabase `news` table queries
  - Decide: rename route to `/dashboard/sources/` or keep `/dashboard/articles/` (recommend keeping existing route to avoid breaking bookmarks)
- [ ] **Schedule & Automation page** — Restyle existing `/dashboard/automations/` to match Figma: list view of automations with improved cards, creation form with better visual design
  - Files: `src/app/dashboard/automations/page.tsx`, `src/components/automations/AutomationCard.tsx`, `src/components/automations/AutomationForm.tsx`
  - Reference: `ScheduleAutomationWizard.tsx` from Figma
  - Keep existing `/api/automations` backend
- [ ] **Update sidebar** — Add Sources and Schedule & Automation to the sidebar navigation (currently these pages exist but have no sidebar entry per Spec Flow findings)

#### Research Insights

**Missing Sidebar Entries (Spec Flow Finding):**
- Sources, Automations, and Analytics have no sidebar navigation entry in the current plan
- Must add to sidebar nav items or make accessible from another clear path (e.g., Dashboard shortcuts)
- Recommendation: Keep the 5 primary nav items (Dashboard, Create, Library, Lens, Templates) + add Sources and Automations as secondary items below a divider

**5 Existing Pages Not in Plan:**
- `/dashboard/video` — needs decision: remove, redirect, or restyle
- `/dashboard/brand-kit` — needs decision: remove or fold into Settings
- `/dashboard/help` — needs decision: remove or keep as sidebar "Need Help?" card destination
- `/dashboard/history` — this may be the old Library; verify if it's still used
- `/dashboard/articles` — this IS the Sources page being restyled

**Success criteria**: Sources page shows real articles from Supabase with new design. Automation CRUD still works with restyled UI. All pages accessible from navigation.

---

### Phase 9: Landing Page, Login Page, Public News Site

**Goal**: Build the public-facing pages and authentication flow.

#### Tasks

- [ ] **Landing page** — Full marketing homepage: fixed navbar with scroll effect, hero section ("Transform news into Your Content"), philosophy quote section (navy bg), 4-step workflow section, features split section with pipeline mockup, navigation philosophy section, CTA footer (navy bg), bottom footer bar
  - File: `src/app/page.tsx`
  - Reference: `LandingPage.tsx` from Figma
  - Uses `motion/react` for scroll-triggered animations
- [ ] **Login page** — Clean auth form: A47 logo, email/password inputs, Google OAuth button, sign up toggle, "Back to Homepage" link. Wire to existing Supabase auth
  - Files: `src/app/auth/login/page.tsx`, `src/app/auth/sign-up/page.tsx`
  - Reference: `LoginPage.tsx` from Figma
- [ ] **Public news site** — Dark navy themed news website:
  - **Navbar**: Category navigation (Current Affairs, Business, Sports, Lifestyle), Live indicator, Sign In button, hamburger menu
    - File: `src/components/layout/Navbar.tsx` (new)
    - Reference: `Navbar.tsx` from Figma
  - **Ticker**: Scrolling market data bar — use CSS animation (`@keyframes marquee`), NOT motion/react
    - File: `src/components/layout/Ticker.tsx` (new)
    - Reference: `Ticker.tsx` from Figma
  - **Hero section**: Featured article with gradient overlay + trending sidebar
    - File: `src/components/news/HeroSection.tsx` (new)
    - Reference: `HeroSection.tsx` from Figma
  - **News grid**: 4-column article grid with categories, comments, share
    - File: `src/components/news/NewsGrid.tsx` (new)
    - Reference: `NewsGrid.tsx` from Figma
  - **Shorts rail**: Horizontal scrolling video thumbnails with play button overlay
    - File: `src/components/news/ShortsRail.tsx` (new)
    - Reference: `ShortsRail.tsx` from Figma
  - **Footer**: 4-column footer (Brand, Sections, Support, Newsletter), social links, copyright
    - File: `src/components/layout/Footer.tsx` (new)
    - Reference: `Footer.tsx` from Figma

#### Research Insights

**Landing Page Animation Strategy:**
- Use `motion/react` for scroll-triggered section reveals (stagger children with `animation-delay`)
- Use CSS `@keyframes` for the ticker marquee (infinite scroll, hardware-accelerated)
- Use existing CSS `animate-reveal` where possible before reaching for motion/react
- One well-orchestrated page load with staggered reveals creates more impact than scattered micro-interactions

**Login/Auth Security:**
- Validate redirect URLs after OAuth callback (Phase 0 fix must be in place)
- Google OAuth button should use Supabase's `signInWithOAuth({ provider: 'google' })`
- Sign-up toggle between login/register should be client-side routing, not full page navigation
- Add `noValidate` to form to use custom validation UX

**Public News Site to Workbench Flow (Spec Flow Gap):**
- "Sign In" button → redirect to `/auth/login?redirect=/dashboard`
- After auth → redirect to dashboard
- Clear, tested transition between public (dark theme) and workbench (light theme)

**Ticker Performance:**
```css
.ticker-track {
  display: flex;
  animation: marquee 30s linear infinite;
  will-change: transform;
}
@keyframes marquee {
  0% { transform: translateX(0); }
  100% { transform: translateX(-50%); }
}
```

**Success criteria**: Landing page renders with all sections and smooth animations. Login/signup authenticates with Supabase. Public news site renders all sections with mock data (or real articles from Supabase if easy to wire).

---

### Phase 10: Polish & Cleanup

**Goal**: Final consistency pass, dead code removal, and documentation update.

#### Tasks

- [ ] **Remove old CSS utilities** — Remove `.glass`, `.glass-card`, `.glass-dark`, `.glass-light`, `.glass-subtle`, `.glass-heavy`, `.glow-brand`, `.glow-brand-strong` and other deprecated utilities from `globals.css` (verify zero usage first)
- [ ] **Remove dead components** — `StatsStrip.tsx`, `ContentPipeline.tsx`, `TrendingSources.tsx`, `LegacyButton.tsx` (after all 28 migration sites updated)
- [ ] **Verify remaining `bg-brand`/`text-brand` usage** — All 476 occurrences should now reference `primary`/`secondary` tokens
- [ ] **Responsive testing** — Verify all pages at mobile (375px), tablet (768px), desktop (1440px)
- [ ] **Animation consistency** — Verify `motion/react` transitions are smooth across page navigations
- [ ] **Accessibility audit** — Keyboard navigation, focus states, screen reader labels, ARIA attributes on sidebar
- [ ] **Add security headers** — CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy in `next.config.js`
- [ ] **Handle existing pages** — Decide on `/dashboard/video`, `/dashboard/brand-kit`, `/dashboard/help`, `/dashboard/history` (remove, redirect, or restyle)
- [ ] **Update CLAUDE.md** — Update color references, component library notes, new page routes, CSS utility changes, removed dependencies

#### Research Insights

**Security Headers to Add:**
```javascript
// next.config.js
headers: async () => [{
  source: '/(.*)',
  headers: [
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Content-Security-Policy', value: "default-src 'self'; ..." },
  ],
}]
```

**Dark Mode Recommendation:**
- Skip dark mode for this redesign. The Figma design has dark tokens but implementing dark mode doubles every CSS variable, every Tailwind class, and every visual QA check.
- The public news site already uses a dark theme (navy background) via its own CSS variables — this is a fixed theme, not a user-togglable dark mode.
- If dark mode is needed later, the CSS variable architecture from Phase 1 makes it straightforward to add.

**Success criteria**: No visual regressions, consistent design across all breakpoints, no dead code, no remaining teal brand colors, documentation updated, security headers in place.

---

## Alternative Approaches Considered

1. **Port Figma Vite app directly** — Rejected. Would require migrating from Next.js to Vite, losing SSR, file-based routing, and all Supabase server-side integration.
2. **Incremental page-by-page migration** — Considered but rejected for cohesion. A phased approach (foundation → layout → pages) maintains a working app at each step while ensuring design consistency.
3. **Replace wizard entirely** — Rejected. The current wizard has deep AI integration that would be expensive to rewire. Restyling preserves all functionality.

## System-Wide Impact

### Interaction Graph
- Theme changes (Phase 1) affect ALL components simultaneously — 476 `bg-brand`/`text-brand` occurrences across 67 files
- Sidebar changes (Phase 2) affect the dashboard layout, which wraps all dashboard pages
- Font changes propagate through all text rendering
- shadcn/ui components may conflict with existing custom components during migration (mitigated by Phase 0 rename)
- Button migration: 28 files import the existing Button component

### Error & Failure Propagation
- Font loading failure: falls back to system fonts (safe, `display: swap` configured)
- shadcn/ui installation: resolved by Phase 0 rename + correct components.json config
- Theme variable changes: components using old brand colors will look wrong until updated (expected, fixed per-phase)
- AnimatePresence: requires client boundary wrapper, NOT converting server layouts to client

### State Lifecycle Risks
- Sidebar hover state is purely client-side (no persistence risk)
- Settings page uses localStorage for preferences (validated at boundary)
- No database schema changes required
- Step7 polling state (15+ useState hooks) — MUST NOT be touched during restyle

### API Surface Parity
- All existing API routes remain unchanged
- All Supabase queries remain unchanged
- Only the presentation layer changes

### Integration Test Scenarios
1. Complete wizard flow (article → lens → angles → storyboard → content → image polling) with new styling
2. Login → Dashboard → Create → Generate → Library view
3. Sidebar navigation across all pages (desktop hover-expand + mobile sheet)
4. Settings save/load across page refreshes (localStorage + Supabase)
5. Keyword search → article processing → wizard flow
6. Step7 image generation: trigger webhook → poll → all images arrive → display

## Acceptance Criteria

### Functional Requirements
- [ ] All existing features work identically (AI generation, search, Figma templates, audio synthesis)
- [ ] New color scheme consistently applied across all pages
- [ ] Dual-font system (Saira Semi Condensed + Montserrat) used correctly — headings use display font, body uses sans
- [ ] Hover-to-expand sidebar works on desktop (250ms delay), slide-in overlay (Sheet) on mobile
- [ ] All nav items navigate correctly
- [ ] Landing page renders all sections with smooth scroll-triggered animations
- [ ] Login/signup authenticates with Supabase
- [ ] Public news site renders with dark navy theme

### Non-Functional Requirements
- [ ] Page load performance not degraded — bundle size should decrease (removed dead deps)
- [ ] Responsive at 375px, 768px, 1440px breakpoints
- [ ] No layout shift when sidebar expands/collapses (overlay pattern)
- [ ] Fonts load without FOUT (swap strategy with next/font)
- [ ] Security headers present on all routes

### Quality Gates
- [ ] `npm run build` succeeds with no TypeScript errors
- [ ] All pages render without console errors
- [ ] Visual inspection passes against Figma design reference
- [ ] Zero remaining teal brand color references
- [ ] Zero dead dependencies (gsap, lenis removed)

## Dependencies & Prerequisites

**Already Installed (do NOT re-install):**
- `motion` v12.34.1 (provides `motion/react`)
- `lucide-react` v0.574.0
- `class-variance-authority` v0.7.0
- `clsx` + `tailwind-merge`
- `zod` v4.3.6
- Tailwind CSS v3.4.1

**To Install:**
- `shadcn/ui` (via `npx shadcn@latest init` + per-component installation)
- `tailwindcss-animate` (shadcn dependency)

**To Remove:**
- `gsap`, `@gsap/react`, `lenis` (dead, ~200KB)
- Investigate: `express`, `openai`, `@google/genai`

## Risk Analysis & Mitigation

| Risk | Impact | Mitigation |
|------|--------|------------|
| Button.tsx naming collision on macOS | High | Phase 0: Rename to LegacyButton.tsx before `shadcn init` |
| 476 brand color references break simultaneously | High | Phase 1: Add `brand` as Tailwind alias to `primary`; migrate per-phase |
| Step7 wizard regression during restyle | High | className-only changes; test full generation flow after every change |
| Saira Semi Condensed loaded as variable font (it isn't) | Medium | Use discrete `weight` array: ['400', '600', '700', '800'] |
| Sidebar hover triggers on touch devices | Medium | `@media (hover: hover)` guard; touch devices use tap/sheet |
| AnimatePresence forces layout.tsx to client | Medium | Use PageTransitionWrapper client component; keep layout as server |
| Open redirect in OAuth callback | Critical | Phase 0: Validate `next` param to relative paths only |
| Dark mode added without architecture | Medium | Decide in Phase 1; skip for now (doubles CSS work) |
| Missing pages (video, brand-kit, help, history) | Low | Phase 10: Decide per-page (remove, redirect, or restyle) |

## References & Research

### Internal References
- Current dashboard layout: `src/app/dashboard/layout.tsx`
- Current sidebar: `src/components/dashboard/DashboardNav.tsx`
- Current wizard: `src/components/wizard/ContentWizard.tsx`
- Current theme: `tailwind.config.ts`, `src/app/globals.css`
- AI integration: `src/lib/ai/openrouter.ts`
- Current Button: `src/components/ui/Button.tsx` (28 import sites)
- Auth callback: `src/app/auth/callback/route.ts`

### Figma Make Source Files (Key References)
- App structure: `src/app/App.tsx`
- Layout: `src/app/components/workbench/WorkbenchLayout.tsx`
- Theme: `src/styles/theme.css`
- Fonts: `src/styles/fonts.css`
- Dashboard: `src/app/components/workbench/Dashboard.tsx`
- Library: `src/app/components/workbench/LibraryPage.tsx`
- House Lens: `src/app/components/workbench/HouseLensPage.tsx`
- Settings: `src/app/components/workbench/SettingsPage.tsx`
- Templates: `src/app/components/workbench/TemplatesPage.tsx`
- Analytics: `src/app/components/workbench/AnalyticsPage.tsx`
- Sources: `src/app/components/workbench/SourcesPage.tsx`
- Schedule: `src/app/components/workbench/ScheduleAutomationWizard.tsx`
- Landing: `src/app/components/website/LandingPage.tsx`
- Login: `src/app/components/auth/LoginPage.tsx`
- Public navbar: `src/app/components/layout/Navbar.tsx`
- Public footer: `src/app/components/layout/Footer.tsx`
- Ticker: `src/app/components/layout/Ticker.tsx`
- Hero: `src/app/components/news/HeroSection.tsx`
- News grid: `src/app/components/news/NewsGrid.tsx`
- Shorts: `src/app/components/news/ShortsRail.tsx`

### External Research
- shadcn/ui: https://ui.shadcn.com/docs
- motion/react (Framer Motion v12): https://motion.dev/docs
- next/font/google: https://nextjs.org/docs/app/api-reference/components/font
- Saira Semi Condensed (Google Fonts): Static font, 9 weights available
- Montserrat (Google Fonts): Variable font, weight range 100-900
