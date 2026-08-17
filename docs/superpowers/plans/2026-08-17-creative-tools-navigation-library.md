# Creative Tools Navigation and Library Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Simplify the self-serve dashboard into four first-class destinations—Image, Video, Voice, and Library—while moving Settings and Help into the top-right avatar menu and removing AI Avatar, Story Studio, and Reels from the primary experience.

**Architecture:** Keep the three existing generation routes and APIs intact. Add a thin, read-only creative-media Library that lazy-loads one medium at a time from the existing authenticated Image, Video, and Voice list APIs. Treat AI Avatar, Story Studio, and Reels as a surface deprecation: remove discovery and promotional help, but preserve their routes, data, jobs, credits, webhooks, and maintenance workers for bookmarked access and existing work.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Supabase, Radix/shadcn, Tailwind CSS, Vitest, Testing Library.

## Global Constraints

- Public sidebar order and labels are exactly: `Image`, `Video`, `Voice`, `Library`.
- Do not create a `Create` group, parent route, or media switcher above those destinations.
- Settings and Help are removed from the public sidebar and appear in the dashboard avatar menu.
- Keep `/dashboard/ai-videos` as the default landing route; this project does not change landing behavior.
- Preserve staff-only Mission Control and its `is_staff` gating.
- Scope the avatar-only rule to the self-serve `/dashboard` shell. Do not change the separate staff workspace sidebar under `/w/[workspaceId]` in this project.
- Library v1 is read-only, has `Images`, `Videos`, and `Voice` tabs, and loads only the selected tab. No mixed `All` feed, universal media model, search, bulk actions, or new database table.
- Reuse `/api/ai-images`, `/api/ai-videos`, and `/api/ai-voice`; do not create `/api/library` or duplicate private voice URL signing.
- Leave AI Avatar, Story Studio, and Reels routes, APIs, tables, storage, crons, refunds, and provider code untouched.
- Add no dependency and no database migration.
- Follow `DESIGN.md`: editorial tokens only, flat hairline surfaces, no shadows or gradients in new UI, 6px maximum product radius, accessible labels and focus states.
- Preserve unrelated working-tree changes in `next-env.d.ts` and `artifacts/`.

---

## File Map

**Create**

- `src/lib/dashboard/routes.ts` — UI-free default dashboard route constant.
- `src/app/dashboard/library/page.tsx` — authenticated Library route and metadata.
- `src/components/media-library/MediaLibrary.tsx` — tab state, lazy API loading, refresh/error/empty states, and read-only media rendering.
- `src/components/media-library/__tests__/MediaLibrary.test.tsx` — tab loading, caching, empty, failure, and media rendering coverage.
- `src/lib/constants/__tests__/feature-gating.test.ts` — Library access plus legacy deep-link preservation.

**Modify**

- `src/lib/dashboard/nav-items.ts` — sidebar, account-menu, and staff navigation data.
- `src/components/dashboard/NavSheetContent.tsx` — four sidebar destinations; no Help footer.
- `src/components/dashboard/DashboardHeader.tsx` — avatar menu, Library/Voice titles, accessible trigger.
- `src/components/dashboard/__tests__/NavSheetContent.test.tsx` — exact order and absence assertions.
- `src/components/dashboard/__tests__/DashboardHeader.test.tsx` — avatar destinations and page-title coverage.
- `src/lib/constants/feature-gating.ts` — allow `/dashboard/library`; retain legacy routes.
- `src/app/dashboard/page.tsx`, `src/app/auth/login/page.tsx`, `src/app/auth/sign-up/page.tsx`, `src/app/auth/callback/route.ts`, `src/components/dashboard/DashboardRouteGuard.tsx` — reuse the unchanged default route constant.
- `src/app/dashboard/layout.tsx`, `src/app/dashboard/help/page.tsx` — move the floating Help Assistant to the Help page only.
- `src/components/ai-images/ImageCard.tsx` — make retry/delete actions optional for read-only reuse.
- `src/components/ai-videos/VideoCard.tsx` — make the card keyboard-operable and allow a read-only completed-media click.
- `src/components/ai-voice/VoiceHistoryList.tsx` — optional heading and delete action for Library reuse.
- `src/lib/help/knowledge-facts.ts`, `src/lib/help/faq-entries.ts`, `src/lib/ai/help-prompts.ts`, `src/components/help/FAQChatWidget.tsx` — simplified navigation and self-serve help.
- Existing help and chat tests under `src/lib/help/__tests__/`, `src/lib/ai/__tests__/`, and `src/app/api/help/chat/__tests__/`.

