---
title: "feat: Platform UI Redesign — Reference Site Parity"
type: feat
status: active
date: 2026-02-20
---

# Platform UI Redesign — Reference Site Parity

## Overview

Comprehensive UI/UX overhaul of 7 platform areas to match the reference site at `design-ref/A47 Media Dashboard - Desktop/`. This includes restructuring the Create wizard to a two-panel accordion layout, restyling all pages to use the reference's design tokens, adding Framer Motion animations, building AI-powered article detail extraction, and consolidating automation creation into a single wizard path.

## Problem Statement / Motivation

The current platform's UI diverges significantly from the approved Figma-derived reference design. Key issues:
- Create wizard uses a flat top-stepper instead of the reference's two-panel accordion with Dynamic Hub
- Article detail pages lack structured content sections
- House Lens, Settings, Dashboard, Library, and Automations pages need visual parity
- No animations for page/view transitions
- Dashboard article cards are simpler than the reference's rich card design
- Automation creation has two paths (simple form + wizard) instead of one consolidated wizard

## Technical Approach

### New Dependencies

```bash
npm install motion  # Framer Motion (motion/react)
```

### Database Migration

Add `article_detail_json` JSONB column to `news` table for caching AI-extracted structured sections.

```sql
ALTER TABLE news ADD COLUMN article_detail_json JSONB;
ALTER TABLE publishers ADD COLUMN IF NOT EXISTS interests JSONB DEFAULT '[]';
```

### AI Extraction API

New API route `/api/articles/[id]/extract` that:
1. Reads `deep_research_article` from `news` table
2. Sends to OpenRouter (Claude Sonnet) with extraction prompt
3. Returns structured JSON: `{ publication, background_context, what_this_involves, why_this_matters, infobox_summary, verified_sources[], pull_quote }`
4. Caches result in `article_detail_json` column
5. Subsequent calls return cached data immediately

---

## Implementation Phases

### Phase 1: Foundation — Design Tokens + Framer Motion + DB Migration

**Estimated scope:** Small (setup only)

#### Tasks

- [ ] Install `motion` (Framer Motion) package
- [ ] Apply DB migration: add `article_detail_json JSONB` column to `news` table + `interests JSONB` to `publishers` table
- [ ] Verify theme.css tokens align with reference (`theme.css` from design-ref)
  - Confirm `--primary` = `#FF3C51`, `--secondary` = `#12122E`, `--background` = `#F9FAFB`
  - Confirm `--muted` = `#ececf0`, `--border` = `rgba(0,0,0,0.1)`, `--radius` = `0.625rem`
  - Add any missing tokens: `--a47-red-hover: #E7000B`, `--a47-navy-light: #1C1C47`, `--a47-green: #1A7F7F`
- [ ] Create shared animation constants file: `src/lib/animations.ts`
  ```ts
  export const fadeInUp = { initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0 } }
  export const fadeInRight = { initial: { opacity: 0, x: 20 }, animate: { opacity: 1, x: 0 } }
  export const accordionTransition = { duration: 0.4, ease: [0.23, 1, 0.32, 1] }
  export const panelSwap = { duration: 0.35, ease: [0.23, 1, 0.32, 1] }
  ```

**Files touched:**
- `package.json` (add `motion`)
- `src/styles/` or `src/app/globals.css` (verify/update tokens)
- `src/lib/animations.ts` (new)
- Supabase migration file (new)

---

### Phase 2: Article Detail — AI Extraction + Page Restyle

**Estimated scope:** Medium

#### 2a. AI Extraction API

- [ ] Create `/src/app/api/articles/[id]/extract/route.ts`
  - GET handler: fetch article from `news` table
  - If `article_detail_json` is populated, return it immediately
  - If null, call `callOpenRouter()` with extraction prompt against `deep_research_article`
  - Extraction prompt returns JSON: `{ publication, background_context, what_this_involves, why_this_matters, infobox_summary, verified_sources: [{ name, url }], pull_quote }`
  - Save extracted JSON to `article_detail_json` column via `createServiceClient()`
  - Handle case where `deep_research_article` is null (return partial data from `summary`, `context`, `explainer`, `signal` columns as fallback)
- [ ] Add extraction prompt to `src/lib/ai/article-prompts.ts` (new file, barrel-exported from `src/lib/ai/index.ts`)

**Extraction prompt structure:**
```
Given this research article, extract structured sections as JSON:
- publication: the original publishing outlet name
- background_context: 2-3 paragraphs of background/context
- what_this_involves: 2-3 paragraphs explaining what this story involves
- why_this_matters: 2-3 paragraphs on significance/impact
- infobox_summary: 4-6 key bullet points
- verified_sources: array of {name, url} for all cited sources with working URLs
- pull_quote: one compelling quote from the text (verbatim)
```

#### 2b. Article Detail Page Restyle

Reference: `design-ref/.../ArticleDetailPage.tsx`

