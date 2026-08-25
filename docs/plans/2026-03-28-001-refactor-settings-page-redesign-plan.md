---
title: "refactor: Redesign settings page to align with DESIGN.md"
type: refactor
status: completed
date: 2026-03-28
origin: docs/brainstorms/2026-03-27-settings-page-redesign-requirements.md
---

# Redesign Settings Page to Align with DESIGN.md

## Overview

Decompose the 939-line monolithic `SettingsForm.tsx` into focused per-tab components and restyle the entire `/dashboard/settings` page to match DESIGN.md tokens. Reorder tabs by usage priority (Billing first). Move password change from Preferences to Profile. No new features — pure visual/structural refactor.

## Problem Frame

The settings page predates DESIGN.md by over a month (built Feb 21, design system established Mar 26). It contains ~15-25 design system violations (hardcoded colors, missing shadows, arbitrary font sizes, raw divs instead of shadcn Card) and is a maintenance burden at 939 lines in a single component. Operators visit primarily to buy credits, but Billing is the last tab. (see origin: docs/brainstorms/2026-03-27-settings-page-redesign-requirements.md)

## Requirements Trace

- R1. Reorder tabs: Billing → Preferences → Integrations → Profile
- R2. Visual alignment with DESIGN.md — all tokens, no ad-hoc values
- R3. Decompose into per-tab components (~250 lines each max)
- R4. Move password change to Profile tab
- R5. Keep interests under Profile
- R6. Preserve all existing functionality
- R7. Use impeccable plugin for design quality validation

## Scope Boundaries

- No new features, settings, tabs, or integrations
- No backend/API changes
- No changes to OAuth callback pages
- No changes to dashboard layout/sidebar
- Mobile: maintain current support, improve if trivial

## Context & Research

### Relevant Code and Patterns

- **BillingTab.tsx** (235 lines) — already-extracted tab component; the decomposition template. Minimal props, own state/hooks/effects, returns `<div className="space-y-6">` with card sections.
- **shadcn Card component** (`src/components/ui/card.tsx`) — has `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`. Currently unused by settings (uses raw `<div className="rounded-lg border bg-card p-6">`). Should adopt.
- **shadcn Textarea** (`src/components/ui/textarea.tsx`) — exists but settings uses custom textarea classes. Should adopt.
- **Tab active style convention** — codebase uses `data-[state=active]:bg-primary data-[state=active]:text-white` (red active tabs), diverging from DESIGN.md section 8's default pattern. Standardize to DESIGN.md.
- **URL-driven tab selection** — `useSearchParams` reads `?tab=` param. Must preserve deep links.
- **Preferences auto-save** — 500ms debounce via `useRef` timer with UPSERT. Must not break.

### Institutional Learnings

- **Settings cosmetic UI without persistence** (`docs/solutions/ui-bugs/settings-command-center-cosmetic-ui-without-persistence.md`): Documents URL-driven tab selection, debounced auto-save, avatar upload constraints, interest selector limits. All must be preserved.
- **AI Videos design system alignment** (`docs/solutions/ui-bugs/ai-videos-design-system-alignment-2026-03-26.md`): Exact template for aligning pre-DESIGN.md pages. Common violations: arbitrary typography, non-semantic colors, hand-rolled controls, missing shadows.
- **Component extraction at 300-line threshold** (`docs/solutions/architecture-decisions/library-page-overhaul-filters-thumbnails-analytics.md`): Project convention for when to extract.
- **Type safety enforcement**: Never regress typed interfaces to `any`. Use `catch(error: unknown)` with `instanceof` guards.

### Known DESIGN.md Violations in Current Code

| Violation | Current | DESIGN.md Correct |
|-----------|---------|-------------------|
| Missing card shadow | `rounded-lg border bg-card p-6` | Add `shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]` or use `<Card>` |
| Hardcoded `bg-white` | Line ~668 | `bg-card` |
| Wrong success color | `text-emerald-800` | `text-emerald-700` |
| Non-semantic gray | `text-gray-400` | `text-muted-foreground` |
| Hardcoded hex bg | `bg-[#E5E7EB]` | `bg-muted` |
| Missing tracking on labels | `text-xs uppercase` | Add `tracking-wide` |
| Non-standard shadow | `shadow-lg shadow-red-200` | Use canonical shadow tokens |
| Hardcoded border color | `border-4 border-white` | `border-card` |
| Arbitrary font size | `text-[10px]` | `text-xs` (12px minimum) |
| Custom textarea | Raw `<textarea>` with classes | shadcn `<Textarea>` |

## Key Technical Decisions