---

### Task 1: Lock the simplified navigation contract

**Files:**

- Create: `src/lib/dashboard/routes.ts`
- Modify: `src/lib/dashboard/nav-items.ts`
- Modify: `src/components/dashboard/NavSheetContent.tsx`
- Modify: `src/lib/constants/feature-gating.ts`
- Modify: `src/components/dashboard/__tests__/NavSheetContent.test.tsx`
- Create: `src/lib/constants/__tests__/feature-gating.test.ts`

**Interfaces:**

- Produces: `DEFAULT_DASHBOARD_ROUTE = '/dashboard/ai-videos'`
- Produces: `navItems`, `accountMenuItems`, and existing `staffOnlyNavItems`
- Preserves: direct access to `/dashboard/ai-avatars`, `/dashboard/story-studio`, and `/dashboard/reels`

- [ ] **Step 1: Rewrite the sidebar test first**

Assert the exact public order and explicitly reject the removed entries:

```tsx
const PRIMARY_NAV = ['Image', 'Video', 'Voice', 'Library']
const REMOVED_FROM_SIDEBAR = ['Settings', 'Help', 'AI Avatars', 'Story Studio', 'Reels', 'Create']

const links = screen.getAllByRole('link').map((link) => link.textContent?.trim()).filter(Boolean)
expect(links.filter((label) => PRIMARY_NAV.includes(label as string))).toEqual(PRIMARY_NAV)
for (const label of REMOVED_FROM_SIDEBAR) {
  expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument()
}
```

Keep the existing staff assertion that Mission Control appears only when `isStaff` is true.

- [ ] **Step 2: Add the access-gating regression test**

```ts
expect(ALLOWED_ROUTES_FOR_GATED_USERS).toContain('/dashboard/library')
expect(ALLOWED_ROUTES_FOR_GATED_USERS).toEqual(expect.arrayContaining([
  '/dashboard/ai-avatars',
  '/dashboard/story-studio',
  '/dashboard/reels',
]))
```

- [ ] **Step 3: Run the focused tests and confirm the old implementation fails**

Run:

```bash
npx vitest run src/components/dashboard/__tests__/NavSheetContent.test.tsx src/lib/constants/__tests__/feature-gating.test.ts
```

Expected: failures because the old sidebar still contains seven public items and Library is not allowed.

- [ ] **Step 4: Implement the minimal navigation data**

Use the existing Lucide icons; do not add a navigation framework:

```ts
export const navItems: readonly NavItem[] = [
  { label: 'Image', href: '/dashboard/ai-images', icon: ImageIcon },
  { label: 'Video', href: '/dashboard/ai-videos', icon: Sparkles },
  { label: 'Voice', href: '/dashboard/ai-voice', icon: AudioLines },
  { label: 'Library', href: '/dashboard/library', icon: Library },
]

export const accountMenuItems = [
  { label: 'Settings', href: '/dashboard/settings', icon: Settings },
  { label: 'Help & docs', href: '/dashboard/help', icon: HelpCircle },
] as const
```

Delete the expanded and collapsed Help footer from `NavSheetContent`; use `DEFAULT_DASHBOARD_ROUTE` for the logo. Add `aria-current="page"` to the active link. Keep Mission Control visually separated after the public items.

- [ ] **Step 5: Add Library to the gated-user allowlist without removing legacy paths**

Only add `/dashboard/library`. Do not remove the deprecated routes from `ALLOWED_ROUTES_FOR_GATED_USERS` during surface deprecation.

- [ ] **Step 6: Run the focused tests**