- [ ] Restyle `/src/app/dashboard/articles/[id]/page.tsx` to match reference layout:
  - **Hero section**: Full-width `aspect-video` image with gradient overlay (`bg-gradient-to-t from-black/90 via-black/50 to-transparent`), category badge (top-left, `bg-[#FF3C51] text-white`), title overlay at bottom
  - **No-image fallback**: Clean card with badges + title (no gradient)
  - **Main grid**: `grid grid-cols-1 lg:grid-cols-3 gap-8`
    - Left (`lg:col-span-2`): article content
    - Right: sticky sidebar (`sticky top-6`)
  - **Section headings**: Red accent bar pattern (`h-1 w-8 bg-[#FF3C51] rounded-full` + `font-['Saira_Semi_Condensed'] font-bold`)
  - **Content sections** (from AI extraction, hide if null):
    1. Summary (from `summary` column directly)
    2. Background & Context (from `article_detail_json.background_context`)
    3. What This Involves (from `article_detail_json.what_this_involves`)
    4. Why This Matters (from `article_detail_json.why_this_matters`)
  - **Pull quote**: `blockquote` with `border-l-4 border-[#FF3C51] bg-[#FF3C51]/[0.04]` + Quote icon
  - **Infobox/Key Facts**: `rounded-lg border bg-muted/30 p-5` with `grid grid-cols-1 sm:grid-cols-2` layout, red dots for each fact
  - **Verified Sources**: Clickable links list from `article_detail_json.verified_sources`
  - **Visual divider**: `"Context & Sources"` centered text with horizontal lines
- [ ] **Remove ArticleTabs component** — replace with single scrollable layout
- [ ] **Right sidebar** sections:
  - "Create Content" CTA card with `bg-[#FF3C51] hover:bg-[#d92b3e] text-white h-14` button → `/dashboard/create?article=[id]`
  - Metadata card: trending velocity (show Low/Medium/High only, extract first word), news origin (from `news_origin` column, fallback to `original_url`), category, region (`Geo region` column), date, reading time (derived from `deep_research_article` word count)
  - Share/Bookmark action buttons (bookmark uses existing `/api/saved-articles/` endpoint)
- [ ] **Loading state**: Skeleton UI while AI extraction runs on first view
- [ ] **Entry animation**: `animate-in fade-in slide-in-from-bottom-4 duration-500`

**Meta display mapping:**
| Field | Source | Display |
|---|---|---|
| Title | `title` | Hero overlay H1 |
| Date published | `date` | "X hours ago" relative time |
| Country | `Geo region` column | Badge in sidebar |
| Hero image | `image_scrape_url` | Full-width aspect-video |
| Category | `category` | Red badge on hero |
| Summary | `summary` | First content section |
| Publication | `article_detail_json.publication` | Sidebar metadata |
| Reading time | Word count of `deep_research_article` / 200 wpm | Sidebar metadata |
| Background & Context | `article_detail_json.background_context` | Content section (hide if null) |
| What This Involves | `article_detail_json.what_this_involves` | Content section (hide if null) |
| Why This Matters | `article_detail_json.why_this_matters` | Content section (hide if null) |
| Infobox summary | `article_detail_json.infobox_summary` | Key facts grid |
| Verified sources | `article_detail_json.verified_sources` | Clickable links |
| Trending velocity | `trending_velocity` | Low/Medium/High badge in sidebar |
| News origin | `news_origin`, fallback `original_url` | Sidebar metadata |

**Files touched:**
- `src/app/api/articles/[id]/extract/route.ts` (new)
- `src/lib/ai/article-prompts.ts` (new)
- `src/lib/ai/index.ts` (add barrel export)
- `src/app/dashboard/articles/[id]/page.tsx` (major restyle)
- `src/components/articles/ArticleTabs.tsx` (delete or deprecate)

---

### Phase 3: Dashboard — Card Restyle + Filter Panel + Quick Create

**Estimated scope:** Medium

Reference: `design-ref/.../Dashboard.tsx`

#### 3a. Dashboard Article Cards

- [ ] Restyle article cards to match reference:
  - Card: `rounded-[4px] border-border shadow-sm hover:shadow-xl transition-all duration-300 overflow-hidden bg-card`
  - Image: `aspect-video` with `group-hover:scale-105 transition-transform duration-700`
  - Category badge overlay: `absolute top-2 left-2`, pill shape `bg-card/90 backdrop-blur-sm border px-2 py-0.5 rounded-[16px]`, `text-[10px] font-['Montserrat'] font-medium`
  - Title: `font-['Saira_Semi_Condensed'] font-bold text-lg leading-tight group-hover:text-primary line-clamp-3`
  - Excerpt: `font-['Montserrat'] font-medium text-xs text-muted-foreground line-clamp-2`
  - Meta row (bottom): `border-t border-border`, clock icon + relative time (`text-[10px]`), trending badge
  - **Card click target**: Navigate to `/dashboard/articles/[id]` (not `/dashboard/create`)