- **Decompose by tab, following BillingTab pattern**: Each tab becomes its own `'use client'` component with minimal props, own state, and own hooks. This works because there is zero shared mutable state between tabs — each tab's state is completely independent.
- **Shared dependencies via hooks, not prop drilling**: `user`, `router`, and `searchParams` are the only cross-tab dependencies. Child tabs access `router` and `searchParams` via hooks directly; `user` is passed as a prop.
- **Adopt shadcn Card component**: Replace raw `<div className="rounded-lg border bg-card p-6">` with structured `<Card>/<CardHeader>/<CardContent>` for consistency with DESIGN.md section 8.
- **Standardize tab active style to DESIGN.md**: Use DESIGN.md section 8's default tab styling (`data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm`) instead of the current red active override, unless DESIGN.md is updated to codify the red convention.
- **Constants move with their tab**: `AVATAR_BG_COLORS`, `getInitials()`, `TIMEZONES` → ProfileTab. `SOCIAL_PLATFORMS` → IntegrationsTab.

## Open Questions

### Resolved During Planning

- **How to handle shared state across tabs?** → No shared mutable state exists. Each tab is fully independent. `user` prop + hooks for router/searchParams.
- **Which shadcn components need adding?** → All needed components already exist: Card, Tabs, Input, Label, Select, Switch, Button, Badge, Dialog, Textarea, Avatar, Separator.
- **Tab active style — red or default?** → Follow DESIGN.md section 8 (default shadcn style). The red convention was ad-hoc pre-design-system.

### Deferred to Implementation

- **Exact card shadow application**: DESIGN.md specifies `shadow-[0px_15px_30px_0px_rgba(0,0,0,0.07)]` for cards. Verify if the shadcn `<Card>` component in this project already includes this or if it needs to be added.
- **Timezone dropdown styling**: Current custom dropdown may need adaptation to match DESIGN.md patterns. Implementer should evaluate whether shadcn `<Select>` with search works or if the custom approach is needed.

## Implementation Units

- [ ] **Unit 1: Extract ProfileTab component**

  **Goal:** Extract all Profile tab content (name, email, phone, timezone, avatar, interests, password change) from SettingsForm.tsx into a standalone ProfileTab.tsx component.

  **Requirements:** R3, R4, R5

  **Dependencies:** None

  **Files:**
  - Create: `src/components/settings/ProfileTab.tsx`
  - Modify: `src/components/settings/SettingsForm.tsx` (remove Profile content, import ProfileTab)
  - Modify: `src/app/dashboard/settings/page.tsx` (pass profile-specific props)

  **Approach:**
  - Follow BillingTab.tsx pattern: minimal props interface, own `'use client'` directive, own state/hooks/effects
  - Move all Profile state: `name`, `bio`, `phone`, `timezone`, timezone picker state, avatar state, `interests`, `showPasswordModal`, `profileLoading`, `profileMessage`
  - Move all Profile handlers: `handleUpdateProfile`, `randomizeAvatar`, `handleAvatarUpload`, `handleAvatarDelete`, timezone click-outside listener
  - Move Profile-local constants: `AVATAR_BG_COLORS`, `AVATAR_TEXT_COLORS`, `getInitials()`, `getTimezones()`, `TIMEZONES`
  - Move password change button and `ChangePasswordModal` rendering into ProfileTab
  - Props: `user`, `publisher`, `lenses` (for default lens display if referenced)

  **Patterns to follow:**
  - `src/components/settings/BillingTab.tsx` — extraction pattern, props interface, self-contained state

  **Test scenarios:**
  - Profile form loads with existing publisher data pre-filled
  - Avatar upload/delete works
  - Timezone picker opens, searches, selects
  - Interest add/remove works, respects 30 max
  - Password change modal opens and submits
  - Save profile persists to database
  - URL `?tab=profile` still navigates to Profile tab

  **Verification:**
  - ProfileTab renders identically to current Profile tab content
  - All Profile functionality works end-to-end
  - SettingsForm.tsx is shorter by the extracted Profile code