Expected: both files pass.

- [ ] **Step 7: Commit**

```bash
git add src/lib/dashboard/routes.ts src/lib/dashboard/nav-items.ts src/components/dashboard/NavSheetContent.tsx src/lib/constants/feature-gating.ts src/components/dashboard/__tests__/NavSheetContent.test.tsx src/lib/constants/__tests__/feature-gating.test.ts
git commit -m "feat: simplify dashboard navigation"
```

---

### Task 2: Put Settings and Help in the avatar menu

**Files:**

- Modify: `src/components/dashboard/DashboardHeader.tsx`
- Modify: `src/components/dashboard/__tests__/DashboardHeader.test.tsx`
- Modify: `src/app/dashboard/layout.tsx`
- Modify: `src/app/dashboard/help/page.tsx`

**Interfaces:**

- Consumes: `accountMenuItems`
- Produces: an avatar menu containing Settings, Help & docs, and Log out
- Preserves: the Credits shortcut to `/dashboard/settings?tab=billing`

- [ ] **Step 1: Add failing header tests**

Open the menu with Testing Library and assert destinations, rather than only text:

```tsx
await userEvent.click(screen.getAllByRole('button', { name: 'Open account menu' })[0])
await userEvent.click(screen.getByRole('menuitem', { name: 'Settings' }))
expect(push).toHaveBeenCalledWith('/dashboard/settings')

await userEvent.click(screen.getAllByRole('button', { name: 'Open account menu' })[0])
await userEvent.click(screen.getByRole('menuitem', { name: 'Help & docs' }))
expect(push).toHaveBeenCalledWith('/dashboard/help')
expect(screen.queryByRole('menuitem', { name: 'Profile' })).not.toBeInTheDocument()
```

Also add page-title assertions for `/dashboard/ai-voice` and `/dashboard/library` by moving `getPageTitle` to an exported pure function if the existing pathname mock cannot vary safely.

- [ ] **Step 2: Run the header test and confirm failure**

```bash
npx vitest run src/components/dashboard/__tests__/DashboardHeader.test.tsx
```

- [ ] **Step 3: Simplify the menu**

Remove the duplicate Profile item. Render account destinations from `accountMenuItems`, then retain the separated Log out item. Add `aria-label="Open account menu"` to the avatar trigger and use the existing Settings and HelpCircle icons.

- [ ] **Step 4: Move Help Assistant out of the global shell**

Remove `FAQChatWidget` from `src/app/dashboard/layout.tsx` and render the same component from `src/app/dashboard/help/page.tsx`. Do not redesign it or add chat persistence; conversation reset on leaving Help is intentional in this simplified release.

- [ ] **Step 5: Run the header test**

Expected: pass.

- [ ] **Step 6: Commit**

```bash
git add src/components/dashboard/DashboardHeader.tsx src/components/dashboard/__tests__/DashboardHeader.test.tsx src/app/dashboard/layout.tsx src/app/dashboard/help/page.tsx
git commit -m "feat: move account utilities to avatar menu"
```

---

### Task 3: Build the read-only creative Library

**Files:**

- Create: `src/app/dashboard/library/page.tsx`
- Create: `src/components/media-library/MediaLibrary.tsx`
- Create: `src/components/media-library/__tests__/MediaLibrary.test.tsx`
- Modify: `src/components/ai-images/ImageCard.tsx`
- Modify: `src/components/ai-videos/VideoCard.tsx`
- Modify: `src/components/ai-voice/VoiceHistoryList.tsx`

**Interfaces:**

- Consumes: `GET /api/ai-images` → `{ images }`
- Consumes: `GET /api/ai-videos?offset=0` → `{ videos, hasMore }`
- Consumes: `GET /api/ai-voice` → `{ generations }`, including freshly signed `audioUrl`
- Produces: `MediaLibrary` with `images | videos | voice` selected-tab state

- [ ] **Step 1: Write component tests for the Library state machine**

Cover these cases with mocked `fetch` responses:

1. Initial `Images` tab fetches only `/api/ai-images`.
2. Selecting `Videos` fetches `/api/ai-videos?offset=0` once.
3. Returning to `Images` uses the cached result.
4. `Refresh` refetches only the active tab.
5. A failed request shows an error with Retry, never the empty state.
6. An empty response shows the correct creation link.
7. Voice renders the signed `audioUrl` returned by the existing API.
8. No tab or card mentions Avatar, Story Studio, Reels, or Create.

- [ ] **Step 2: Run the Library test and confirm it fails because the component does not exist**

```bash
npx vitest run src/components/media-library/__tests__/MediaLibrary.test.tsx
```

- [ ] **Step 3: Add the authenticated route**

`src/app/dashboard/library/page.tsx` should use the same auth guard as the three studio pages, set `Library | A47 Media Workbench` metadata, and render `<MediaLibrary />`. Do not query Supabase in this page; the existing APIs already enforce ownership and media-specific response shaping.

- [ ] **Step 4: Implement tab-scoped lazy loading**

Keep separate state per medium; do not normalize the three response types:

```ts
type LibraryTab = 'images' | 'videos' | 'voice'
type LoadState<T> = { status: 'idle' | 'loading' | 'ready' | 'error'; data: T; error?: string }

const endpoints = {
  images: '/api/ai-images',
  videos: '/api/ai-videos?offset=0',
  voice: '/api/ai-voice',
} as const
```

Fetch on first selection, cache successful results, and use an `AbortController` during unmount or tab replacement. A manual Refresh is the v1 freshness contract. Do not duplicate the Video studio's provider reconciliation/polling; active cards link to Video for live tracking.

- [ ] **Step 5: Reuse leaf renderers with narrow optional props**

- `ImageCard`: make `onDelete` and `onRetry` optional and hide their buttons when absent; retain Download.
- `VideoCard`: retain its status truth and preview, make the clickable shell keyboard-operable, and open a completed `video_url` without exposing delete/retry/refine actions.
- `VoiceHistoryList`: add `showHeading?: boolean` and `onDelete?: (id: string) => void`; hide Delete when absent while preserving signed-URL expiry and truthful refund text.

Build the `VoiceWithSample[]` label list from `AI_VOICE_MODELS[ILMU_TTS_MODEL].voices` with `sampleUrl: null`; the Library must not fetch public voice samples merely to label historical rows.

Do not reuse `ImageGrid` or `VideoHistoryList`; both are coupled to studio callbacks and generation state. Render small modality-specific layouts inside `MediaLibrary`.

- [ ] **Step 6: Implement visible states**

Each tab needs:

- A heading and one primary link: `Create image`, `Create video`, or `Create voice`.
- Loading skeleton with a text label available to assistive technology.
- Error message plus Retry.
- Empty state distinct from error.
- Status text for processing, failed, and cancelled items.
- Responsive one-column mobile layout and existing multi-column desktop patterns.
- Images `loading="lazy"`; videos `preload="metadata"`; audio `preload="none"`; no autoplay.

Keep v1 to the existing per-endpoint first page (50 records). Do not invent cross-media pagination. Show `Open Video` for active video jobs so the existing studio polling/reconciliation remains the only live-job owner.

- [ ] **Step 7: Run component and existing leaf-renderer tests**

```bash
npx vitest run \
  src/components/media-library/__tests__/MediaLibrary.test.tsx \
  src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx \
  src/components/ai-videos/VideoLightbox.test.tsx
```

Expected: pass.

- [ ] **Step 8: Commit**

```bash
git add src/app/dashboard/library/page.tsx src/components/media-library src/components/ai-images/ImageCard.tsx src/components/ai-videos/VideoCard.tsx src/components/ai-voice/VoiceHistoryList.tsx
git commit -m "feat: add creative media library"
```

---

### Task 4: Keep all entry points on the same default route

**Files:**

- Modify: `src/app/dashboard/page.tsx`
- Modify: `src/app/auth/login/page.tsx`
- Modify: `src/app/auth/sign-up/page.tsx`
- Modify: `src/app/auth/callback/route.ts`
- Modify: `src/components/dashboard/DashboardRouteGuard.tsx`
- Modify: relevant auth and route-guard tests if present