#### 3b. Quick Create Button

- [ ] Add hover-revealed Quick Create button on each card:
  - Position: `absolute right-3 top-1/2 -translate-y-1/2`
  - Hidden by default: `opacity-0 translate-x-4 pointer-events-none`
  - On group hover: `group-hover:opacity-100 group-hover:translate-x-0 group-hover:pointer-events-auto`
  - Style: `bg-[#FF3C51] hover:bg-[#d92b3e] text-white h-9 w-9 rounded-full shadow-lg`
  - Icon: `ChevronRight`
  - onClick: navigate to `/dashboard/create?article=[id]` (stops event propagation so card click goes to detail)

#### 3c. Filter Panel

- [ ] Replace current collapsible filter with reference's dropdown overlay:
  - Trigger: Filter button with active state (`bg-[#FF3C51]/10 border-[#FF3C51] text-[#FF3C51]`) + count badge
  - Dropdown: `absolute right-0 top-full mt-2 z-50 bg-card border rounded-lg shadow-xl min-w-[480px]`
  - 3-column layout: `flex divide-x divide-border`
    - Source Types (Trending/Recent/Archives)
    - Categories (scrollable `max-h-52 overflow-y-auto`)
    - Regions (scrollable `max-h-52 overflow-y-auto`)
  - Active filter item: `bg-[#FF3C51]/10 text-[#FF3C51] font-semibold`
  - Section labels: `text-[10px] font-bold text-muted-foreground uppercase tracking-wider`
  - Results count footer: `border-t bg-muted/30`

#### 3d. Welcome Section

- [ ] Restyle welcome header:
  - `h1 text-3xl lg:text-4xl font-['Saira_Semi_Condensed'] font-bold`
  - Subtitle: `text-muted-foreground font-['Montserrat']`
  - "Schedule & Automate" link: `text-sm font-['Montserrat'] font-medium text-muted-foreground hover:text-foreground`

#### 3e. Load More

- [ ] Restyle: `Button variant="outline" px-8 border-border text-muted-foreground hover:border-primary` with ChevronDown icon

**Files touched:**
- `src/app/dashboard/page.tsx` (major restyle)
- Extract `DashboardArticleCard` component if not already separate

---

### Phase 4: Create Wizard — Two-Panel Accordion + Dynamic Hub

**Estimated scope:** Large (major restructure)

Reference: `design-ref/.../ContentCreationWizard.tsx`

#### 4a. Layout Restructure

- [ ] Rebuild `ContentWizard.tsx` with two-panel layout:
  - Outer: `w-full h-full flex flex-col overflow-hidden bg-white`
  - Sub-header: `h-14 border-b border-gray-100 px-4 lg:px-10 flex items-center justify-between`
    - Left: Back button (`ChevronLeft` + "BACK" uppercase `tracking-[2px]`) + divider + "Content Creation Wizard"
    - Right: `Badge` "Step X of Y" `bg-gray-100 text-gray-500 rounded-full uppercase tracking-widest text-[10px]`
  - Split: `flex-1 flex overflow-hidden min-h-0`
    - Left: `w-full md:w-[50%] flex flex-col border-r border-gray-100 bg-white`
    - Right: `hidden md:flex md:w-[50%] bg-[#F9FAFB] flex-col relative overflow-hidden`

#### 4b. Left Panel — Accordion Steps

- [ ] Convert step navigation from top stepper to accordion:
  - Scrollable area: `flex-1 overflow-y-auto p-4 sm:p-8 lg:p-12 space-y-10 pb-32`
  - Step title section: Red eyebrow label `text-[#FF3C51] font-bold text-[10px] uppercase tracking-[4px]` — "Production Workflow"
  - Main heading: `text-[28px] font-bold text-[#12122E] font-['Saira_Semi_Condensed']`
  - Each step is an accordion item:
    - Container: `rounded-[16px] border transition-all duration-500`
    - Active: `border-[#FF3C51] bg-[#FF3C51]/[0.015] shadow-xl shadow-[#FF3C51]/5`
    - Inactive: `border-gray-100 bg-white shadow-sm`
    - Header button: step number circle (`size-9 rounded-full`) + title + chevron
    - Step number states: Active = `bg-[#FF3C51] text-white shadow-lg scale-110`, Completed = `bg-[#12122E] text-white` (Check icon), Pending = `bg-gray-100 text-gray-400`
    - Expand/collapse: `AnimatePresence` + `motion.div` with `height: 0 → auto`, `duration: 0.4, ease: [0.23, 1, 0.32, 1]`
  - Sticky footer: `px-4 sm:px-8 py-3 border-t border-gray-100 bg-white flex items-center justify-between`
    - Previous: `variant="ghost" text-gray-400 hover:text-[#12122E] h-11 rounded-xl`
    - Continue: `bg-[#12122E] hover:bg-black text-white h-11 rounded-xl`
    - Finalize (last step): `bg-[#FF3C51] hover:bg-[#E7000B] h-11 rounded-xl shadow-xl`