- [ ] **Unit 2: Extract PreferencesTab component**

  **Goal:** Extract Preferences tab content (notifications, automation, default lens/format) into PreferencesTab.tsx.

  **Requirements:** R3, R4

  **Dependencies:** Unit 1 (sequential extraction avoids merge conflicts in SettingsForm.tsx)

  **Files:**
  - Create: `src/components/settings/PreferencesTab.tsx`
  - Modify: `src/components/settings/SettingsForm.tsx` (remove Preferences content)

  **Approach:**
  - Move Preferences state: `emailNotifications`, `contentAlerts`, `weeklyDigest`, `automationRule`, `defaultLensId`, `defaultFormat`, `prefSaving`, `prefDebounce`
  - Move handlers: `savePreferences`, `debouncedSavePreferences`, `handleDefaultLensChange`, `handleDefaultFormatChange`
  - **Critical**: Preserve the 500ms debounced auto-save pattern exactly — `useRef` timer with UPSERT to `user_preferences`
  - Password change NO LONGER lives here (moved to Profile in Unit 1)
  - Props: `user`, `preferences`, `lenses`, `formats`

  **Patterns to follow:**
  - `src/components/settings/BillingTab.tsx`

  **Test scenarios:**
  - Notification toggles save with debounce
  - Default lens/format selectors persist changes
  - Automation rule dropdown persists changes
  - No password change button visible (moved to Profile)
  - URL `?tab=preferences` navigates correctly

  **Verification:**
  - All preference toggles and selects work with auto-save
  - Debounce timing is preserved (500ms)
  - No regression in saved values

- [ ] **Unit 3: Extract IntegrationsTab component**

  **Goal:** Extract Integrations tab content (social platform connections) into IntegrationsTab.tsx.

  **Requirements:** R3

  **Dependencies:** Unit 2

  **Files:**
  - Create: `src/components/settings/IntegrationsTab.tsx`
  - Modify: `src/components/settings/SettingsForm.tsx` (remove Integrations content)

  **Approach:**
  - Move state: `connectModal`, `disconnectingPlatform`, `localConnections`
  - Move `SOCIAL_PLATFORMS` constant
  - Move handlers: `handleDisconnect`, OAuth redirect detection effect, `refreshConnections`
  - Props: `user`, `socialConnections`
  - IntegrationsTab renders `SocialConnectModal` internally

  **Patterns to follow:**
  - `src/components/settings/BillingTab.tsx`

  **Test scenarios:**
  - All 6 platform cards render with correct connected/disconnected state
  - Connect button opens SocialConnectModal for correct platform
  - Disconnect flow works
  - OAuth redirect detection on mount (from callback pages)
  - URL `?tab=integrations` navigates correctly

  **Verification:**
  - All social connect/disconnect flows work
  - SettingsForm.tsx is now a thin shell (~50-80 lines) containing only Tabs wrapper and tab imports

- [ ] **Unit 4: Reorder tabs and update SettingsForm shell**

  **Goal:** Reorder tabs to Billing → Preferences → Integrations → Profile. Make Billing the default tab. Clean up the now-thin SettingsForm.tsx shell.

  **Requirements:** R1

  **Dependencies:** Units 1-3

  **Files:**
  - Modify: `src/components/settings/SettingsForm.tsx`
  - Modify: `src/app/dashboard/settings/page.tsx` (update page header if needed)

  **Approach:**
  - Reorder `TabsTrigger` elements and `TabsContent` blocks: billing, preferences, integrations, profile
  - Set `defaultValue="billing"` on `<Tabs>` (currently defaults to "profile")
  - Update URL tab detection: if no `?tab=` param, default to billing
  - Simplify SettingsForm props — each tab receives only what it needs, SettingsForm just distributes

  **Patterns to follow:**
  - Current tab URL sync pattern via `useSearchParams`

  **Test scenarios:**
  - Landing on `/dashboard/settings` shows Billing tab
  - Each `?tab=` deep link works
  - Tab switching updates URL param
  - Tab order visually matches: Billing, Preferences, Integrations, Profile

  **Verification:**
  - Billing is first and default tab
  - All deep links preserved