**Interfaces:**

- Consumes: `DEFAULT_DASHBOARD_ROUTE`
- Preserves: `/dashboard/ai-videos` behavior

- [ ] **Step 1: Add or update assertions for dashboard and auth redirects**

Pin the result to the exported constant, not a separately repeated string. Add a route-guard test proving an unknown locked route falls back to `DEFAULT_DASHBOARD_ROUTE` and `/dashboard/library` does not redirect.

- [ ] **Step 2: Replace only generic fallback hardcodes**

Use `DEFAULT_DASHBOARD_ROUTE` for dashboard home, successful login/signup, the safe OAuth callback fallback, the sidebar logo, and the client route guard. Do not mechanically replace video-specific links such as “Back to AI Videos,” video help links, or retired routes that intentionally funnel users to Video.

- [ ] **Step 3: Run focused auth/navigation tests**

```bash
npx vitest run src/components/dashboard src/app/auth src/lib/constants
```

- [ ] **Step 4: Commit**

```bash
git add src/app/dashboard/page.tsx src/app/auth/login/page.tsx src/app/auth/sign-up/page.tsx src/app/auth/callback/route.ts src/components/dashboard/DashboardRouteGuard.tsx src/lib/dashboard/routes.ts
git commit -m "refactor: centralize dashboard landing route"
```

---

### Task 5: Rewrite self-serve Help around one-off creation

**Files:**

- Modify: `src/lib/help/knowledge-facts.ts`
- Modify: `src/lib/help/faq-entries.ts`
- Modify: `src/lib/ai/help-prompts.ts`
- Modify: `src/components/help/FAQChatWidget.tsx`
- Modify: `src/lib/help/__tests__/knowledge-facts.test.ts`
- Modify: `src/lib/help/__tests__/faq-entries.test.ts`
- Modify: `src/lib/ai/__tests__/help-prompts.test.ts`
- Modify: `src/app/api/help/chat/__tests__/route.test.ts`

**Interfaces:**

- Consumes: `navItems`, `accountMenuItems`, and `staffOnlyNavItems`
- Produces: validated pathname labels for sidebar and avatar-menu routes
- Preserves: staff-only Mission Control knowledge and escalation rules

- [ ] **Step 1: Update help tests before copy**

Assert:

- Self-serve navigation names Image, Video, Voice, Library, Settings, and Help in their correct locations.
- `/dashboard/settings` and `/dashboard/help` remain valid pathname hints after leaving the sidebar.
- `/dashboard/ai-avatars`, `/dashboard/story-studio`, and `/dashboard/reels` are no longer advertised or valid self-serve help hints.
- Self-serve narrative contains no Avatar, Story Studio, Reels, House Lens, content workflow output pricing, or “end-to-end pipeline” positioning.
- Staff narrative still contains Mission Control, client workspaces, House Lens, publishing, and source verification.

- [ ] **Step 2: Run the help suites and confirm failure**

```bash
npx vitest run \
  src/lib/help/__tests__/knowledge-facts.test.ts \
  src/lib/help/__tests__/faq-entries.test.ts \
  src/lib/ai/__tests__/help-prompts.test.ts \
  src/app/api/help/chat/__tests__/route.test.ts
```

- [ ] **Step 3: Separate primary and account navigation knowledge**

Update `renderNav`, `knownRoutes`, and `navLabelForPath` so Settings and Help remain known through `accountMenuItems` even though they are absent from the sidebar. Do not infer account routes from hardcoded strings in multiple functions.

- [ ] **Step 4: Remove deprecated self-serve material**

Delete Avatar cost facts and Avatar/Story/Reels FAQs and getting-started steps from the self-serve surface. Replace them with:

- “How do I generate voice?”
- “Where can I find past generations?”
- Getting started: Image, Video, Voice, Library, Manage credits.

Update credit copy from “videos, images, avatars, stories, reels…” to the three visible media types. Keep staff newsroom orientation inside the `tier === 'staff'` branch rather than presenting it to every self-serve creator.