#### 4c. Step Order Change

- [ ] Reorder steps to match reference:
  1. **Select Source** (was step 1 "article")
  2. **Format** (was step 3 "format")
  3. **House Lens** (was step 2 "lens")
  4. **Story Angle** (was step 4 "angles")
  5. **Storyboard** (was step 5 "storyboard")
  6. **Generate** (was step 6 "content")
- [ ] Update `ALL_STEPS` array order and IDs
- [ ] Verify all step dependencies still work after reorder:
  - Format (step 2) is consumed by angles generation (step 4) — OK, format comes first
  - Lens (step 3) is consumed by angles generation (step 4) — OK, lens comes first
  - Current code passes `wizardData.format` and `wizardData.lens` to the angles API — verify these are populated by the time step 4 runs

#### 4d. Step 1 — Inline Article Browsing

- [ ] Rebuild Step 1 to include inline article browsing:
  - Two entry cards: "Select Source from Dashboard" + "Search Internet"
  - Selecting "Browse" shows article grid inline within the accordion (not a page navigation)
  - Data source: same `news` table query as dashboard (editorial articles, `source_type = 'editorial'`, last 50, with privacy filter)
  - Search input + filter chips
  - Article cards in a compact grid (2 cols)
  - Clicking an article shows article summary sub-step within the accordion
  - "Search Internet" keeps existing `KeywordSearchPanel` inline behavior
  - Selected article shows hero image + title + summary + green confirmation banner

#### 4e. Step Content Styling

- [ ] Restyle all step content to match reference patterns:
  - **Format step**: Tab selector (`grid grid-cols-4 bg-gray-100/50 p-1.5 rounded-2xl`) + format cards (`rounded-2xl border-2`, selected: `border-[#FF3C51] bg-[#FF3C51]/[0.03]`)
  - **Lens step**: Lens cards with radio selection (`size-6 rounded-full border-2`, active: `border-[#FF3C51] bg-[#FF3C51]`)
  - **Angle step**: 3 AI-generated cards with tags (AI Recommended, Positive, Caution), stats (engagement, brandFit, focus), radio selection
  - **Storyboard step**: Slide blueprint list (hook, credibility, mechanism, scale, CTA) with headline + body
  - **Generate step**: Success badge, social platform selection grid, scheduling toggle, Export All + Post Now buttons
  - **Loading states**: Sequential progress indicators with `Loader2 animate-spin text-[#FF3C51]` + `CheckCircle2 text-emerald-500`

#### 4f. Right Panel — Dynamic Hub

- [ ] Build Dynamic Hub with `AnimatePresence mode="wait"`:
  - Red pulse dot: `size-2.5 rounded-full bg-[#FF3C51] animate-pulse` + "Dynamic Hub" label
  - Per-step preview content:
    1. **Source**: Selected article card preview (`rounded-[40px] shadow-2xl`) with hero image + title + summary
    2. **Format**: Format silhouette/mockup for selected format type
    3. **Lens**: Lens attributes display (name, color, key attributes)
    4. **Angle**: Side-by-side angle comparison cards with stats
    5. **Storyboard**: Slide preview carousel with `AnimatePresence` slide transitions
    6. **Generate**: Generation progress bar → completed slides carousel with navigation dots
  - Transitions: `motion.div` with directional animations (opacity + scale/x/y per step type)

**Files touched:**
- `src/components/wizard/ContentWizard.tsx` (major restructure)
- `src/components/wizard/Step1SelectArticle.tsx` (rebuild for inline browsing)
- `src/components/wizard/Step2SelectLens.tsx` (keep filename, update import order in ContentWizard — step 3 in new order)
- `src/components/wizard/Step3SelectFormat.tsx` (keep filename, update import order in ContentWizard — step 2 in new order)
- Note: Do NOT rename step component files — the `ALL_STEPS` array in ContentWizard.tsx controls ordering, not filenames
- `src/components/wizard/Step4GenerateAngles.tsx` (restyle)
- `src/components/wizard/Step6ReviewStoryboard.tsx` (restyle)
- `src/components/wizard/Step7GenerateContent.tsx` (restyle + platform selection + scheduling)
- `src/components/wizard/DynamicHub.tsx` (new — right panel component)
- `src/app/dashboard/create/page.tsx` (update wrapper)

---

### Phase 5: House Lens — Landing + QA Wizard + Review & Test

**Estimated scope:** Medium

Reference: `design-ref/.../HouseLensPage.tsx`

#### 5a. Landing Page Restyle

