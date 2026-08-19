# Dashboard Residual Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove retired dashboard UI and Help Assistant, then resolve the remaining navigation, Library, responsive, and copy review findings without deleting generated data or processing services.

**Architecture:** `nav-items.ts` remains the single source for desktop and mobile destinations. Retired dashboard URLs become redirect stubs so old bookmarks land at Home while their page-only components disappear. `MediaLibrary` gets independent request state per tab and appends video pages using the existing `offset` and `hasMore` response contract.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-08-19-dashboard-residual-cleanup-design.md`

## Global Constraints

- Phone navigation is exactly Home, Library, and More; More contains Image, Video, Voice, and staff-only Mission Control. Settings and Help & docs remain in the account menu.
- AI Avatars, Story Studio, and Reels have no dashboard navigation, route-guard allowance, page title, help fact, dashboard page UI, or page-only component UI.
- Retired dashboard URLs redirect to `/dashboard`; API routes, cron/worker paths, shared backend libraries, migrations, storage, and generated data are preserved.
- Help Assistant means the help chat API, prompt module, barrel export, and tests; static FAQ help remains.
- Completed Library videos have a 44px accessible download link. Library does not gain delete controls.
- Run each changed test file after its task. Finish with the focused test suite, `npm run lint`, and `npm run build`.

---

## File Structure

| Path | Responsibility |
|---|---|
| `src/lib/dashboard/nav-items.ts` | Supported destination registry and mobile split. |
| `src/lib/constants/feature-gating.ts` | Client route-guard allowlist for supported dashboard destinations. |
| `src/components/dashboard/MobileTabBar.tsx` | Presentation of the nav registry as tabs plus More. |
| `src/app/dashboard/{ai-avatars,reels,story-studio}/**/page.tsx` | Redirect legacy dashboard URLs to Home. |
| `src/components/{ai-avatars,reels,story-studio}/` | Removed page-only dashboard UI. |
| `src/app/api/help/chat/`, `src/lib/ai/help-prompts.ts` | Removed Help Assistant backend and prompt assembly. |
| `src/components/media-library/MediaLibrary.tsx` | Independent tab requests, video pagination, video download. |
| `src/components/dashboard/DashboardCreatorHome.tsx` | One-tap direct tool launchers. |
| `src/components/ai-voice/VoiceHistoryList.tsx` | Narrow-phone audio containment. |
| `src/lib/help/faq-entries.ts`, `src/app/manifest.ts` | Supported-product documentation and web-app copy. |

### Task 1: Define the supported navigation surface

**Files:**
- Modify: `src/lib/dashboard/nav-items.ts`
- Modify: `src/lib/constants/feature-gating.ts`
- Modify: `src/components/dashboard/__tests__/MobileTabBar.test.tsx`
- Modify: `src/components/dashboard/__tests__/NavSheetContent.test.tsx`
- Modify: `src/lib/constants/__tests__/feature-gating.test.ts`

**Interfaces:**
- Consumes: `partitionNavItems(isStaff: boolean)`.
- Produces: `pinned` = Home and Library; `overflow` = Image, Video, Voice plus staff Mission Control. `accountMenuItems` remain header-account actions.

- [ ] **Step 1: Write the failing navigation tests**

  Change expectations so `partitionNavItems(false).pinned.map((item) => item.label)` is `['Home', 'Library']`, and assert the non-staff overflow contains `['Image', 'Video', 'Voice']`. Assert `MobileTabBar` renders Home, Library, and More; opening More exposes Image, Video, and Voice. Assert the retired paths are absent from `ALLOWED_ROUTES_FOR_GATED_USERS`.

  ```ts
  expect(pinned.map((item) => item.label)).toEqual(['Home', 'Library'])
  expect(overflow.map((item) => item.label)).toEqual(['Image', 'Video', 'Voice'])
  expect(ALLOWED_ROUTES_FOR_GATED_USERS).not.toEqual(expect.arrayContaining([
    '/dashboard/ai-avatars', '/dashboard/story-studio', '/dashboard/reels',
  ]))
  ```

- [ ] **Step 2: Run the tests to verify the expected failure**

  Run: `npx vitest run src/components/dashboard/__tests__/MobileTabBar.test.tsx src/components/dashboard/__tests__/NavSheetContent.test.tsx src/lib/constants/__tests__/feature-gating.test.ts`

  Expected: FAIL because Home and Library are not the pinned pair, account-menu entries are not represented in the More list, and legacy routes remain allowlisted.

- [ ] **Step 3: Implement the smallest shared navigation change**

  Keep `navItems` ordered for the desktop sidebar as Home, Image, Video, Voice, Library. Change `PINNED_NAV_HREFS` to `/dashboard` and `/dashboard/library`. Keep `partitionNavItems` sourced from public nav entries plus staff-only entries, so More owns the non-pinned creation destinations without duplicating arrays in `MobileTabBar`. Remove the three retired paths from `ALLOWED_ROUTES_FOR_GATED_USERS`.

  ```ts
  const all = isStaff ? [...navItems, ...staffOnlyNavItems] : [...navItems]
  ```

- [ ] **Step 4: Run the navigation tests to verify they pass**

  Run: `npx vitest run src/components/dashboard/__tests__/MobileTabBar.test.tsx src/components/dashboard/__tests__/NavSheetContent.test.tsx src/lib/constants/__tests__/feature-gating.test.ts`

  Expected: PASS. The sidebar remains its existing public-tool list, while phone navigation is Home/Library/More and every exposed dashboard URL remains allowlisted.

- [ ] **Step 5: Commit the navigation unit**

  ```bash
  git add src/lib/dashboard/nav-items.ts src/lib/constants/feature-gating.ts src/components/dashboard/__tests__/MobileTabBar.test.tsx src/components/dashboard/__tests__/NavSheetContent.test.tsx src/lib/constants/__tests__/feature-gating.test.ts
  git commit -m "fix: simplify mobile dashboard navigation"
  ```

### Task 2: Retire dashboard entry UI without deleting data paths

**Files:**
- Modify: `src/app/dashboard/ai-avatars/page.tsx`
- Modify: `src/app/dashboard/reels/page.tsx`
- Modify: `src/app/dashboard/reels/new/page.tsx`
- Modify: `src/app/dashboard/story-studio/page.tsx`
- Modify: `src/app/dashboard/story-studio/[projectId]/page.tsx`
- Delete: `src/components/ai-avatars/`
- Delete: `src/components/reels/`
- Delete: `src/components/story-studio/`
- Modify: `src/components/dashboard/DashboardHeader.tsx`
- Modify: `src/components/dashboard/__tests__/DashboardHeader.test.tsx`
- Modify: `src/lib/help/__tests__/knowledge-facts.test.ts`

**Interfaces:**
- Consumes: Next.js `redirect()` and `DEFAULT_DASHBOARD_ROUTE`.
- Produces: Each retired dashboard URL redirects to `/dashboard`; no supported-page title or Help pathname label identifies a retired route.

- [ ] **Step 1: Write the failing surface tests**

  Add assertions that `getPageTitle('/dashboard/ai-avatars')`, `getPageTitle('/dashboard/story-studio')`, and `getPageTitle('/dashboard/reels')` return `Dashboard`, and retain the Help-facts assertions that `navLabelForPath` returns `null` for each route.

  ```ts
  expect(getPageTitle('/dashboard/ai-avatars')).toBe('Dashboard')
  expect(getPageTitle('/dashboard/story-studio')).toBe('Dashboard')
  expect(getPageTitle('/dashboard/reels')).toBe('Dashboard')
  ```

- [ ] **Step 2: Run the tests to verify the expected failure**

  Run: `npx vitest run src/components/dashboard/__tests__/DashboardHeader.test.tsx src/lib/help/__tests__/knowledge-facts.test.ts`

  Expected: FAIL because the header title map still exposes all three retired tools.

- [ ] **Step 3: Replace pages with redirects and remove page-only UI**

  Replace each retired dashboard page body with a Server Component that calls `redirect('/dashboard')`. Delete the three page-only component directories only after confirming they have no imports outside the retired pages. Remove the three title-map entries from `DashboardHeader`.

  ```tsx
  import { redirect } from 'next/navigation'

  export default function RetiredDashboardPage() {
    redirect('/dashboard')
  }
  ```

  Do not modify `/api/ai-avatars`, `/api/reels`, `/api/story-studio`, cron routes, `src/lib/story-studio`, `src/lib/ai/reel`, agent video code, storage, or data migrations.

- [ ] **Step 4: Run tests and verify the retirement boundary**

  Run: `npx vitest run src/components/dashboard/__tests__/DashboardHeader.test.tsx src/lib/help/__tests__/knowledge-facts.test.ts && ! rg -n "@/components/(ai-avatars|reels|story-studio)" src --glob '*.ts' --glob '*.tsx'`

  Expected: PASS, and no remaining import points at a removed UI folder. The grep may still find preserved API and backend route names; those are intentionally retained.

- [ ] **Step 5: Commit the route/UI retirement unit**

  ```bash
  git add -A src/app/dashboard/ai-avatars src/app/dashboard/reels src/app/dashboard/story-studio src/components/ai-avatars src/components/reels src/components/story-studio src/components/dashboard/DashboardHeader.tsx src/components/dashboard/__tests__/DashboardHeader.test.tsx src/lib/help/__tests__/knowledge-facts.test.ts
  git commit -m "refactor: retire dashboard media tools"
  ```

### Task 3: Remove the Help Assistant feature

**Files:**
- Delete: `src/app/api/help/chat/route.ts`
- Delete: `src/app/api/help/chat/__tests__/route.test.ts`
- Delete: `src/lib/ai/help-prompts.ts`
- Delete: `src/lib/ai/__tests__/help-prompts.test.ts`
- Modify: `src/lib/ai/index.ts`
- Modify: `src/lib/dashboard/nav-items.ts`
- Modify: `src/lib/help/knowledge-facts.ts`
- Create: `src/lib/help/__tests__/help-assistant-retirement.test.ts`

**Interfaces:**
- Consumes: the static Help page's `FAQ_ENTRIES` and navigation helpers.
- Produces: no exported `buildHelpSystemPrompt`, no help-chat API endpoint, and no Help Assistant-specific comments or dependencies.

- [ ] **Step 1: Write the failing removal check**

  Create `help-assistant-retirement.test.ts`, using Node `existsSync` and `readFileSync`, to assert the help-chat route and prompt module do not exist and that the AI barrel does not export `buildHelpSystemPrompt` or `HelpPromptContext`. Keep the existing `knowledge-facts.test.ts` assertions that `knownRoutes('self-serve')` lists only supported navigation paths.

  ```ts
  expect(existsSync(resolve(process.cwd(), 'src/app/api/help/chat/route.ts'))).toBe(false)
  expect(existsSync(resolve(process.cwd(), 'src/lib/ai/help-prompts.ts'))).toBe(false)
  expect(readFileSync(resolve(process.cwd(), 'src/lib/ai/index.ts'), 'utf8')).not.toMatch(/buildHelpSystemPrompt|HelpPromptContext/)
  ```

- [ ] **Step 2: Run the test to verify the current Help Assistant coupling fails the boundary check**

  Run: `npx vitest run src/lib/help/__tests__/knowledge-facts.test.ts`

  Expected: FAIL because the help-chat route, prompt module, and barrel export still exist.

- [ ] **Step 3: Delete Help Assistant code and remove its remaining coupling**

  Delete the endpoint, its route test, the prompt module, and its prompt test. Remove `buildHelpSystemPrompt` and `HelpPromptContext` from `src/lib/ai/index.ts`. Rewrite only the stale Help Assistant comments in `nav-items.ts` and `knowledge-facts.ts`; retain their live static-FAQ functions.

- [ ] **Step 4: Run the Help tests and import scan**

  Run: `npx vitest run src/lib/help/__tests__/help-assistant-retirement.test.ts src/lib/help/__tests__/knowledge-facts.test.ts src/lib/help/__tests__/faq-entries.test.ts && ! rg -n "help-prompts|api/help/chat|Help Assistant" src --glob '*.ts' --glob '*.tsx'`

  Expected: PASS and no remaining Help Assistant runtime, test, barrel-export, or stale-copy reference.

- [ ] **Step 5: Commit the Help Assistant removal unit**

  ```bash
  git add -A src/app/api/help/chat src/lib/ai/help-prompts.ts src/lib/ai/__tests__/help-prompts.test.ts src/lib/ai/index.ts src/lib/dashboard/nav-items.ts src/lib/help
  git commit -m "refactor: remove help assistant"
  ```

### Task 4: Make Library video history complete and independent

**Files:**
- Modify: `src/components/media-library/MediaLibrary.tsx`
- Modify: `src/components/media-library/__tests__/MediaLibrary.test.tsx`

**Interfaces:**
- Consumes: `GET /api/ai-videos?offset=<number>` returning `{ videos: AiVideoGeneration[]; hasMore: boolean }` with 50-item pages.
- Produces: independent tab request controllers, `loadMoreVideos()`, appended video results, and a completed-video download link.

- [ ] **Step 1: Write failing Library tests**

  Add tests that: changing from an in-flight Images request to Videos does not restore Images state into Videos; clicking `Load more videos` requests `/api/ai-videos?offset=50` and appends the second page; a later-page failure keeps the first page visible; and a completed video exposes a link named `Download video` with the video URL and `download` attribute.

  ```ts
  await user.click(screen.getByRole('button', { name: 'Load more videos' }))
  expect(fetchMock().mock.calls.at(-1)?.[0]).toBe('/api/ai-videos?offset=50')
  expect(screen.getByRole('link', { name: 'Download video' })).toHaveAttribute('href', VIDEO.video_url)
  ```

- [ ] **Step 2: Run the Library tests to verify the expected failure**

  Run: `npx vitest run src/components/media-library/__tests__/MediaLibrary.test.tsx`

  Expected: FAIL because the component has one shared `activeRequest`, always fetches offset zero, and has no completed-video download link.

- [ ] **Step 3: Implement tab-local fetch state and video pagination**

  Replace the shared `activeRequest`/restore mechanism with request ownership held per tab. A refresh aborts only the request for that same tab; an unmount aborts all active controllers. Store video `hasMore`, `nextOffset`, and a separate loading-more state. `loadMoreVideos` fetches the next offset, appends de-duplicated IDs, preserves old rows on error, and advances the offset only after a successful page. Add an `<a>` download link beside a completed `VideoCard` using the existing signed/public `video_url`.

  ```ts
  const loadMoreVideos = async () => {
    const response = await fetch(`/api/ai-videos?offset=${videos.nextOffset}`, { signal })
    const { videos: nextPage, hasMore } = await responseBody(response)
    setVideos((current) => ({ ...current, data: appendUnique(current.data, nextPage), hasMore }))
  }
  ```

- [ ] **Step 4: Run the Library tests to verify they pass**

  Run: `npx vitest run src/components/media-library/__tests__/MediaLibrary.test.tsx`

  Expected: PASS. Existing image and voice loading remains cached; videos load later pages, retain prior rows after error, and provide an accessible download action.

- [ ] **Step 5: Commit the Library unit**

  ```bash
  git add src/components/media-library/MediaLibrary.tsx src/components/media-library/__tests__/MediaLibrary.test.tsx
  git commit -m "fix: complete library video history"
  ```

### Task 5: Complete responsive and copy cleanup

**Files:**
- Modify: `src/components/ai-voice/VoiceHistoryList.tsx`
- Modify: `src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx`
- Modify: `src/components/dashboard/DashboardCreatorHome.tsx`
- Modify: `src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx`
- Modify: `src/components/media-library/MediaLibrary.tsx`
- Modify: `src/lib/help/faq-entries.ts`
- Modify: `src/lib/help/__tests__/faq-entries.test.ts`
- Modify: `src/app/manifest.ts`
- Create: `src/app/__tests__/manifest.test.ts`

**Interfaces:**
- Consumes: direct Next.js `Link` navigation and current FAQ data.
- Produces: one-tap Home launch cards, a distinct Library archive heading, navigation-neutral FAQ wording, and a manifest restricted to supported media types.

- [ ] **Step 1: Write failing focused tests**

  Replace Home tests that expect expandable buttons with direct links for Image, Video, Voice, and Library. Add a Voice test that asserts the flex child holding `<audio>` includes `min-w-0`. Add FAQ assertions that the Library answer says `navigation`, not `sidebar` or `delete`. Add a manifest assertion that the description does not contain `avatar`.

  ```ts
  expect(screen.getByRole('link', { name: 'Image' })).toHaveAttribute('href', '/dashboard/ai-images')
  expect(screen.getByLabelText('Download MP3').parentElement).toHaveClass('min-w-0')
  expect(libraryEntry?.answer).toMatch(/navigation/i)
  expect(libraryEntry?.answer).not.toMatch(/sidebar|delete/i)
  ```

- [ ] **Step 2: Run the tests to verify the expected failure**

  Run: `npx vitest run src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx src/lib/help/__tests__/faq-entries.test.ts src/app/__tests__/manifest.test.ts`

  Expected: FAIL because Home cards require expansion, the audio row lacks `min-w-0`, and Library documentation still names the sidebar/delete behavior.

- [ ] **Step 3: Implement the minimal UI and copy changes**

  Render each Home creator card as a single `Link` containing the label and description; remove expansion state and the duplicate Quick access section. Add `min-w-0` to the Voice player flex child. Rename the Library `h1` to `Creative archive` so it does not duplicate the sticky `Library` title. Update all Help navigation copy to say `navigation`, and make the Library entry say users can open or download items. Change the manifest description to mention only videos, images, and voiceovers.

- [ ] **Step 4: Run the focused tests to verify they pass**

  Run: `npx vitest run src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx src/lib/help/__tests__/faq-entries.test.ts src/app/__tests__/manifest.test.ts`

  Expected: PASS. Home cards navigate in one activation, 320px audio layout has containment support, and all user-facing copy matches the supported tools.

- [ ] **Step 5: Commit the UI/copy cleanup unit**

  ```bash
  git add src/components/ai-voice/VoiceHistoryList.tsx src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx src/components/dashboard/DashboardCreatorHome.tsx src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx src/components/media-library/MediaLibrary.tsx src/lib/help/faq-entries.ts src/lib/help/__tests__/faq-entries.test.ts src/app/manifest.ts src/app/__tests__/manifest.test.ts
  git commit -m "fix: polish dashboard archive and launch controls"
  ```

### Task 6: Verify the combined cleanup

**Files:**
- Verify: all files changed by Tasks 1–5

**Interfaces:**
- Consumes: the complete dashboard cleanup diff.
- Produces: test, lint, and production-build evidence; no backend/data-path deletion.

- [ ] **Step 1: Run the complete focused regression suite**

  Run:

  ```bash
  npx vitest run src/components/dashboard/__tests__/MobileTabBar.test.tsx src/components/dashboard/__tests__/NavSheetContent.test.tsx src/components/dashboard/__tests__/DashboardHeader.test.tsx src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx src/components/media-library/__tests__/MediaLibrary.test.tsx src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx src/lib/constants/__tests__/feature-gating.test.ts src/lib/help/__tests__/help-assistant-retirement.test.ts src/lib/help/__tests__/faq-entries.test.ts src/lib/help/__tests__/knowledge-facts.test.ts src/app/__tests__/manifest.test.ts
  ```

  Expected: PASS with zero failed tests.

- [ ] **Step 2: Verify static retirement boundaries**

  Run:

  ```bash
  ! rg -n "help-prompts|api/help/chat|Help Assistant|@/components/(ai-avatars|reels|story-studio)" src --glob '*.ts' --glob '*.tsx'
  rg -n "api/(ai-avatars|reels|story-studio)|lib/(story-studio|ai/reel)" src --glob '*.ts' --glob '*.tsx'
  ```

  Expected: the first command exits zero with no matches; the second prints preserved backend callers, proving the cleanup did not delete processing paths.

- [ ] **Step 3: Run repository checks**

  Run:

  ```bash
  npm run lint
  npm run build
  ```

  Expected: both commands exit zero. The build may fetch the configured internal template manifest during prebuild.

- [ ] **Step 4: Manually verify retired URLs and phone navigation**

  Run `npm run dev`, then visit `/dashboard/ai-avatars`, `/dashboard/story-studio`, `/dashboard/story-studio/example`, `/dashboard/reels`, and `/dashboard/reels/new`; each must redirect to `/dashboard`. At a 320px viewport, confirm Home and Library are tabs, More opens Image/Video/Voice/Settings/Help, and a completed video offers Download.

- [ ] **Step 5: Commit verification-ready changes**

  ```bash
  git status --short
  git diff --check
  git add -A
  git commit -m "fix: resolve dashboard residual review findings"
  ```

## Plan Self-Review

- Spec coverage: Tasks 1–5 cover navigation, route/UI retirement, Help Assistant removal, Library pagination/download/request isolation, Voice overflow, duplicate/archive copy, one-tap Home controls, FAQ copy, and manifest copy. Task 6 verifies all constraints.
- Scope containment: Every preserved API, worker, storage, migration, and shared backend path is listed as out of scope in Task 2; only dashboard UI components are deleted.
- Type consistency: the plan relies only on existing `partitionNavItems`, Next `redirect`, and the existing video endpoint response fields; no new cross-module public API is introduced.