- [ ] **Unit 5: Apply DESIGN.md visual alignment across all tabs**

  **Goal:** Systematically fix all DESIGN.md violations across every settings component. This is the core visual redesign unit.

  **Requirements:** R2

  **Dependencies:** Units 1-4 (work on decomposed components)

  **Files:**
  - Modify: `src/components/settings/ProfileTab.tsx`
  - Modify: `src/components/settings/PreferencesTab.tsx`
  - Modify: `src/components/settings/IntegrationsTab.tsx`
  - Modify: `src/components/settings/BillingTab.tsx`
  - Modify: `src/components/settings/SettingsForm.tsx` (tabs shell styling)
  - Modify: `src/app/dashboard/settings/page.tsx` (page header styling)

  **Approach:**
  - **Typography**: Replace arbitrary sizes (`text-[10px]`) with scale tokens. Apply `font-display` to all headings, `font-sans` to body. Add `tracking-wide` to overline labels.
  - **Colors**: Replace `bg-white` → `bg-card`, `text-gray-400` → `text-muted-foreground`, `bg-[#E5E7EB]` → `bg-muted`, `text-emerald-800` → `text-emerald-700`, `border-white` → `border-card`.
  - **Cards**: Replace raw card divs with shadcn `<Card>/<CardHeader>/<CardContent>` components. Add canonical card shadow.
  - **Components**: Replace custom textarea with shadcn `<Textarea>`. Verify all inputs use shadcn components.
  - **Shadows**: Replace `shadow-lg shadow-red-200` with DESIGN.md canonical shadow tokens.
  - **Tab styling**: Apply DESIGN.md section 8 tab patterns (default shadcn active style).
  - **Spacing**: Ensure consistent use of spacing scale (4/6/8/12 increments per DESIGN.md section 3).
  - **Page header**: Apply H1 pattern from DESIGN.md (`text-3xl lg:text-5xl font-bold font-display`).
  - **Status indicators**: Use DESIGN.md status color tokens for success/error/warning feedback.

  **Patterns to follow:**
  - DESIGN.md sections 1-5, 8, 13, 14, 21
  - AI Videos design system alignment solution as procedural template

  **Test scenarios:**
  - No hardcoded colors remain (grep for `bg-white`, `text-gray-`, `bg-[#`)
  - No arbitrary font sizes (grep for `text-[`)
  - All cards use shadcn Card component with proper shadow
  - Tab styling follows DESIGN.md
  - All label overlines have `tracking-wide`
  - Success/error messages use correct status tokens

  **Verification:**
  - Visual inspection confirms DESIGN.md alignment
  - Grep for anti-patterns returns zero matches in settings components
  - All existing functionality still works after restyling

- [ ] **Unit 6: Impeccable design quality validation**

  **Goal:** Run impeccable plugin skills (critique, audit, polish) to validate design quality and fix any issues found.

  **Requirements:** R7

  **Dependencies:** Unit 5

  **Files:**
  - Potentially modify any settings component based on audit findings

  **Approach:**
  - Run `/impeccable:audit` on the settings page for accessibility, performance, and theming checks
  - Run `/impeccable:critique` for UX evaluation (hierarchy, cognitive load, emotional resonance)
  - Run `/impeccable:polish` for final alignment, spacing, and micro-detail fixes
  - Fix any P0 or P1 issues found
  - Document P2+ issues as known tech debt if not trivially fixable

  **Test scenarios:**
  - Impeccable audit returns no P0 issues
  - All P1 issues resolved
  - Accessibility: proper labels, focus management, keyboard navigation
  - Visual hierarchy: clear section separation, logical reading order

  **Verification:**
  - Passes impeccable audit at P1 or better (no P0 issues) — matches success criteria from origin doc
  - Settings page feels cohesive with rest of dashboard

## System-Wide Impact

- **Interaction graph:** OAuth callback pages (`/dashboard/settings/{platform}-callback/`) redirect back to settings with `?tab=integrations` query param. Tab value names must not change. The `SocialConnectModal` triggers OAuth flows via API routes — unchanged.
- **Error propagation:** Toast notifications via `sonner` are used consistently. Each tab handles its own error states. No cross-tab error propagation.
- **State lifecycle risks:** Preferences auto-save debounce uses `useRef` timer. During decomposition, ensure the ref and cleanup effect move together to PreferencesTab. Orphaned timers could cause save-after-unmount.
- **API surface parity:** No API changes. All existing endpoints (`/api/settings/avatar`, `/api/{platform}/disconnect`, `/api/credits/transactions`) remain unchanged.
- **URL contract:** `?tab=profile|preferences|integrations|billing` deep links must continue working. Default changes from `profile` to `billing`.

## Risks & Dependencies

- **Debounce timer migration**: The preferences auto-save `useRef` timer must move atomically with its cleanup effect to PreferencesTab. If separated, saves could fire after unmount or not fire at all. Mitigation: Extract the complete `useRef` + `useEffect` + `savePreferences` as a unit.
- **OAuth redirect detection**: The `useEffect` that reads `searchParams` for OAuth success/error must move to IntegrationsTab and fire on mount. Verify it still triggers correctly in the decomposed structure.
- **Visual regression**: Restyling every component risks subtle regressions (misaligned elements, missing padding). Mitigation: Use impeccable audit (Unit 6) and manual visual comparison.

## Sources & References

- **Origin document:** [docs/brainstorms/2026-03-27-settings-page-redesign-requirements.md](docs/brainstorms/2026-03-27-settings-page-redesign-requirements.md)
- Related code: `src/components/settings/BillingTab.tsx` (extraction pattern), `src/components/settings/SettingsForm.tsx` (target)
- Design system: `DESIGN.md`
- Institutional learnings: `docs/solutions/ui-bugs/ai-videos-design-system-alignment-2026-03-26.md`, `docs/solutions/ui-bugs/settings-command-center-cosmetic-ui-without-persistence.md`