- [ ] Restyle `/src/app/dashboard/lens/page.tsx`:
  - Header: `text-3xl lg:text-4xl font-['Saira_Semi_Condensed'] font-bold` + two CTA buttons
    - "Create Your Lens": `bg-[#FF3C51] hover:bg-[#E7000B] text-white h-11 px-6 shadow-lg shadow-[#FF3C51]/20`
    - "Create from Samples": `variant="outline" border-[#12122E]/20 text-[#12122E] hover:bg-[#12122E] hover:text-white h-11`
  - Navy hero banner: `bg-[#12122E] text-white p-6 lg:p-10 rounded-xl shadow-xl`
    - Dna icon in `bg-white/10 rounded-2xl backdrop-blur-md border border-white/10 p-5`
    - Decorative Dna: `absolute -right-10 -bottom-20 opacity-5 h-80 w-80`
    - Title: `text-2xl lg:text-3xl font-['Saira_Semi_Condensed'] font-bold`
    - Subtitle: `text-white/70 font-['Montserrat']`
  - "My Lenses" section header: Red accent bar (`h-1 w-8 bg-[#FF3C51]`) + count + system ready indicator (`size-1.5 rounded-full bg-emerald-500 animate-pulse`)
  - Lens cards grid: `grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6`
    - Card: `border-gray-200 hover:shadow-xl group bg-white`
    - Dna icon in `bg-gray-50 rounded-xl p-3 group-hover:bg-[#FF3C51]/10`
    - Version badge: `bg-[#12122E]/8 text-[#12122E] text-[9px]`
    - Active badge: `bg-[#1A7F7F] text-white`
    - Title: `text-xl font-['Saira_Semi_Condensed'] font-bold group-hover:text-[#FF3C51]`
    - Footer: `bg-gray-50 border-t border-gray-100 hover:bg-gray-100` with "Edit Configuration" + ArrowRight
  - Add new lens card: `border-2 border-dashed border-gray-200 rounded-xl hover:border-[#FF3C51] hover:bg-[#FF3C51]/5 min-h-[250px]`

#### 5b. QA Wizard Restyle

- [ ] Restyle `/src/components/lens/LensQAWizard.tsx` to match reference accordion layout:
  - Same two-panel layout as Content Creation Wizard (left: accordion steps, right: preview)
  - Left panel: `w-full lg:w-[60%]`
  - Right panel: `lg:w-[40%] bg-[#F9FAFB]` — live lens card preview that fills as user completes steps
  - Sub-header: `h-14 border-b border-gray-100` with back nav + version dropdown (for edit mode)
  - Red eyebrow label: "Lens Builder"
  - 6 accordion steps:
    1. Identity & Naming — name input + color swatch selector (6 colors: Red, Navy, Green, Purple, Yellow, Dark Gray)
    2. Content Goals — textarea with character count
    3. Brand Voice & Personality — textarea
    4. Target Audience — textarea
    5. Editorial Perspective — textarea
    6. Review & Test — collapsible summary + test flow
  - Input style: `text-[14px] font-['Montserrat'] bg-[#FAFAFA] border border-gray-100 rounded-xl p-4 focus:border-[#FF3C51] focus:ring-1 focus:ring-[#FF3C51]/10`
  - Sticky footer with Previous/Continue/Generate buttons

#### 5c. Review & Test Step (New)

- [ ] Add Review & Test as step 6 of QA wizard:
  - Collapsible summary sections for all 5 previous steps
    - Section header: `text-[#FF3C51] uppercase tracking-[3px] font-['Montserrat'] text-[11px] font-bold`
    - Section body: `bg-white border-t border-gray-100 animate-in fade-in slide-in-from-top-1`
  - Test article selector: 3 article options from user's saved/recent articles
    - Selected: `bg-[#12122E] border-[#12122E] text-white`
    - Unselected: `bg-white border-gray-100 hover:border-gray-200`
    - Radio indicator: `size-5 rounded-full border-2`
  - "Run Test" button → animated "Refining" state (spinning border animation + Zap icon)
  - Result: sample carousel slide preview (using existing carousel generation)
  - Approval gate: toggle `border-2 rounded-2xl`
    - Approved: `border-[#1A7F7F] bg-[#1A7F7F]/5`
    - Not approved: `border-dashed border-gray-300 bg-gray-50/50`
  - Action buttons: "Approve & Save" + "Refine"

#### 5d. Samples Wizard Restyle

- [ ] Restyle `/src/components/lens/LensSamplesWizard.tsx` to use same visual treatment as QA wizard
  - Same sub-header, same input styles, same button patterns

**Files touched:**
- `src/app/dashboard/lens/page.tsx` (major restyle)
- `src/components/lens/LensQAWizard.tsx` (major restructure to accordion + two-panel)
- `src/components/lens/LensSamplesWizard.tsx` (restyle)
- `src/app/dashboard/lens/create/qa/page.tsx` (update wrapper)
- `src/app/dashboard/lens/create/samples/page.tsx` (update wrapper)

---

### Phase 6: Settings — Full Visual Match

**Estimated scope:** Medium

