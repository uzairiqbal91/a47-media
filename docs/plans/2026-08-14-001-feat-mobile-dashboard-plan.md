---
title: Mobile Dashboard - Plan
type: feat
date: 2026-08-14
topic: mobile-dashboard
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Mobile Dashboard - Plan

## Goal Capsule

- **Objective:** Make the six customer-reachable `/dashboard` pages — AI Videos, AI Images, AI Avatars, AI Voice, Story Studio, Reels — usable on a phone, installable to the home screen, and navigable by a bottom tab bar. Settings is already responsive and needs no work. Mission Control, client workspaces (`/w/[workspaceId]`), and Articles are not active scope.
- **Product authority:** This plan owns the phone experience of the six studio pages and the shared dashboard shell below the desktop breakpoint. It does not own approvals, staff surfaces, or any mobile work outside `/dashboard`.
- **Design authority:** `DESIGN.md` governs breakpoints, the z-index ladder, touch-target sizing, and the Dialog/Sheet mobile conventions. This plan adds new elements to that ladder and updates the responsive section; it does not fork the design system.
- **Execution profile:** Front-load the shared foundations (U1–U6), then convert the studios. Verification is manual at named viewport widths — the repo has no browser test runner.
- **Independent increment:** R16–R18 and U14 (home-screen install) ship on their own track. They serve no success criterion, and their one external prerequisite — a square icon source — must not gate the studio conversions or the plan's Definition of Done.
- **Stop conditions:** Stop and ask if a change would alter desktop layout above `lg`, if a studio conversion requires reworking its generation lifecycle, or if the nav surface changes without a matching check of the gated-route allowlist.
- **Tail ownership:** Standalone runs own commit, PR, and CI. No CI job runs `next build` or a type-check, so the local gates in the Verification Contract are the only things standing between a type error and `main`.
- **Open blockers:** None. U14's icon prerequisite is satisfied — the install icon set exists at `public/icons/`.