Change `renderFactBlocks()` to `renderFactBlocks(tier: HelpTier)`: self-serve facts include Image, Video, Voice, credits, and packages only; staff may additionally receive newsroom workflow facts. Remove `renderAvatarCosts()` from the self-serve assembly rather than leaving unadvertised Avatar pricing in the prompt.

- [ ] **Step 5: Update chat suggestions**

Use only visible tasks, for example:

```ts
[
  'How do I generate an image?',
  'How do I create a voiceover?',
  'Where are my generations saved?',
]
```

- [ ] **Step 6: Run the help suites**

Expected: pass with retired products absent from self-serve prompt output.

- [ ] **Step 7: Commit**

```bash
git add src/lib/help src/lib/ai/help-prompts.ts src/lib/ai/__tests__/help-prompts.test.ts src/components/help/FAQChatWidget.tsx src/app/api/help/chat/__tests__/route.test.ts
git commit -m "docs: focus help on one-off media creation"
```

---

### Task 6: Verify the complete simplified experience

**Files:**

- Modify only if verification reveals a defect.

- [ ] **Step 1: Run the complete focused regression set**

```bash
npx vitest run \
  src/components/dashboard \
  src/components/media-library \
  src/components/ai-images \
  src/components/ai-videos \
  src/components/ai-voice \
  src/lib/help \
  src/lib/ai/__tests__/help-prompts.test.ts \
  src/app/api/help/chat \
  src/lib/constants
```

- [ ] **Step 2: Run the production build**

```bash
npm run build
```

Expected: clean Next.js build. The prebuild manifest fetch must complete.

- [ ] **Step 3: Verify desktop behavior manually**

At a desktop viewport:

1. Sidebar order is Image, Video, Voice, Library.
2. No Create, Settings, Help, Avatar, Story Studio, or Reels entry appears.
3. Staff still see Mission Control.
4. Avatar menu reaches Settings and Help & docs.
5. Library loads one tab at a time, Refresh works, and completed media can be opened or played.
6. A processing Video card points to Video for live status.
7. Direct bookmarked legacy URLs still render.

- [ ] **Step 4: Verify mobile behavior manually at 375px**

Check the navigation sheet order, avatar menu, single-column Library states, 44px tap targets, keyboard focus, and no horizontal overflow. The pre-existing fixed-panel mobile behavior inside Image and Video studios is outside this slice unless this change worsens it.

- [ ] **Step 5: Review the final diff for forbidden scope**

Confirm there are no changes under:

- `src/app/api/ai-avatars/`
- `src/app/api/story-studio/`
- `src/app/api/reels/`
- `src/lib/story-studio/`
- `src/lib/reel/`
- Supabase migrations
- Credit/refund helpers

- [ ] **Step 6: Commit verification-only fixes, if any**

```bash
git add <only-files-fixed-during-verification>
git commit -m "fix: polish simplified creator navigation"
```

---

## Deferred Follow-ups

- Decide when to block new AI Avatar, Story Studio, and Reels creation, redirect their landings, and archive their historical views.
- Remove legacy APIs, crons, tables, storage, provider configuration, and environment variables only after active-job and data-retention audits.
- Add per-medium cursor pagination when users need history beyond the current 50-item endpoint limit.
- Consider moving long-term history out of each studio after the new Library proves useful; do not do both redesigns in this release.
- Consider session persistence for Help Assistant conversations only if users demonstrate that resets on leaving Help are harmful.

## Acceptance Criteria

- Public dashboard sidebar contains exactly Image, Video, Voice, and Library, with no Create grouping.
- Settings and Help are discoverable from the top-right avatar menu on desktop and mobile.
- Library shows Image, Video, and Voice history through separate tabs using existing authenticated APIs.
- Library does not duplicate provider polling, credit logic, storage deletion, or private voice signing.
- AI Avatar, Story Studio, and Reels are absent from primary navigation and self-serve help but remain safe through direct bookmarked access.
- Ordinary gated users can open Library without being redirected.
- Focused tests and `npm run build` pass.