Reference: `design-ref/.../SettingsPage.tsx`

#### 6a. Tab Structure

- [ ] Replace custom tab buttons with shadcn `Tabs` component:
  - `TabsList`: `bg-gray-100 p-1 rounded-lg w-full grid grid-cols-3 h-auto`
  - `TabsTrigger`: `font-['Montserrat'] font-semibold px-2 py-2.5 rounded-md data-[state=active]:bg-[#FF3C51] data-[state=active]:text-white data-[state=active]:shadow-sm`

#### 6b. Profile Tab — Two-Column Layout

- [ ] Left column (`lg:col-span-1`):
  - **Avatar card**: `h-32 w-32` avatar with `border-4 border-white shadow-xl`
    - Randomize button: `absolute bottom-1 right-1 bg-[#FF3C51] text-white p-2 rounded-full shadow-lg`
    - Generates SVG data URL with random background color + initials
  - **Interests card**:
    - Header with "Manage" button (`text-[#FF3C51] hover:bg-[#FF3C51]/10`)
    - Interest chips: `px-3 py-1.5 rounded-full text-xs font-['Montserrat'] font-semibold bg-[#FF3C51] text-white shadow-md`
    - Single click to select for deletion, second click confirms, `onMouseLeave` cancels

- [ ] Right column (`lg:col-span-2`):
  - **Personal Information card**:
    - Grid: `grid-cols-1 md:grid-cols-2 gap-4` for Name, Email (disabled), Phone, Timezone
    - Labels: `font-['Montserrat'] font-semibold text-xs uppercase text-gray-500`
    - Bio: `Textarea min-h-[100px] resize-none`
    - Save button: `bg-[#FF3C51] hover:bg-[#E7000B] font-bold px-8 shadow-lg shadow-red-200`
  - **Security card**: `bg-gray-50/50` with Lock icon in `bg-[#12122E] rounded-lg` + "Change Password" outline button

#### 6c. Searchable Interests Modal

- [ ] Build interests management dialog:
  - `DialogContent sm:max-w-[550px] p-0 overflow-hidden max-h-[85vh]`
  - Navy header: `p-6 bg-[#12122E] text-white`
  - Search input: `h-11 border-gray-200 bg-gray-50/50 focus-visible:ring-[#FF3C51]`
  - Selected chips (top area): `bg-[#12122E] rounded-full animate-in fade-in zoom-in`
  - Available topics grid: category-grouped buttons
    - Unselected: `border rounded-full hover:border-[#FF3C51] hover:text-[#FF3C51] hover:bg-[#FF3C51]/5`
    - Selected: `bg-[#12122E] text-white`
  - Footer: `p-4 bg-gray-50 border-t` with Apply + Cancel
  - Populate with categories from `news` table + common interest tags
  - **Persistence**: Save selected interests to `publishers` table in Supabase (add `interests JSONB` column if not present), not localStorage

#### 6d. Preferences Tab