**Product Contract preservation:** changed — R1 (its premise was wrong: Next.js already emits the viewport meta by default, so the requirement now owns cover-fit and theme colour instead), R2 (floor width normalised from 360px to 320px to match the design system's sweep), R4 (restructured to cite `DESIGN.md`'s existing touch-target rule rather than restate it — no scope change), the studio group (AI Voice removed; it is already single-column and its generation is synchronous — now covered by R23), R13 and R14 (Reels has no combined render to play, and Story Studio's editing entry point is the wizard, not only the canvas), R15 (the resume mechanism is now named), R20 (scoped to non-staff destinations; Mission Control is gated server-side and sits outside the client route guard), R25 (the refusal now renders inside the creation sheet). R19, R21–R26 are new requirements from research and review findings.

---

## Product Contract

### Summary

Six `/dashboard` pages become usable on a phone: the three split-pane studios open on results with creation moved into a creation sheet, a bottom tab bar replaces the hamburger, and the app installs to the home screen. Story Studio and Reels get a phone list plus a designed hand-off that keeps editing on desktop.

### Problem Frame

A paying publisher customer tried to use the product from their phone and abandoned the task entirely. They were trying to do four things: start a generation, check whether a job had finished, watch the result, and approve it.

The dashboard shell is not the cause. A mobile header with a hamburger and a slide-out drawer already ships (`src/components/dashboard/DashboardHeader.tsx`), and the drawer carries the same nav items as desktop (`src/components/dashboard/NavSheetContent.tsx`). Navigation works. The destinations do not.

The primary cause is fixed-width desktop split-panes. `AiVideoStudio.tsx` and `AvatarStudio.tsx` pin a 380px control panel, `AiImageStudio.tsx` a 340px one, `ReelStudio.tsx` a 380px one — all `flex-shrink-0` inside a `flex` row with no stacking fallback. On a 390px phone the control panel alone consumes the screen and pushes the results area past the right edge, where it cannot be reached. The customer could plausibly create but never see.

The second cause is hover. Result cards hide their primary action behind `group-hover:opacity-100` — `VideoCard.tsx`, `ImageCard.tsx`, `ImagePromptBar.tsx`, `AvatarHistoryList.tsx` all use the same idiom. Phones have no hover.

Two things that look like causes are not. The app has no `viewport` export, but Next.js App Router already emits `width=device-width, initial-scale=1` as its baseline, so pages are not rendering scaled-down. And job progress is already drawn on the result cards themselves — `VideoHistoryList.tsx` marks processing rows and `VideoCard.tsx` renders a shimmer, spinner, and queue position — so "is it done yet?" is already answered, just unreachable behind the overflow.

Settings escaped all of it because it uses a single narrow column and collapses its tab labels below `sm` — a shape no studio page uses.

### Key Decisions

- KD1. **Results first, creation in a sheet drawn over the results.** Three of the customer's four tasks begin with seeing what is already there, and this is the shape a native app would want later. (session-settled: user-directed — chosen over stacking the form above the results and over a Create/Results tab pair: "is it done yet?" is the most frequent action and should cost zero taps.) Governs R7, R8, R9, R25.
- KD2. **A bottom tab bar replaces the hamburger below the desktop breakpoint.** Seven destinations fit a 4-pinned-plus-More bar, and the user asked for an app-like feel. (session-settled: user-directed — chosen over keeping the hamburger alone and over running both at once: two navigation systems on one screen read as unfinished.) Governs R5, R20, R26.
- KD3. **Story Studio and Reels are watch-and-manage on a phone; their editors stay on desktop.** The node canvas is a drag-and-drop graph and the reel builder is a fixed rail; rebuilding either for touch is a separate project that would consume this one. (session-settled: user-directed — chosen over full mobile editing and over leaving both surfaces broken: a designed hand-off is honest, a broken canvas is not.) Governs R13, R14, R15, R24.
- KD4. **Shared causes are fixed before individual pages.** Touch-reachable controls, safe-area handling, and the tab bar each improve several pages at once, so page-by-page tuning starts from a working baseline rather than repeating the same fix six times. (session-settled: user-directed — chosen over depth-first on two pages and over a breadth-first "nothing is broken" pass.)
- KD5. **Approvals are out of scope, and this plan therefore does not fully close the originating complaint.** No approve/reject surface exists inside the six studio pages. A publisher approves through the agent chat in their client workspace (`src/components/workspace/AgentApprovalCard.tsx`), and staff approve through `src/app/dashboard/clients/[workspaceId]/approvals/page.tsx`, behind a staff guard. Three of the customer's four tasks are covered. (session-settled: user-directed — approvals declared not a priority.)
- KD6. **The credit balance moves to the mobile header.** A phone user should see what they have left before they spend it, not only after a refusal. (session-settled: user-directed — chosen over deferring it on the argument that the creation sheet's in-place refusal message already diagnoses a failure: seeing the balance beforehand prevents the failed attempt.) Governs R21.

### Actors

- A1. **Publisher customer** — a paying user on their own phone, reaching only the customer nav destinations. The originating complaint is theirs.
- A2. **A47 staff / operator** — the same six pages plus Mission Control, which stays desktop-only.

### Requirements

**Shared foundations**

- R1. The app declares `viewportFit: 'cover'` and a theme colour so that safe-area insets resolve on notched devices and an installed launch renders correct system chrome.
- R2. No page in scope scrolls horizontally at 320px viewport width.
- R3. Every control whose only current reveal is hover is reachable by touch on phone widths, including the primary action on every result card.
- R4. Interactive targets on phone widths meet the touch-target rule already set in `DESIGN.md` §12; this plan adds no new sizing rule.
- R5. Below the desktop breakpoint, a persistent bottom tab bar carries AI Videos, AI Images, AI Avatars, and AI Voice, plus a More entry that opens a bottom sheet reaching Story Studio, Reels, Settings, Help, and — for staff — Mission Control. The hamburger drawer does not render alongside it.
- R26. The bottom tab bar exposes itself as a navigation landmark with an accessible label, and marks the active destination by more than colour, per `DESIGN.md` §12.
- R6. Page content is never obscured by the bottom tab bar or by device safe areas such as a notch or home indicator.
- R19. Every persistent floating element — the help chat widget, toasts, the Create button, and any in-progress indicator — sits clear of the bottom tab bar and inside the safe area, and each takes an assigned slot in the `DESIGN.md` z-index ladder rather than a new arbitrary value.
- R20. Every destination the tab bar or its More sheet exposes to a non-staff user is permitted by the client-side route guard. Mission Control is excluded: it sits outside `/dashboard`, is never reached by that guard, and is gated server-side on `is_staff`.
- R21. A publisher's remaining credit balance is visible on phone widths without opening a menu.
- R22. `DESIGN.md` describes the bottom tab bar as the product's mobile navigation and carries the new z-index slots, so the design system stops documenting a pattern the product no longer ships.

**Split-pane studios — AI Videos, AI Images, AI Avatars**

- R7. On phone widths each of these studios opens on the user's existing results, not on the creation form.
- R8. Creation controls are reachable from the results view in one tap and present as a height-capped sheet drawn over the results, scrolling internally when the form exceeds that cap.
- R9. A successful submission from the creation sheet dismisses the sheet and returns the user to the results view with the new job visible in its pending state.
- R25. A rejected submission keeps the creation sheet open and renders the refusal inside the sheet, where the on-screen keyboard cannot cover it and it does not auto-dismiss.
- R10. A job's progress state stays legible from the results view alone, without opening the item. The restructure must not lose the per-card status already rendered today.
- R11. Result media opens to a viewer that fits the phone screen, keeps its controls on-screen, and closes through a visible control.
- R12. Result grids render a single column at 320px rather than preserving a desktop column count.

**AI Voice**

- R23. AI Voice keeps its existing single-column, form-above-history shape and gains no creation sheet; it receives the shared foundations and a phone-legible history list only.

**Story Studio and Reels**

- R13. On phone widths, Story Studio lists the user's projects with the management actions already available on desktop and plays back the shots that have rendered; Reels lists the user's reels and plays the individual assets that exist.
- R24. The Reels list is reachable on a phone without loading the reel builder.
- R14. Entering any Story Studio project editing surface — the step wizard or the node canvas — and entering the Reels builder each present a designed hand-off screen on phone widths instead of the editor.
- R15. The hand-off screen names the action being deferred and offers a control that copies a link to the project or reel, with a visible confirmation, so the user can resume it on a larger screen.

**Home-screen install**

- R16. The app installs to a phone home screen under the product name with a square icon at the standard install sizes.
- R17. Launched from the home screen, the app runs without browser chrome and lands on the authenticated dashboard.
- R18. An installed launch reuses the existing session; the user is not asked to sign in again solely because the app was opened from the home screen. When the session has genuinely expired, sign-in renders inside the installed window rather than escaping to the browser.

### Screen composition

The phone shape of a split-pane studio — what R7 through R12 and R25 describe:

```mermaid
flowchart TB
  H["Page header: title, credit balance, notifications, account"]
  R["Results — the default view, fills the screen"]
  C["Create button — floats above the results, clear of the tab bar"]
  S["Creation sheet — height-capped, scrolls internally"]
  N["Bottom tab bar: Videos · Images · Avatars · Voice · More"]
  H --> R
  R --> C
  C -->|tap| S
  S -->|accepted| R
  S -->|refused: reason renders in the sheet| S
  R --> N
```

Navigation reachability — what R5, R20, and R26 describe:

```mermaid
flowchart TB
  T["Bottom tab bar"]
  T --> V["AI Videos"]
  T --> I["AI Images"]
  T --> A["AI Avatars"]
  T --> O["AI Voice"]
  T --> M["More — opens a bottom sheet"]
  M --> SS["Story Studio"]
  M --> RE["Reels"]
  M --> SE["Settings"]
  M --> HP["Help"]
  M --> MC["Mission Control — staff only"]
```

### Key Flows

- F1. Check on a job from a phone
  - **Trigger:** A1 opens the app from the home screen after starting a generation earlier.
  - **Steps:** The installed app lands on the last studio; the results view is the first thing on screen; the pending job's state is legible without opening it.
  - **Outcome:** The user knows whether the job finished without navigating or scrolling past a form.
  - **Covered by:** R7, R10, R17, R18

- F2. Watch a finished result
  - **Trigger:** A1 taps a finished result card.
  - **Steps:** The card's primary action is visible without hover; tapping opens a viewer sized to the phone; the viewer's controls stay on-screen; a visible control closes it back to the results view.
  - **Outcome:** The user watches the result and returns to the grid.
  - **Covered by:** R3, R11, R12

- F3. Start a generation from a phone
  - **Trigger:** A1 taps Create from the results view.
  - **Steps:** The creation sheet draws over the results; the user fills it and submits. On acceptance the sheet dismisses and the new job appears as pending. On refusal the sheet stays open with the reason rendered inside it.
  - **Outcome:** Either the job is queued and the user is back where they can watch for it, or they can read why it was refused and fix it.
  - **Covered by:** R8, R9, R25

- F4. Reach a Story Studio project from a phone
  - **Trigger:** A1 opens Story Studio through the More sheet.
  - **Steps:** The project list renders; the user opens a project and plays what has rendered; opening the project's editing surface presents the hand-off screen, which copies a link on tap.
  - **Outcome:** The user reviews their story and has the link to finish it elsewhere, without meeting a wizard or canvas built for a mouse.
  - **Covered by:** R5, R13, R14, R15

### Acceptance Examples

- AE1. Hover-only control on a touch device
  - **Covers R3.**
  - **Given** a finished video in the results grid on a phone,
  - **When** the user looks at the card without tapping it,
  - **Then** the play affordance is already visible, not waiting on a hover that will never arrive.

- AE2. Creation returns to results
  - **Covers R8, R9.**
  - **Given** the creation sheet is open over the results on a phone,
  - **When** the user submits a generation and the server accepts it,
  - **Then** the sheet dismisses and the results view shows the new job in its pending state without a further navigation step.

- AE6. Refused submission keeps the sheet and shows why
  - **Covers R25.**
  - **Given** the creation sheet is open, the on-screen keyboard is up, and the account has insufficient credits,
  - **When** the user submits,
  - **Then** the sheet stays open and the refusal renders inside it, readable without dismissing the keyboard and without auto-disappearing.

- AE3. Editor hand-off
  - **Covers R14, R15.**
  - **Given** a phone-width viewport,
  - **When** the user opens a Story Studio project or the Reels builder,
  - **Then** a designed screen names the deferred action and offers a copy-link control that confirms on tap, and neither the wizard, the canvas, nor the builder renders.

- AE7. Floating elements clear the tab bar
  - **Covers R6, R19.**
  - **Given** a phone with a home indicator and a toast currently showing,
  - **When** the bottom tab bar is rendered,
  - **Then** the toast, the help chat bubble, and the Create button are all fully visible above the tab bar and above the home indicator, and none overlaps another.

- AE8. Non-staff destinations stay reachable
  - **Covers R20.**
  - **Given** a default user whose `full_platform_access` is false,
  - **When** they tap any non-staff destination in the tab bar or its More sheet,
  - **Then** the destination loads and the client-side route guard does not redirect them away.

- AE4. Installed launch keeps the session
  - **Covers R17, R18.**
  - **Given** the app was installed to the home screen while signed in,
  - **When** the user launches it from the home screen,
  - **Then** it opens without browser chrome on an authenticated dashboard page and does not present a sign-in screen.

- AE9. Expired session stays inside the installed app
  - **Covers R18.**
  - **Given** the installed app is launched with an expired session,
  - **When** the app redirects to sign-in,
  - **Then** the sign-in page renders inside the installed window and returns the user to the dashboard after signing in, rather than opening in the browser.

- AE5. Tablet portrait
  - **Covers R5.**
  - **Given** a tablet held in portrait at 768px width,
  - **When** any page in scope loads,
  - **Then** it receives the phone treatment — bottom tab bar, stacked studio — rather than the desktop split-pane, because the desktop breakpoint sits above that width.

### Success Criteria

- The customer who complained can start a generation, check its progress, and watch the result on their phone without pinch-zoom or horizontal scroll — verified by performing that whole task on a real phone in each converted studio.
- No page in scope scrolls horizontally at 320px.
- The product can be demonstrated from a phone in a live meeting without narrating around a broken layout.
- Approvals remain the one task from the original complaint that a phone still cannot complete.

### Scope Boundaries

**Deferred for later**

- Full mobile editing for the Story Studio wizard and node canvas, and for the Reels builder. A separate design project, not a responsive pass.
- The approve/reject surfaces on a phone — the client-workspace agent chat and the staff approvals queue. Neither sits inside the six studio pages.
- Client workspaces (`/w/[workspaceId]`) on a phone.
- A combined sequential preview for Reels. None exists on desktop either; the final stitch runs on the user's own machine.
- An asynchronous rework of AI Voice generation, which today blocks until the audio returns.
- Offline support and background sync. Home-screen install covers launch and chrome, not availability without a network.
- Landscape-specific layouts.

**Deferred to Follow-Up Work**

- AI Images has no per-job polling and no mount-time resume, unlike Videos and Avatars. Backgrounding the tab mid-generation can strand a placeholder in "processing" until a manual reload — a phone-native behaviour this plan makes more likely without fixing. The fix is an async rework, not a layout change.
- Adding a browser test runner so responsive behaviour can be asserted rather than eyeballed.
- A re-auth boundary for the installed app. Today its session lifetime is the existing Supabase refresh-token lifetime and device lock is the assumed protection; a shorter boundary is a product decision, not a layout one.
- Telling a phone user where approval happens today. This plan applies its hand-off principle to editing but not to approvals.

**Outside this work**

- Mission Control on a phone. It stays desktop-only by design, not by deferral.
- `/dashboard/articles`, dead and reachable only by direct URL. Excluded and left untouched; removing or redirecting it is separate work.
- `/dashboard/settings`, already responsive.
- Any change to desktop behaviour above the breakpoint.
- A native mobile application.

<!-- ce-section: work-relationships -->
### How This Work Fits Together

This plan owns the phone experience of the six customer-reachable `/dashboard` pages. The breakdown below is the current understanding of the surrounding mobile work, not a committed roadmap.

- Mobile approvals
  - Depends on this plan for the shell conventions — tab bar, safe areas, z-index slots.
  - Still to decide whether a publisher's approval surface stays in the client-workspace agent chat or moves into the studio result view, which would pull it into this plan's territory.
  - Closes the fourth task from the originating complaint, which this plan leaves open.
- Mobile client workspaces (`/w/[workspaceId]`)
  - Shares the shell conventions established here.
  - Can proceed independently of the studio-page work.
- Touch-native Story Studio and Reels editors
  - Depends on this plan's hand-off screen as the interim state it eventually replaces.
  - Can proceed independently of the other mobile surfaces.
- Asynchronous AI Voice and AI Images job lifecycles
  - Enables a creation sheet for AI Voice and removes the stranded-placeholder risk for AI Images.
  - Can proceed independently of everything above.

Scope Boundaries above remains the authority on what this plan excludes.

### Dependencies / Assumptions

- The install icon set exists at `public/icons/` — `icon-512.png`, `icon-192.png`, `icon-maskable-512.png`, and `apple-touch-icon.png`. All are full-bleed squares with no baked-in corner rounding, built from the wordmark's glyphs (navy `#12122E`, coral `#FF3C51`, cream `#F9FAFB`). U14 consumes these; it does not generate them, and it must not fall back to upscaling `src/app/apple-icon.png`.
- The desktop breakpoint stays at `lg`, so tablet portrait receives the phone treatment (AE5).
- The mobile navigation drawer that ships today works; the tab bar replaces it rather than repairing it.
- `playsInline` is set on the result-playback video elements across the studios, so inline playback on iOS is assumed working. The one exception, `VideoGeneratorForm.tsx`'s reference preview, is not a result-playback surface.
- The four pinned tab-bar tools are AI Videos, AI Images, AI Avatars, and AI Voice. Story Studio and Reels sit behind More by design, not by omission.
- Scope covers the six pages reachable from the customer navigation. Other routes under `/dashboard` are redirect stubs, staff-only pages, or OAuth callbacks.

### Outstanding Questions

Nothing blocks planning or implementation.

**Deferred to planning**

- Whether the installed app's name reads "A47 Media" (root metadata) or "Media Workbench" (in-app branding) (R16).

### Sources / Research

- `src/lib/dashboard/nav-items.ts` — the customer nav is seven items; Help is not among them (it is a hardcoded card in `NavSheetContent.tsx`); Mission Control is the sole staff-only entry.
- `src/lib/constants/feature-gating.ts` — `ALLOWED_ROUTES_FOR_GATED_USERS` already contains all seven customer destinations plus `/dashboard/help`, so R20 is a regression guard, not new work.
- `src/components/dashboard/DashboardRouteGuard.tsx` — a client-side `router.replace` in an effect, i.e. a UX redirect, not a security boundary. `src/app/mission-control/page.tsx` re-checks `is_staff` server-side.
- `docs/solutions/conventions/new-dashboard-section-must-touch-nav-and-gating-allowlist.md` — the documented failure mode when the two lists drift: a clean server 200 followed by a client-side redirect that reads as a router bug.
- `docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md` — a non-`fixed` sibling inside the shell's `flex h-screen` row becomes a horizontal flex item and eats a column. The basis for KTD1.
- `docs/solutions/architecture-decisions/ai-studio-horizontal-panel-layout-restructure.md` and `docs/solutions/ui-bugs/ai-studio-left-panel-clipping-behind-sidebar.md` — the split-pane's dependence on `flex-shrink-0`, `min-w-0`/`min-h-0`, and the absence of negative margins.
- `docs/solutions/ui-bugs/chat-panel-width-collapse-wrapper-div.md` — percentage widths collapse without a sized parent; relevant when re-parenting panels into a stacked column.
- `DESIGN.md` §7.4 (z-index ladder), §12 (touch targets, colour-never-alone), §14 (responsive breakpoints and the current mobile-nav description) — the design authority this plan binds to and updates.
- `src/components/ui/sheet.tsx` — `sheetVariants` defines a `bottom` side as `inset-x-0 bottom-0 border-t` with no max-height and no internal scroll, and has no existing call site. The basis for KTD2.
- `src/components/ai-videos/AiVideoStudio.tsx` — `handleSubmit` returns `Promise<boolean>` and surfaces refusals through `toast.error`, so the reason is not in the return value. The basis for KTD12.
- `src/components/ai-voice/VoiceStudio.tsx` — already single-column; `handleGenerate` awaits the API synchronously and only appends a generation once complete. The basis for R23 and KTD4.
- `src/components/story-studio/StoryStudioWorkspace.tsx` — a project opens to the step wizard by default, not the canvas. The basis for R14 and KTD5.
- `src/components/reels/ReelHandoverPanel.tsx` — the final stitch runs on the user's own machine with ffmpeg; no server render exists. The basis for R13 and KTD6.
- `src/components/help/FAQChatWidget.tsx` (`fixed bottom-6 right-6 z-50`, panel at `bottom-20 right-6 left-6`) and the `Toaster` mount in `src/app/dashboard/layout.tsx` — the floating elements occupying the space the tab bar and Create button need. The basis for R19.
- `src/components/dashboard/DashboardHeader.tsx` — the credit balance pill lives inside the desktop-only header. The basis for R21.
- `src/hooks/useReducedMotion.ts` — the repo's only `matchMedia` consumer, and marketing-scoped. There is no viewport hook to reuse. The basis for KTD11.
- `vitest.config.ts` (`jsdom`, `css: false`) and `vitest.setup.ts` (stubs `matchMedia` to `matches: false`) — the basis for KTD8 and the Verification Contract's testability rule.
- `.github/workflows/` — `unit.yml` runs `test:run` and `static-guards.yml` runs `lint:rpc-guard`; no workflow runs `next build` or `tsc`.
- `docs/plans/2026-03-12-003-fix-mobile-responsive-sidebar-layout-plan.md` — produced today's mobile drawer and explicitly deferred "bottom nav, gestures", which this plan picks up.
- `docs/plans/2026-03-25-003-refactor-token-extraction-and-phase2-responsive-plan.md` — the active marketing responsive effort; its verification widths are reused here.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **The bottom tab bar is a `fixed` element, not a flex sibling.** The dashboard shell is a `flex h-screen` row, so any static or sticky sibling of `<main>` becomes a horizontal flex item and consumes a column — a bug this repo already shipped and fixed once. Governs R5, R6.
- KTD2. **The creation sheet builds on the existing Radix-backed `Sheet` with `side="bottom"`, capped in height with an internal scroll region.** The variant supplies neither a max-height nor overflow handling and has no existing call site, so both are this plan's to add — without them a generator form overflows off the top of the screen, reproducing the failure this work exists to fix. The accepted trade-off is no drag-to-dismiss and no snap points; dismissal is by the sheet's close control, overlay tap, or Escape. Governs R8.
- KTD3. **Each split-pane studio is converted independently; no shared studio-shell layout component.** (session-settled: user-approved — chosen over introducing a shared studio shell: the four shells use two different height formulas and two different construction styles, so one abstraction touching all of them at once raises regression risk more than it removes duplication.) Governs R7, R12. A small shared creation-sheet primitive (U6) is not a studio shell and is explicitly in scope.
- KTD4. **AI Voice keeps its synchronous generation and gains no creation sheet.** (session-settled: user-approved — chosen over an async rework of Voice generation: it has no pending state for a dismissed sheet to return to, and reworking its lifecycle is out of proportion to a layout pass.) Governs R23.
- KTD5. **The Story Studio hand-off is gated at the project editing route, not at a specific inner view.** (session-settled: user-approved — chosen over gating only the node canvas: a project opens to the step wizard first, so canvas-only gating would strand phone users in a six-step form.) Governs R14.
- KTD6. **The Reels phone view shows the individual assets that exist rather than a combined preview.** (session-settled: user-approved — chosen over building a sequential player: no server-side final render exists on any platform, so a combined preview would be new product surface, not a mobile adaptation.) Governs R13.
- KTD7. **Safe-area and dynamic-viewport-height handling lands once as shared CSS utilities, not per component.** `globals.css` today has no `env()`, no `dvh`, and no safe-area handling, so there is no existing convention to extend — this establishes one. Governs R6, R19.
- KTD8. **Responsive behaviour is verified by hand at the design system's widths; no browser test runner is added.** (session-settled: user-approved — chosen over adding a browser runner in this plan: the existing suite runs `jsdom` with CSS disabled and cannot assert layout, and standing up a runner is its own project.)
- KTD9. **The tab bar and the help widget are suppressed on the OAuth callback routes** under `/dashboard/settings`, which auto-redirect within seconds and read as transient. Governs R5.
- KTD10. **Install icons are generated from a new square source, not upscaled from the existing 180px `apple-icon.png`.** Governs R16.
- KTD11. **A shared client viewport hook owns the phone/desktop split wherever a component must not mount.** Tailwind `lg:` prefixes only hide; they cannot prevent the Story Studio wizard, the node canvas, or the Reels builder from mounting, which R14 and R24 require. The hook is a U1 foundation every later unit consumes, and it carries the `isMounted` hydration guard already used in `DashboardHeader.tsx`. Governs R14, R24, and the mounting half of R7.
- KTD12. **A refused submission returns its reason to the caller and renders it inside the creation sheet.** The submit contract is a result carrying an optional failure message, not a bare boolean. (session-settled: user-directed — chosen over repositioning the existing toasts above the keyboard and tab bar: a message that auto-dismisses is the wrong shape for "here is why this failed", and the toast corner is exactly where the keyboard and the tab bar both sit.) Governs R25. All three studios need this retrofit, including AI Videos, whose handler returns `Promise<boolean>` and sends the reason to a toast.
- KTD13. **The More entry opens a bottom sheet.** (session-settled: user-directed — chosen over reusing the left slide-out drawer and over a dedicated page: the sheet opens adjacent to the thumb that tapped it and reuses the primitive U6 already establishes.) Governs R5.
- KTD14. **The hand-off screen's resume action copies a link to the project or reel, with a visible confirmation.** (session-settled: user-directed — chosen over emailing the link and over a message with no action: copying needs no new plumbing and matches what people already do to move something between devices.) Governs R15.

### High-Level Technical Design

**Shell layering below `lg`.** Every persistent element is `fixed` and takes an assigned slot in the existing ladder. The tab bar and the Create button are the new entries; the rest already have slots and only move.

```mermaid
flowchart TB
  subgraph Shell["Dashboard shell — flex h-screen row"]
    Main["main — scrolls; bottom padding clears the tab bar + safe area"]
  end
  subgraph Fixed["Fixed layer — outside the flex row"]
    Header["Mobile header z-30 — title, credit balance, bell, avatar"]
    TabBar["Bottom tab bar — new slot in the ladder"]
    Fab["Create button — new slot; floats above the tab bar"]
    Help["Help chat widget — repositioned above the tab bar"]
    Toast["Toaster — repositioned; z-index overridden via its style prop"]
    Sheet["Creation sheet, More sheet, lightboxes z-50"]
  end
  Main --- TabBar
  TabBar --- Fab
  TabBar --- Help
  TabBar --- Toast
```

**Per-page treatment.** The six pages do not get the same work; this table is the map.

| Page | Split-pane conversion | Creation sheet | Submit-contract retrofit | Hand-off screen |
|---|---|---|---|---|
| AI Videos | yes | yes | yes — returns a bare boolean, reason goes to a toast | — |
| AI Images | yes | yes | yes | — |
| AI Avatars | yes | yes | yes | — |
| AI Voice | no — already single-column | no | no | — |
| Story Studio | no | no | no | yes |
| Reels | no | no | no | yes |

**Submit-result contract.** Each studio's submit handler returns one uniform result: accepted, or refused with a message. The creation sheet dismisses on the first and stays open rendering the message on the second. No studio returns this today — AI Videos returns accept/reject without the reason, and Images and Avatars return neither.

### Sequencing

U1–U6 are the shared foundations and land first. U2 and U3 in particular must precede any studio conversion, or each conversion will be tuned against a shell that then moves — the Unit Index encodes this through U6 and directly on U10, U12, and U13. U7 lands before U8 and U9, which both name it as the conversion template; U8 and U9 may then proceed in either order or in parallel. U11 and U14 are independent of the studio work. U15 lands last, recording what U2 and U3 actually built.

---

## Implementation Units

### Unit Index

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U1 | Viewport, theme colour, safe-area utilities, viewport hook | `src/app/layout.tsx`, `src/app/globals.css`, `src/hooks/` (new) | — |
| U2 | Bottom tab bar, More sheet, and drawer retirement | `src/components/dashboard/`, `src/lib/dashboard/nav-items.ts`, `src/app/dashboard/layout.tsx` | U1 |
| U3 | Floating-element reconciliation | `src/components/help/FAQChatWidget.tsx`, `src/app/dashboard/layout.tsx` | U2 |
| U4 | Credit balance on the mobile header | `src/components/dashboard/DashboardHeader.tsx` | U2 |
| U5 | Touch-reachable card controls | `src/components/ai-videos/VideoCard.tsx`, `src/components/ai-images/ImageCard.tsx`, `src/components/ai-avatars/AvatarHistoryList.tsx`, `ImagePromptBar.tsx` | U1 |
| U6 | Creation-sheet primitive and submit contract | `src/components/dashboard/` (new), `src/components/ui/sheet.tsx` | U1, U3 |
| U7 | AI Videos results-first | `src/components/ai-videos/AiVideoStudio.tsx`, `VideoHistoryList.tsx` | U2, U6 |
| U8 | AI Images results-first | `src/components/ai-images/AiImageStudio.tsx`, `ImageGrid.tsx`, `src/app/dashboard/ai-images/page.tsx` | U2, U6, U7 |
| U9 | AI Avatars results-first | `src/components/ai-avatars/AvatarStudio.tsx`, `AvatarHistoryList.tsx` | U2, U6, U7 |
| U10 | AI Voice phone pass | `src/components/ai-voice/VoiceStudio.tsx`, `VoiceHistoryList.tsx` | U2, U3 |
| U11 | Media viewers at phone widths | `src/components/ai-videos/VideoLightbox.tsx`, `src/components/ai-images/ImageLightbox.tsx`, `src/components/ai-avatars/AvatarLightbox.tsx` | U1 |
| U12 | Story Studio phone list and hand-off | `src/components/story-studio/StoryStudioLanding.tsx`, `StoryStudioWorkspace.tsx` | U2, U3 |
| U13 | Reels list split and hand-off | `src/components/reels/ReelStudio.tsx`, `src/app/dashboard/reels/` | U2, U3 |
| U14 | Web app manifest and install icons | `src/app/` (new manifest route), icon assets | U1 |
| U15 | Design system update | `DESIGN.md` | U2, U3 |

### U1. Viewport, theme colour, safe-area utilities, viewport hook

- **Goal:** Establish the viewport declaration, the CSS foundation, and the breakpoint hook that every later unit depends on.
- **Requirements:** R1, R6
- **Dependencies:** none
- **Files:** `src/app/layout.tsx`, `src/app/globals.css`, `src/hooks/` (new viewport hook)
- **Approach:**
  1. Add a `viewport` export to the root layout alongside the existing `metadata` object. Next requires it as a separate export, not a `metadata` key. It sets cover fit and the theme colour; it must not set `maximumScale` or `userScalable: false`, which would block pinch-zoom and fail the touch-target intent behind R4.
  2. Add shared safe-area and dynamic-viewport-height utilities to `globals.css`. There is no existing `env()`, `dvh`, or safe-area handling to extend, so this is the first and only definition — per KTD7, later units consume these rather than inlining their own. Prefer `dvh` over `vh`: `100vh` overstates the visible viewport on mobile browsers.
  3. Add the shared client viewport hook per KTD11, carrying the `isMounted` hydration guard pattern from `DashboardHeader.tsx` so the server and first client render agree.
  4. Choose the theme colour from the existing token set rather than a new hex value; the mobile header's ink background is the natural match.
- **Patterns to follow:** the existing CSS-variable block in `globals.css`; the token names in `DESIGN.md` §15; `DashboardHeader.tsx`'s `isMounted` guard.
- **Test scenarios:**
  - The root layout exports `viewport` separately from `metadata`, and the exported object sets cover fit and a theme colour.
  - The exported viewport does not disable user scaling.
  - The viewport hook reports desktop on first render before mount, then the real value after mount.
  - The hook reports the phone branch when `matchMedia` is stubbed to match — note `vitest.setup.ts` stubs it to `matches: false` globally, so each such test must override it.
- **Verification:** `npm run build` succeeds; the rendered document head carries a viewport meta with cover fit and a theme-colour meta.

### U2. Bottom tab bar, More sheet, and drawer retirement

- **Goal:** Replace the hamburger drawer below `lg` with a persistent bottom tab bar plus a More sheet, without losing a destination or stranding a user behind the route guard.
- **Requirements:** R5, R6, R20, R26
- **Dependencies:** U1
- **Files:** `src/components/dashboard/` (new tab-bar and More-sheet components), `src/components/dashboard/DashboardHeader.tsx`, `src/components/dashboard/NavSheetContent.tsx`, `src/lib/dashboard/nav-items.ts`, `src/app/dashboard/layout.tsx`
- **Approach:**
  1. Add Help to `nav-items.ts` as a nav entry and remove the hardcoded "Need Help?" card from `NavSheetContent.tsx`. Help is a required More destination but is not in the nav module today, so partitioning the existing list alone would silently drop it.
  2. Add the tab bar as a `fixed` element rendered from the dashboard layout, outside the `flex h-screen` row — per KTD1, a static or sticky sibling of `<main>` becomes a flex item and eats a column.
  3. Partition the nav items into pinned and overflow rather than duplicating the list; the nav module stays the single source of destinations.
  4. Build the More entry as a bottom sheet per KTD13, reusing the same `Sheet` primitive U6 establishes. Give the More entry an active state that reflects any overflow destination — the current active check compares a single path prefix and has no notion of a compound destination.
  5. Wrap the bar in a navigation landmark with an accessible label, matching the `role="navigation"` / `aria-label` the retiring drawer carries, and mark the active tab with `aria-current` in addition to its visual state (R26; `DESIGN.md` §12 forbids colour-alone signalling).
  6. Verify `ALLOWED_ROUTES_FOR_GATED_USERS` still contains every non-staff destination the bar and More expose. All of them are present today, so this is a regression guard, not new work — but drift here produces a clean server 200 followed by a client-side redirect that reads as a router bug. Mission Control is excluded per R20.
  7. Remove the hamburger and its `Sheet` from the mobile header; keep the header itself. Suppress the bar on the OAuth callback routes per KTD9.
  8. Add bottom padding to the scroll region so content clears the bar and the safe area, consuming U1's utilities. This is necessary but not sufficient — the studio units must also stop establishing their own viewport-height boxes (see U7–U9).
- **Patterns to follow:** the desktop sidebar's `fixed inset-y-0` positioning; the existing active-route check and `role="navigation"` in the nav sheet; the z-index ladder in `DESIGN.md` §7.4.
- **Execution note:** the tab bar takes a ladder slot before U15 records it — pick the slot from `DESIGN.md` §7.4's existing sequence, do not invent a value, and U15 writes it down.
- **Test scenarios:**
  - Covers AE8. Every non-staff destination rendered by the tab bar and its More sheet appears in the gated-route allowlist.
  - `nav-items.ts` contains a Help entry, and `NavSheetContent.tsx` no longer renders a hardcoded help card.
  - The pinned set is exactly AI Videos, AI Images, AI Avatars, AI Voice; the overflow set is Story Studio, Reels, Settings, Help.
  - Mission Control renders in the overflow set for a staff user and is absent for a non-staff user.
  - The More entry reports itself active when the current path is any overflow destination.
  - The More entry opens a sheet containing the overflow destinations, and the sheet closes on route change.
  - The tab bar renders inside a navigation landmark carrying an accessible label, and the active tab carries `aria-current`.
  - The hamburger trigger is not rendered when the tab bar is.
- **Verification:** at 390px the bar is fixed to the bottom, all five entries are reachable, More opens and dismisses, and no page gains a horizontal scrollbar.

### U3. Floating-element reconciliation

- **Goal:** Stop the help widget, toasts, the Create button, and any progress indicator from colliding with the tab bar or each other, or hiding under the home indicator.
- **Requirements:** R6, R19
- **Dependencies:** U2
- **Files:** `src/components/help/FAQChatWidget.tsx`, `src/app/dashboard/layout.tsx`, plus any floating progress indicator the sweep surfaces
- **Approach:**
  1. Inventory every persistently-positioned element in the dashboard shell first — the help bubble and its open panel, the toaster, any in-progress indicator, and the Create button U6 introduces. The plan names the ones research found; the sweep is what catches the rest.
  2. Decide the bottom-right corner explicitly: the help bubble sits at `bottom-6 right-6` today and the Create button wants the same spot. Assign each a position that holds while the other is open.
  3. Offset each above the tab bar and inside the safe area using U1's utilities, below `lg` only. Desktop positioning is unchanged.
  4. Assign each element a slot in the `DESIGN.md` z-index ladder. The toaster is the exception that needs naming: `sonner` hardcodes `z-index: 999999999` in its own stylesheet, so bringing it into the ladder requires the `<Toaster>` `style` prop, not a Tailwind class.
  5. Suppress the help widget on the OAuth callback routes alongside the tab bar (KTD9).
- **Patterns to follow:** `DESIGN.md` §7.4 for the ladder; the existing `lg:` prefixing convention for desktop-only behaviour.
- **Test scenarios:**
  - The toaster is mounted with an explicit z-index override rather than relying on a class.
  - The help widget is not rendered on an OAuth callback route.
  - `Test expectation: the "clears the tab bar / inside the safe area" outcomes are CSS-only and unassertable under jsdom with `css: false` — covered by the Verification Contract's viewport sweep and device check.`
- **Verification:** at 390px with a toast showing and the help panel open, the toast, help panel, and Create button are simultaneously visible and non-overlapping; on a device with a home indicator, nothing sits under it.

### U4. Credit balance on the mobile header

- **Goal:** Let a phone user see their remaining credits before they spend them.
- **Requirements:** R21
- **Dependencies:** U2
- **Files:** `src/components/dashboard/DashboardHeader.tsx`
- **Approach:** Render the existing balance display in the mobile header branch, which today carries only a title, bell, and avatar. Reuse the desktop pill's component and its live-balance context rather than introducing a second read path. At 320px the header already carries four elements; the balance must degrade to a compact form rather than push the title into truncation.
- **Patterns to follow:** the desktop header's balance pill and the credit-balance provider already mounted in the dashboard layout.
- **Test scenarios:**
  - The mobile header renders the credit balance for a signed-in user.
  - The balance reads from the existing provider rather than a separately fetched value.
- **Verification:** balance visible at 320px and 390px without truncating the page title; it updates without a reload when a generation deducts credits.

### U5. Touch-reachable card controls

- **Goal:** Make every hover-gated control reachable on a touch device.
- **Requirements:** R3, R4
- **Dependencies:** U1
- **Files:** `src/components/ai-videos/VideoCard.tsx`, `src/components/ai-images/ImageCard.tsx`, `src/components/ai-images/ImagePromptBar.tsx`, `src/components/ai-avatars/AvatarHistoryList.tsx`, plus any file the sweep surfaces
- **Approach:**
  1. Sweep the repo for the `group-hover:opacity` idiom before changing anything — the pattern is identical across the known files, so this is one fix applied N times, and the sweep defines N.
  2. Make the affordance unconditionally visible at phone widths rather than binding it to a touch-specific pseudo-class; the desktop hover reveal stays as-is above the breakpoint.
  3. Confirm each newly-visible control meets the existing touch-target rule (R4) rather than inheriting a size tuned for a cursor.
- **Patterns to follow:** the shared overlay structure in the two card components; `DESIGN.md` §12.
- **Test scenarios:**
  - Covers AE1. The video card's play control is present in the DOM and carries an accessible name.
  - The image card's action controls are present in the DOM and carry accessible names.
  - `Test expectation: whether a control is visually revealed at one width and hidden at another is a CSS-only outcome, unassertable under jsdom with `css: false` — covered by the viewport sweep and device check.`
- **Verification:** on a real touch device, every card action is tappable without a long-press or hover emulation.

### U6. Creation-sheet primitive and submit contract

- **Goal:** Provide one bottom-sheet wrapper and one submit-result contract for the three studio conversions to consume.
- **Requirements:** R8, R25
- **Dependencies:** U1, U3
- **Files:** `src/components/dashboard/` (new creation-sheet component), reads `src/components/ui/sheet.tsx`
- **Approach:**
  1. Wrap the existing `Sheet` with `side="bottom"`. The variant supplies position only — give the wrapper an explicit max-height built from U1's dynamic-viewport utility and `overflow-y-auto` on its body, per KTD2. Without both, a generator form overflows off the top of the screen where it cannot be reached.
  2. Implement the submit-result contract per KTD12: a result carrying an optional failure message. Accepted closes the sheet; refused keeps it open and renders the message inside the sheet body, above the fold and not auto-dismissing.
  3. Give the sheet's trigger the floating-button position U3 assigned, clear of the tab bar and of the help bubble.
  4. Give the sheet's own close control a hit area meeting `DESIGN.md` §12 — the primitive's default is a 16px icon at `right-4 top-4` with no minimum size.
  5. This is a creation-sheet primitive only. It is not a studio shell — KTD3 rules that out, and this unit must not grow into one.
- **Patterns to follow:** the existing `Sheet` call site in the dashboard header; `DESIGN.md`'s Dialog/Sheet mobile conventions.
- **Test scenarios:**
  - The sheet renders its children when open and nothing when closed.
  - A submit result reporting acceptance closes the sheet.
  - A submit result reporting refusal leaves the sheet open and its message present in the DOM.
  - The sheet closes on its explicit close control.
  - The sheet's close control carries an accessible name.
- **Verification:** `npm run build` succeeds; at 390px the sheet opens from the bottom, a long form scrolls inside it without any content leaving the screen, and it dismisses on close.

### U7. AI Videos results-first

- **Goal:** Convert the AI Videos studio from a fixed-width split-pane into a results-first phone layout, and establish the conversion template U8 and U9 follow.
- **Requirements:** R2, R6, R7, R9, R10, R12, R25
- **Dependencies:** U2, U6
- **Files:** `src/components/ai-videos/AiVideoStudio.tsx`, `src/components/ai-videos/VideoHistoryList.tsx`
- **Approach:**
  1. Below `lg`, render the results area as the page and move the generator form into the creation sheet; above `lg` the split-pane is untouched. Where the split must not merely be hidden but must not mount, use U1's viewport hook (KTD11).
  2. Replace the studio's `h-[calc(100vh-80px)]` root with U1's dynamic-viewport-plus-tab-bar-clearance utility below `lg`. Padding on the ancestor scroll region does not move this box's bottom edge off the tab bar, so R6 fails without this step.
  3. Strip any negative margins, fixed pixel widths, or percentage widths inherited from the desktop split when the panel is re-parented — all three have caused documented layout failures in this exact component family.
  4. Preserve the per-card processing state already rendered by the history list; R10 is a do-not-break requirement, not new work.
  5. Retrofit the submit handler to KTD12's contract. It returns `Promise<boolean>` today and sends the refusal to a toast, so the reason must be lifted into the return value.
  6. Update the history list's empty-state copy, which reads "Describe a scene in the panel on the left" — a panel this conversion removes.
  7. Remove the credit display from the gallery header; U4 carries it in the shared header now.
- **Patterns to follow:** the single-column, collapsing-label shape in the settings components; the studio's existing history list.
- **Test scenarios:**
  - Covers AE2. Submitting an accepted generation from the sheet closes it and the history list shows the new pending item.
  - Covers AE6. Submitting a generation the server refuses leaves the sheet open with the refusal message present in the DOM.
  - The submit handler returns a result carrying the refusal reason rather than a bare boolean.
  - The empty state does not refer to a panel on the left.
  - A processing video still renders its processing state in the results list after the restructure.
  - `Test expectation: which branch renders at which width is CSS-and-hook-driven; assert the hook-driven mounting branch only, and leave the CSS-only outcomes to the viewport sweep.`
- **Verification:** at 320px and 390px the page has no horizontal scroll, results are the first thing visible, the create sheet opens in one tap, and the page bottom clears the tab bar.

### U8. AI Images results-first

- **Goal:** Convert the AI Images studio to the results-first phone layout and retrofit its submit contract.
- **Requirements:** R2, R6, R7, R9, R10, R12, R25
- **Dependencies:** U2, U6, U7
- **Files:** `src/components/ai-images/AiImageStudio.tsx`, `src/components/ai-images/ImageGrid.tsx`, `src/app/dashboard/ai-images/page.tsx`
- **Approach:**
  1. Same conversion as U7, including the `h-[calc(100vh-80px)]` replacement, with one difference: this studio's server page wraps the client component in an extra scroll container the other five do not have, so height and overflow changes must account for that ancestor or move it.
  2. Retrofit the submit handler to KTD12's contract; it returns nothing usable today.
  3. Re-tune the results grid's phone column count in `ImageGrid.tsx` — it is `columns-2 sm:columns-3`, so two columns at 320px with no single-column case.
  4. Update the grid's empty-state copy in `ImageGrid.tsx`, which refers to a form "below" that this conversion removes.
- **Patterns to follow:** U7's conversion once landed; the settings single-column shape.
- **Test scenarios:**
  - Covers AE2 for this studio. An accepted submission closes the sheet and the grid shows the new pending item.
  - Covers AE6 for this studio. A refused submission leaves the sheet open with the reason present in the DOM.
  - The submit handler returns a result carrying the refusal reason.
  - The empty state does not refer to a form position that no longer exists.
  - `Test expectation: the single-column-at-320px outcome is CSS-only and unassertable under jsdom with `css: false` — covered by the viewport sweep.`
- **Verification:** at 320px and 390px no horizontal scroll; a single column of legible thumbnails; create sheet reachable in one tap; page bottom clears the tab bar.

### U9. AI Avatars results-first

- **Goal:** Convert the AI Avatars studio to the results-first phone layout and retrofit its submit contract.
- **Requirements:** R2, R6, R7, R9, R10, R12, R25
- **Dependencies:** U2, U6, U7
- **Files:** `src/components/ai-avatars/AvatarStudio.tsx`, `src/components/ai-avatars/AvatarHistoryList.tsx`
- **Approach:**
  1. Same conversion as U7. This studio's left panel is inline JSX rather than an extracted form component, so the conversion extracts it first, then moves the extracted component into the sheet.
  2. Replace the studio's `h-[calc(100vh-4rem)]` root with U1's utility below `lg`. Its height formula differs from Videos and Images; leave that difference in place **at desktop widths only** — the phone branch is not exempt from R6.
  3. Retrofit the submit handler to KTD12's contract.
  4. Re-tune the grid in `AvatarHistoryList.tsx` — it is `grid-cols-2 gap-4 lg:grid-cols-3`, so two columns at 320px with no single-column case, the same defect U8 fixes.
- **Patterns to follow:** U7's conversion once landed; the extracted-form shape used by the video studio.
- **Test scenarios:**
  - Covers AE2 for this studio. An accepted submission closes the sheet and the history list shows the new pending item.
  - Covers AE6 for this studio. A refused submission leaves the sheet open with the reason present in the DOM.
  - The submit handler returns a result carrying the refusal reason.
  - A processing avatar still renders its status badge in the results list after the restructure.
  - `Test expectation: the single-column-at-320px outcome is CSS-only and unassertable under jsdom with `css: false` — covered by the viewport sweep.`
- **Verification:** at 320px and 390px no horizontal scroll; a single column; results first; create sheet reachable in one tap; page bottom clears the tab bar.

### U10. AI Voice phone pass

- **Goal:** Make AI Voice legible on a phone without changing its layout model or its generation lifecycle.
- **Requirements:** R2, R6, R23
- **Dependencies:** U2, U3
- **Files:** `src/components/ai-voice/VoiceStudio.tsx`, `src/components/ai-voice/VoiceHistoryList.tsx`
- **Approach:** This studio is already a centred single column with the form above the history, so it needs sizing work only — phone-appropriate padding, a history list that reads at 320px, and clearance for the tab bar via U1's utilities. Per KTD4 it gets no creation sheet and its synchronous generate flow is unchanged; the in-place spinner stays the feedback mechanism.
- **Patterns to follow:** the studio's existing single-column structure; U1's clearance utilities.
- **Execution note:** this studio has co-located test suites at `src/components/ai-voice/__tests__/` — extend them rather than starting a new file.
- **Test scenarios:**
  - The history list renders each generation's state without dropping its controls.
  - The generate button's in-progress state is present and carries an accessible name.
  - `Test expectation: padding, clearance, and legibility at 320px are CSS-only outcomes — covered by the viewport sweep.`
- **Verification:** at 320px and 390px no horizontal scroll; the full generate-then-listen path is completable; the page bottom clears the tab bar.

### U11. Media viewers at phone widths

- **Goal:** Make the video, image, and avatar viewers usable on a phone.
- **Requirements:** R2, R11
- **Dependencies:** U1
- **Files:** `src/components/ai-videos/VideoLightbox.tsx`, `src/components/ai-images/ImageLightbox.tsx`, `src/components/ai-avatars/AvatarLightbox.tsx`
- **Approach:**
  1. All three viewers carry no responsive handling today. Give each a phone layout that fits the viewport and keeps its close control on-screen.
  2. The video viewer's refinement mode switches to a row with a fixed 380px side panel and has no column fallback — add one so the panel stacks below the video rather than pushing it off-screen.
  3. Follow the design system's existing mobile dialog convention rather than inventing a new full-screen treatment.
- **Patterns to follow:** `DESIGN.md`'s Dialog mobile convention; the viewport-relative sizing already present in the image and avatar viewers.
- **Execution note:** `VideoLightbox` already has two test files — `src/components/ai-videos/VideoLightbox.test.tsx` and `__tests__/components/ai-videos/VideoLightbox.test.tsx`, with different mock shapes. Both must stay green; do not add a third.
- **Test scenarios:**
  - Each viewer renders a close control carrying an accessible name.
  - The video viewer's refinement panel and video are siblings in a container whose direction is width-driven.
  - Both existing `VideoLightbox` suites still pass.
  - `Test expectation: stacking-versus-side-by-side is a CSS-only outcome — covered by the viewport sweep.`
- **Verification:** on a phone, each viewer opens, plays or displays, and closes without reaching off-screen.

### U12. Story Studio phone list and hand-off

- **Goal:** Give Story Studio a usable phone list and a designed hand-off in place of its editing surfaces.
- **Requirements:** R2, R13, R14, R15
- **Dependencies:** U2, U3
- **Files:** `src/components/story-studio/StoryStudioLanding.tsx`, `src/components/story-studio/StoryStudioWorkspace.tsx`, plus a new hand-off component
- **Approach:**
  1. Size the existing project list for phone widths. The list, its rename and delete actions, and its route-level split from the editor already exist — this is adaptation, not new structure.
  2. Gate the project workspace per KTD5: at phone widths it renders the hand-off screen instead of either the step wizard or the node canvas. Use U1's viewport hook — the wizard and canvas must not mount, which a Tailwind class cannot achieve.
  3. Keep playback of already-rendered shots reachable from the list, since that is the only "watch" this product currently offers for a story.
  4. The hand-off screen names the deferred action and carries the copy-link control per KTD14, with a visible confirmation on tap. Build it as a shared presentational component U13 also uses, taking its copy and its link as props.
- **Patterns to follow:** the landing page's existing list and dropdown actions; the sequence player already used for rendered shots.
- **Test scenarios:**
  - Covers AE3 for Story Studio. With the viewport hook reporting phone, opening a project renders the hand-off screen and neither the wizard nor the canvas mounts.
  - With the hook reporting desktop, opening a project renders the workspace as it does today.
  - The project list's rename and delete actions are present at phone widths.
  - The hand-off screen renders the deferred action's name and a copy-link control that reports success.
- **Verification:** at 390px the list is usable, a rendered story plays, and opening a project produces the hand-off with a working copy-link.

### U13. Reels list split and hand-off

- **Goal:** Separate the Reels list from the reel builder so a phone can reach the list without loading an editor, and hand off the builder.
- **Requirements:** R2, R13, R14, R15, R24
- **Dependencies:** U2, U3
- **Files:** `src/components/reels/ReelStudio.tsx`, `src/app/dashboard/reels/`, plus the shared hand-off component from U12
- **Approach:**
  1. Split the list out of the single studio component. Unlike Story Studio, Reels has no route-level list/editor separation, so this is new structure — extract the list first, then give it a route shape that satisfies R24's "without loading the builder" guarantee rather than a branch inside one component.
  2. At phone widths render the list; entering the builder renders the hand-off screen, gated by U1's viewport hook so the builder does not mount.
  3. Per KTD6, the list plays the individual assets that exist — presenter clip, voiceover, b-roll — and does not present a combined preview. No server-side final render exists on any platform.
  4. Reuse U12's hand-off component, with copy that is honest about what happens next: finishing a reel currently requires the user's own machine and ffmpeg, not merely a bigger screen.
- **Patterns to follow:** Story Studio's landing-page list as the structural target; the existing review panel's per-asset players.
- **Test scenarios:**
  - Covers AE3 for Reels. With the hook reporting phone, entering the builder renders the hand-off screen and the builder does not mount.
  - With the hook reporting desktop, the studio renders list and builder as it does today.
  - The reel list renders without the builder component mounting.
  - The hand-off screen's copy names the local-machine requirement rather than reusing Story Studio's wording.
- **Verification:** at 390px the reel list loads, individual assets play, and the builder is not reachable.

### U14. Web app manifest and install icons

- **Goal:** Make the app installable to a phone home screen. Ships as an independent increment; does not gate the studio conversions.
- **Requirements:** R16, R17, R18
- **Dependencies:** U1
- **Files:** new manifest route under `src/app/`, new icon assets
- **Approach:**
  1. Add a manifest via the framework's file convention, declaring standalone display, `start_url` of `/dashboard/ai-videos` (matching `LOGO_HREF` and the `/dashboard` redirect stub — `/` is the marketing page and would fail R17), `scope` of `/` so the auth routes stay inside the installed window, background and theme colours matching U1's token choice, and the icon set.
  2. Generate square icons at the standard install sizes from a new square source. Per KTD10, the existing 180px icon cannot be upscaled and the logo asset is a wordmark.
  3. Avoid the bare word "manifest" in any shared identifier or script name — the prebuild step already generates an unrelated template manifest module.
  4. Session behaviour needs verifying, not building: the existing cookie-based auth should carry over, but standalone mode is a different browsing context and this has never been exercised in this app.
- **Patterns to follow:** the framework's manifest file convention; the token values in `DESIGN.md` §15.
- **Test scenarios:**
  - The manifest declares standalone display, `start_url` of `/dashboard/ai-videos`, `scope` of `/`, a theme colour, and at least the two standard install icon sizes.
  - The manifest's theme colour matches the value declared in the viewport export.
  - `Test expectation: install and session behaviour cannot be asserted in this suite — jsdom has no install prompt and no standalone context; AE4 and AE9 are verified on a real device.`
- **Verification:** on a real iOS and Android device, the app installs, launches without browser chrome, and lands on an authenticated dashboard page without a sign-in prompt (AE4); and, launched with an expired session, renders sign-in inside the installed window and returns to the dashboard afterwards (AE9).

### U15. Design system update

- **Goal:** Stop `DESIGN.md` documenting a mobile navigation pattern the product no longer ships.
- **Requirements:** R22
- **Dependencies:** U2, U3
- **Files:** `DESIGN.md`
- **Approach:** Update the responsive section's description of product mobile navigation from the hamburger sheet to the bottom tab bar plus More sheet. Add the tab bar's and Create button's slots to the z-index ladder, and record the toaster's `style`-prop override as the documented exception. Record the safe-area and dynamic-viewport utilities U1 introduced so the next feature extends them instead of inventing its own.
- **Patterns to follow:** the file's existing section structure and table conventions.
- **Test scenarios:** `Test expectation: none — documentation only.`
- **Verification:** the responsive and z-index sections describe what the code now does, and a reader following them would build the same thing.

---

## Verification Contract

No workflow runs `next build` or `tsc`, so the build and type gates below are local and mandatory. The unit-test and static-guard gates are additionally enforced in CI by `.github/workflows/unit.yml` and `.github/workflows/static-guards.yml`.

| Gate | Command | Applies to | Done signal |
|---|---|---|---|
| Unit tests | `npm run test:run` | U1–U13 | Suite green; no test named in a unit is skipped; both existing `VideoLightbox` suites still pass |
| Type check | `npx tsc --noEmit` | all units | No errors. No script exists for this; run it directly |
| Production build | `npm run build` | all units | Succeeds. The only gate that catches a Next-specific break, and CI does not run it |
| Static guards | `npm run lint:rpc-guard` | all units | Passes, matching `main` |
| Viewport sweep | manual | U1–U13 | No horizontal scroll and no clipped control at 320 / 768 / 1024 / 1440 / 2560px, per `DESIGN.md` §14 |
| Device check | manual, real iOS and Android | U1, U3, U6, U7, U8, U9, U11, U14 | In each converted studio: start a generation, see it pending in the results view, and open the finished result. With the keyboard up, a refusal message stays readable inside the creation sheet. Safe areas respected with a home indicator. The installed app launches authenticated without browser chrome, and an expired session signs in inside the installed window |

**Testability rule.** A unit test scenario may assert a phone-versus-desktop difference only when the split is driven by U1's viewport hook, which a test can control by overriding `vitest.setup.ts`'s `matchMedia` stub. Splits expressed purely as Tailwind `lg:` prefixes produce identical DOM at both widths and are unassertable: the suite runs `jsdom` with CSS processing disabled and there is no browser runner, so no test can assert a computed style, a breakpoint switch, or a safe-area offset. Those outcomes carry a `Test expectation` line naming the manual gate that covers them instead. Do not write a test that appears to check layout — it will pass regardless of whether the layout works.

---

## Definition of Done

**Global**

- Every requirement R1–R26 is either implemented or explicitly recorded as deferred in Scope Boundaries.
- Every acceptance example AE1–AE9 is satisfied, by an automated test where the testability rule permits and by the manual gate named in its unit where it does not.
- All six Verification Contract gates pass, including both manual ones.
- Desktop rendering above `lg` is unchanged on every page touched. Any desktop diff is either intentional and called out, or a regression to fix.
- The nav surface and the gated-route allowlist agree for non-staff destinations; a default non-staff user reaches every destination the tab bar exposes.
- No z-index value outside the design system's ladder was introduced, with the toaster's library-hardcoded value overridden explicitly and documented in `DESIGN.md`.
- Abandoned approaches are removed. A conversion attempted and reverted leaves no dead layout branches, unused components, or commented-out panels in the diff.

**Per unit**

- The unit's test scenarios exist as tests, or the unit carries an explicit `Test expectation` line saying why not and naming the manual gate that covers the outcome.
- The unit's own verification line has been performed, not assumed.

**Not gated by this plan's completion**

- R16–R18 and U14 ship independently. Their outstanding prerequisite is the square icon source; that asset must not hold the studio conversions.