- [ ] Restyle notification toggles:
  - 3 rows: Email Notifications, Content Alerts, Weekly Digest
  - Each: `flex items-center justify-between py-4 border-b border-gray-100`
  - Automation Rules: `Select` dropdown (Ask Every-time / Notify Every-time / Don't Ask)
  - Switches: shadcn `Switch` component

#### 6e. Integrations Tab

- [ ] Restyle integration cards:
  - 4 platform rows: Figma, Twitter/X, LinkedIn, n8n
  - Each: `flex items-center justify-between py-4 border-b border-gray-100`
  - Platform icon: `w-10 h-10 rounded-full` — connected: `bg-[#12122E]`, not: `bg-gray-100`
  - Status: Connected badge (outline) vs Connect button (`bg-[#FF3C51]`)
  - Navy promo card at bottom: `bg-[#12122E] rounded-2xl p-8 text-white` with decorative Zap icon

**Files touched:**
- `src/components/settings/SettingsForm.tsx` (major restyle)
- `src/components/settings/InterestsModal.tsx` (new)
- `src/app/dashboard/settings/page.tsx` (minor updates)

---

### Phase 7: Automations — Consolidate + Restyle

**Estimated scope:** Medium

Reference: `design-ref/.../ScheduleAutomationWizard.tsx`

#### 7a. Consolidate Creation Paths

- [ ] Remove `/src/app/dashboard/automations/create/page.tsx` (simple AutomationForm)
- [ ] Route "Create Automation" button directly to `/dashboard/automations/wizard`
- [ ] Update any links pointing to `/automations/create` → `/automations/wizard`

#### 7b. Automation List Restyle

- [ ] Restyle `/src/app/dashboard/automations/page.tsx`:
  - Header: `text-3xl lg:text-4xl font-['Saira_Semi_Condensed'] font-bold`
  - View toggle: List / Calendar (build both — calendar shows monthly grid with automation events on scheduled days, color-coded by status)
  - "New Automation" button: `bg-[#FF3C51] hover:bg-[#E7000B] h-11 px-6`
  - Automation cards: `bg-card rounded-xl border p-5 hover:shadow-md group cursor-pointer`
    - Status icon box: `w-10 h-10 rounded-lg` with status-colored background
    - Status badge: `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border`
    - Actions (hover-reveal): `opacity-0 group-hover:opacity-100` — Edit, Pause, Duplicate, Delete buttons with Tooltip
    - Platform badges: `text-[10px] bg-gray-100 px-2 py-0.5 rounded-full`
  - Empty state: `border-dashed border-border rounded-xl text-center py-20`

#### 7c. Wizard Restyle

- [ ] Restyle `ScheduleAutomationWizard.tsx` to match reference:
  - Wizard container: `bg-white rounded-xl shadow-sm border w-full flex-1 flex flex-col`
  - Stepper: Desktop `hidden md:flex` circles + connector lines, Mobile compact pills
    - Completed: `bg-[#12122E] border-[#12122E] text-white`
    - Current: `bg-[#FF3C51] border-[#FF3C51] text-white shadow-lg shadow-[#FF3C51]/25`
    - Pending: `bg-white border-gray-200 text-gray-400`
    - Connectors: `h-0.5 rounded-full` — completed `bg-[#12122E]`, pending `bg-gray-200`
  - Content area: `bg-[#F9FAFB] p-6 lg:p-10`
  - Step transitions: `motion.div` with `x: 20 → 0` on enter, `x: 0 → -20` on exit
  - Footer: `border-t border-gray-100 bg-white px-6 py-4` with Back + Save Draft + Continue
  - Step-specific styling: selection cards (`border-2 rounded-xl`), topic chips, notification options, platform cards with expandable method selection

**Files touched:**
- `src/app/dashboard/automations/page.tsx` (restyle)
- `src/components/automations/ScheduleAutomationWizard.tsx` (restyle)
- `src/app/dashboard/automations/create/page.tsx` (remove or redirect)
- `src/components/automations/AutomationCard.tsx` (restyle if separate)

---

### Phase 8: Library — Restyle Tabs + Content Cards + Detail View

**Estimated scope:** Medium

Reference: `design-ref/.../LibraryPage.tsx`

#### 8a. Library Page Restyle

- [ ] Restyle `/src/app/dashboard/library/page.tsx`:
  - Header: `text-3xl lg:text-4xl font-['Saira_Semi_Condensed'] font-bold` + TabsList inline
  - TabsList: `bg-gray-100 p-1 rounded-lg grid grid-cols-2 h-auto`
  - TabsTrigger: `font-['Montserrat'] font-semibold data-[state=active]:bg-[#FF3C51] data-[state=active]:text-white`
  - Search + filter row

#### 8b. Generated Content Cards

- [ ] Restyle content cards:
  - `border-gray-200 hover:shadow-xl hover:border-[#FF3C51]/30 group bg-white`
  - Title: `text-xl font-['Saira_Semi_Condensed'] font-bold group-hover:text-[#FF3C51]`
  - Format badge: `bg-[#FF3C51]/10 text-[#FF3C51] px-2.5 py-1 rounded-md`
  - Status badge: Published = `bg-[#1A7F7F] text-white`, Draft = `bg-amber-400 text-[#0A0A0A]`
  - Stats: relevance %, trending score, platform icons (overlapping circles `flex -space-x-1`)
  - CTA button: `bg-[#12122E] group-hover:bg-[#FF3C51] text-white` "View Results"

#### 8c. Saved Articles Cards

- [ ] Restyle saved article cards:
  - `border-gray-200 hover:shadow-lg hover:border-[#12122E]/20 rounded-lg group`
  - Title: `text-lg font-['Montserrat'] font-bold group-hover:text-[#FF3C51]`
  - Badge: `variant="outline" border-gray-200 text-gray-500 text-[10px] uppercase tracking-wider`
  - ArrowRight: `text-gray-300 group-hover:text-[#FF3C51] group-hover:translate-x-1`

#### 8d. Detail View (Content/Article detail panel)

- [ ] Add detail view when clicking a library item (new feature — not just restyle):
  - Slide-in animation: `animate-in fade-in slide-in-from-right-4 duration-300`
  - Sub-header: "BACK TO LIBRARY" button + title
  - Split layout: left content (`flex-1 border-r`) + right summary (`w-[280px] bg-[#F9FAFB]`)
  - **Left panel**: title, stats bar (relevance %, trending, format), content preview (rendered output), platform distribution toggle buttons (X/Twitter, LinkedIn, Facebook, Instagram), scheduling toggle + datetime input, Export All + Post Now/Schedule action buttons
  - **Right panel**: Quick Info sections — format, lens used, status, created date, last modified
  - Note: Platform distribution + scheduling are new features (current Library has no posting capability). These will be UI-only initially — actual posting integration is separate scope.

**Files touched:**
- `src/app/dashboard/library/page.tsx` (major restyle)
- `src/components/library/LibraryDetailView.tsx` (new)

---

## Acceptance Criteria

### Global
- [ ] All pages use `font-['Saira_Semi_Condensed']` for headings and `font-['Montserrat']` for body
- [ ] All interactive elements use `transition-all duration-300` or similar
- [ ] No hardcoded `text-neutral-*`, `bg-neutral-*`, or `border-neutral-*` colors
- [ ] No glassmorphism (`bg-white/40 backdrop-blur-xl`) — use `bg-card`, `bg-muted/50`
- [ ] All pages have entry animations (fade-in + slide-in)
- [ ] Responsive: works on mobile (single column) and desktop (multi-column)
- [ ] Framer Motion used for: wizard accordion expand/collapse, Dynamic Hub panel swaps, page transitions

### Article Detail
- [ ] AI extraction runs on first view, caches to DB, subsequent views instant
- [ ] All mapped fields display correctly (title, date as "X hours ago", country from Geo region, etc.)
- [ ] Sections hidden when data is null
- [ ] Verified sources are clickable links
- [ ] "Create Content" CTA navigates to wizard with article pre-selected
- [ ] Loading skeleton shown during AI extraction

### Dashboard
- [ ] Cards navigate to `/dashboard/articles/[id]` on click
- [ ] Quick Create button appears on hover, navigates to `/dashboard/create?article=[id]`
- [ ] Filter panel is a dropdown overlay with 3 columns
- [ ] Trending velocity shows only Low/Medium/High text

### Create Wizard
- [ ] Two-panel layout: left accordion + right Dynamic Hub
- [ ] Step order: Source → Format → Lens → Angle → Storyboard → Generate
- [ ] Article browsing happens inline in Step 1 (no page navigation)
- [ ] All 6 Dynamic Hub previews render correctly per step
- [ ] Accordion expand/collapse animates with Framer Motion

### House Lens
- [ ] Landing page matches reference: navy hero, lens cards, add card
- [ ] QA wizard uses accordion layout with two-panel design
- [ ] Review & Test step works: test article selection, animated generation, carousel preview, approve/refine
- [ ] Color swatch selector in step 1

### Settings
- [ ] 3 tabs using shadcn Tabs with red active state
- [ ] Profile: two-column layout, avatar randomizer, searchable interests modal
- [ ] Interests modal: navy header, search, category-grouped topics, selected chips
- [ ] Preferences: toggle switches + automation rules dropdown
- [ ] Integrations: platform connection cards + navy promo card

### Automations
- [ ] Single creation path via 8-step wizard (AutomationForm removed)
- [ ] List view with status badges, hover-reveal action buttons
- [ ] Wizard stepper matches reference: circles + connectors + labels
- [ ] Step transitions use Framer Motion

### Library
- [ ] Tab selector with red active state
- [ ] Generated content cards with format badge, status, stats, platform icons
- [ ] Detail view with split layout (content + summary panel)

---

## Dependencies & Risks

| Risk | Mitigation |
|---|---|
| AI extraction adds latency on first article view | Show skeleton loader; cache result in DB for instant subsequent loads |
| Create wizard restructure is large | Implement accordion shell first, then migrate step content one by one |
| Step order change may break data flow | Verify all API calls work with new order (format must be known before angles) |
| Inline article browsing adds complexity to Step 1 | Keep `KeywordSearchPanel` as-is; only add article grid browsing |
| Removing AutomationForm may break existing automation edit flows | Verify wizard handles both create and edit modes before removing form |
| Framer Motion bundle size | motion is tree-shakable; import only `motion` and `AnimatePresence` |
| Calendar view complexity (automations) | Build as a read-only monthly grid — automation events rendered on their scheduled days. No drag-to-reschedule needed. |
| Library posting is UI-only initially | Platform distribution + scheduling buttons are built but don't connect to actual posting APIs yet. Mark as "Coming Soon" or wire to existing n8n webhooks if available. |

---

## References & Research

### Internal References
- Reference site: `design-ref/A47 Media Dashboard - Desktop/src/app/components/workbench/`
- Current wizard: `src/components/wizard/ContentWizard.tsx`
- Current lens pages: `src/app/dashboard/lens/`
- Current settings: `src/components/settings/SettingsForm.tsx`
- Current automations: `src/app/dashboard/automations/`
- Theme tokens: `src/app/globals.css`
- AI utilities: `src/lib/ai/openrouter.ts`

### Design Token Reference
- Primary: `#FF3C51` (red), hover: `#E7000B`
- Secondary: `#12122E` (navy), hover: `#1C1C47`
- Success/Active: `#1A7F7F` (green)
- Background: `#F9FAFB`
- Card: `#ffffff`
- Muted: `#ececf0`
- Border: `rgba(0,0,0,0.1)`
- Sidebar: `#12122E` bg, `#393B54` border
