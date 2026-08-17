# Dashboard Creator Home Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `/dashboard` the authenticated A47 creator home, with accessible expandable launchers for the existing Image, Video, Voice, and Library tools.

**Architecture:** Replace the retired redirect-only dashboard page with a thin server route that renders a dedicated client component for local launcher state. Reuse the shared dashboard route constant, navigation data, route guard, and existing media-tool paths; no API, database, credit, or generation code changes are needed.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS, Lucide React, Vitest, Testing Library.

## Global Constraints

- Public creator tools remain exactly Image, Video, Voice, and Library; do not expose Avatars, Story Studio, Reels, or new placeholder tools.
- `/dashboard` is the default dashboard route, including sign-in redirects and the sidebar logo target.
- Use the Editorial product system: cream page, ink type, white hairline panels, Fraunces headline, Inter UI, and rust only for active/primary states. Do not add shadows, gradients, raw color classes, or a product radius above 6px.
- Keep the new page client-side only after the existing authenticated layout; do not add Supabase queries, APIs, database migrations, dependencies, analytics, or generation logic.
- Preserve the current staff-only Mission Control navigation and `is_staff` behavior.
- Preserve all unrelated working-tree changes.

---

## File Map

**Create**

- `src/components/dashboard/DashboardCreatorHome.tsx` — local expanded-launcher state and static creator-home UI.
- `src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx` — interaction, accessibility, and destination regression coverage.

**Modify**

- `src/app/dashboard/page.tsx` — replace the redirect with dashboard-home metadata and component rendering.
- `src/lib/dashboard/routes.ts` — make `/dashboard` the shared default route.
- `src/lib/dashboard/nav-items.ts` — add Home before the existing creator tools.
- `src/components/dashboard/NavSheetContent.tsx` — make only the exact Home path active.
- `src/components/dashboard/DashboardHeader.tsx` — name `/dashboard` as Home in the desktop and mobile header.
- `src/components/dashboard/__tests__/NavSheetContent.test.tsx` — assert Home placement and active state.
- `src/components/dashboard/__tests__/DashboardHeader.test.tsx` — cover the Home title.
- `src/components/dashboard/__tests__/DashboardRouteGuard.test.tsx` — assert locked users can reach `/dashboard`.
- `src/lib/constants/feature-gating.ts` — allow the home route for users already allowed into creator tools.
- `src/lib/help/knowledge-facts.ts` — keep pathname validation exact for the dashboard root item.
- `src/lib/help/__tests__/knowledge-facts.test.ts` — assert Help recognizes the new public Home route from shared navigation data.
- `src/app/api/help/chat/__tests__/route.test.ts` — verify the validated Home hint reaches the prompt, while invalid descendants remain excluded.
- `src/app/dashboard/articles/[id]/page.tsx` — correct the stale comment that calls `/dashboard` a redirect stub; preserve the Video-specific back CTA.

### Task 1: Establish the home route and navigation contract

**Files:**

- Modify: `src/lib/dashboard/routes.ts:1`
- Modify: `src/lib/dashboard/nav-items.ts:14-18`
- Modify: `src/lib/constants/feature-gating.ts:5-16`
- Modify: `src/components/dashboard/NavSheetContent.tsx:13-16`
- Modify: `src/components/dashboard/__tests__/NavSheetContent.test.tsx:12-37`
- Modify: `src/components/dashboard/__tests__/DashboardRouteGuard.test.tsx:18-31`
- Modify: `src/lib/help/knowledge-facts.ts:239-250`
- Modify: `src/lib/help/__tests__/knowledge-facts.test.ts:215-224`
- Modify: `src/app/api/help/chat/__tests__/route.test.ts:165-203`
- Modify: `src/app/dashboard/articles/[id]/page.tsx:110-113`

**Interfaces:**

- Produces: `DEFAULT_DASHBOARD_ROUTE = '/dashboard'`.
- Produces: public navigation ordered `Home`, `Image`, `Video`, `Voice`, `Library`.
- Preserves: `staffOnlyNavItems` and every existing direct creator-tool route.

- [ ] **Step 1: Write failing navigation and gate tests**

Change the navigation test's expected labels and pathname mock:

~~~tsx
vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }))

const PRIMARY_NAV = ['Home', 'Image', 'Video', 'Voice', 'Library']

expect(links.filter((label) => PRIMARY_NAV.includes(label as string))).toEqual(PRIMARY_NAV)
expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/dashboard')
expect(screen.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
~~~

Keep a second navigation test with the pathname mock set to `/dashboard/ai-images`; it must assert that Image, not Home, has `aria-current="page"`.

Add this route-guard case alongside the Library case:

~~~tsx
it('does not redirect a locked user from the dashboard home', async () => {
  pathname = '/dashboard'
  render(<DashboardRouteGuard isUnlocked={false} />)

  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(replace).not.toHaveBeenCalled()
})
~~~

Add a regression test with `pathname = '/dashboard/articles'`. It must call `replace(DEFAULT_DASHBOARD_ROUTE)`, proving that allowing the root does not allow every descendant.

Extend the validated-route test so the Help Assistant resolves the shared public route:

~~~ts
expect(navLabelForPath('/dashboard')).toBe('Home')
expect(navLabelForPath('/dashboard/not-a-page')).toBeNull()
expect(navLabelForPath('/dashboard/ai-videosX')).toBeNull()
~~~

Extend the Help chat route's validated positive-path table with `['/dashboard', 'Home']`; retain its unknown-route and long-prefix negative cases.

- [ ] **Step 2: Run test to verify it fails**

Run:

~~~bash
npx vitest run src/components/dashboard/__tests__/NavSheetContent.test.tsx src/components/dashboard/__tests__/DashboardRouteGuard.test.tsx src/lib/help/__tests__/knowledge-facts.test.ts src/app/api/help/chat/__tests__/route.test.ts
~~~

Expected: FAIL because Home is absent, `/dashboard` is not allowlisted, and the shared default remains AI Videos.

- [ ] **Step 3: Implement the minimal navigation change**

Set the route constant and use the existing Lucide `House` icon:

~~~ts
export const DEFAULT_DASHBOARD_ROUTE = '/dashboard'

export const navItems: readonly NavItem[] = [
  { label: 'Home', href: '/dashboard', icon: House },
  { label: 'Image', href: '/dashboard/ai-images', icon: ImageIcon },
  { label: 'Video', href: '/dashboard/ai-videos', icon: Sparkles },
  { label: 'Voice', href: '/dashboard/ai-voice', icon: AudioLines },
  { label: 'Library', href: '/dashboard/library', icon: Library },
]
~~~

Add `'/dashboard'` to `ALLOWED_ROUTES_FOR_GATED_USERS`. Treat the shared root route as exact-only in all three prefix-sensitive consumers: `isRouteActive`, the locked-user gate, and Help's pathname validator. Import and compare `DEFAULT_DASHBOARD_ROUTE` rather than repeat the root literal where that constant is already available:

~~~ts
if (!pathname) return false
return href === DEFAULT_DASHBOARD_ROUTE ? pathname === href : pathname.startsWith(href)
~~~

In `DashboardRouteGuard`, retain descendant matching only for non-root allowlist entries:

~~~ts
const isAllowed = ALLOWED_ROUTES_FOR_GATED_USERS.some(
  (route) => pathname === route || (
    route !== DEFAULT_DASHBOARD_ROUTE && pathname.startsWith(`${route}/`)
  )
)
~~~

In `navLabelForPath`, import `DEFAULT_DASHBOARD_ROUTE` and apply the same rule when matching `item.href`. This preserves the Help Assistant's untrusted-path boundary after Home becomes a public item.

Update the article-detail comment to say the back CTA intentionally returns to AI Videos; do not change `backHref` or `backLabel`.

- [ ] **Step 4: Run test to verify it passes**

Run the command from Step 2. Expected: PASS.

- [ ] **Step 5: Commit**

~~~bash
git add src/lib/dashboard/routes.ts src/lib/dashboard/nav-items.ts src/lib/constants/feature-gating.ts src/components/dashboard/NavSheetContent.tsx src/components/dashboard/DashboardRouteGuard.tsx src/components/dashboard/__tests__/NavSheetContent.test.tsx src/components/dashboard/__tests__/DashboardRouteGuard.test.tsx src/lib/help/knowledge-facts.ts src/lib/help/__tests__/knowledge-facts.test.ts src/app/api/help/chat/__tests__/route.test.ts 'src/app/dashboard/articles/[id]/page.tsx'
git commit -m "feat: route dashboard to creator home"
~~~

### Task 2: Build the accessible creator-home launcher

**Files:**

- Create: `src/components/dashboard/DashboardCreatorHome.tsx`
- Create: `src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx`
- Modify: `src/app/dashboard/page.tsx:1-12`

**Interfaces:**

- Produces: `DashboardCreatorHome`, a client component with no props.
- Produces: four launcher buttons and four existing dashboard hrefs.
- Consumes: `Link` from `next/link`, `cn` from `@/lib/utils`, and existing Lucide icons only.

- [ ] **Step 1: Write the failing home interaction test**

Create `DashboardCreatorHome.test.tsx`:

~~~tsx
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/react'
import { DashboardCreatorHome } from '../DashboardCreatorHome'

it('expands one creator launcher at a time', async () => {
  const user = userEvent.setup()
  render(<DashboardCreatorHome />)

  const image = screen.getByRole('button', { name: 'Image' })
  const video = screen.getByRole('button', { name: 'Video' })
  expect(image).toHaveAttribute('aria-expanded', 'false')

  await user.click(image)
  expect(image).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('link', { name: 'Create an image' })).toHaveAttribute('href', '/dashboard/ai-images')

  await user.click(video)
  expect(image).toHaveAttribute('aria-expanded', 'false')
  expect(video).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getByRole('link', { name: 'Create a video' })).toHaveAttribute('href', '/dashboard/ai-videos')
})
~~~

Add a parameterized test for Voice and Library. It must expect `Create a voiceover` → `/dashboard/ai-voice` and `Open the library` → `/dashboard/library`. Also assert the exact “What would you like to create?” heading, static “Continue working” links, and the absence of Avatar, Story Studio, and Reels copy.

- [ ] **Step 2: Run test to verify it fails**

Run:

~~~bash
npx vitest run src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx
~~~

Expected: FAIL with a module-resolution error because `DashboardCreatorHome` does not exist.

- [ ] **Step 3: Write the minimal implementation**

Use a typed static data array as the single source of truth:

~~~tsx
type CreatorTool = {
  id: 'image' | 'video' | 'voice' | 'library'
  label: string
  description: string
  actionLabel: string
  href: string
  icon: LucideIcon
}

const [expandedTool, setExpandedTool] = useState<CreatorTool['id'] | null>(null)
~~~

Render the dashboard home with a display headline and concise newsroom-oriented lede. Map four tool buttons from the array. Each button controls a conditional inline panel with `aria-expanded`, `aria-controls`, and a matching stable panel `id`; click toggles the current item and closes every other item. The panel contains only the tool description and its existing-route `Link`.

Map the same array into “Continue working” links below the launcher area. Use only semantic editorial token classes and responsive Tailwind layouts; add no images, animation, popover, server action, or fetch.

- [ ] **Step 4: Render the new route**

Replace the redirect-only page:

~~~tsx
import { DashboardCreatorHome } from '@/components/dashboard/DashboardCreatorHome'

export const metadata = { title: 'Home | A47 Media Workbench' }

export default function DashboardPage() {
  return <DashboardCreatorHome />
}
~~~

The dashboard layout already authenticates the route; do not add another Supabase auth check.

- [ ] **Step 5: Run test to verify it passes**

Run the command from Step 2. Expected: PASS.

- [ ] **Step 6: Commit**

~~~bash
git add src/app/dashboard/page.tsx src/components/dashboard/DashboardCreatorHome.tsx src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx
git commit -m "feat: add dashboard creator home"
~~~

### Task 3: Align the header and verify the full surface

**Files:**

- Modify: `src/components/dashboard/DashboardHeader.tsx:38-56`
- Modify: `src/components/dashboard/__tests__/DashboardHeader.test.tsx:101-106`

**Interfaces:**

- Produces: `getPageTitle('/dashboard') === 'Home'`.
- Preserves: creator-tool titles, credit shortcut, account menu, and sign-out behavior.

- [ ] **Step 1: Write the failing title test**

Extend the existing table-driven title test:

~~~tsx
it.each([
  ['/dashboard', 'Home'],
  ['/dashboard/ai-voice', 'AI Voice'],
  ['/dashboard/library', 'Library'],
])('returns %s title for %s', (pathname, expectedTitle) => {
  expect(getPageTitle(pathname)).toBe(expectedTitle)
})
~~~

- [ ] **Step 2: Run test to verify it fails**

Run:

~~~bash
npx vitest run src/components/dashboard/__tests__/DashboardHeader.test.tsx
~~~

Expected: FAIL because the current fallback title is `Dashboard`.

- [ ] **Step 3: Write the minimal implementation**

Insert `'/dashboard': 'Home'` into `PAGE_TITLES`. Keep the current prefix lookup unchanged.

- [ ] **Step 4: Run all dashboard-focused tests**

Run:

~~~bash
npx vitest run src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx src/components/dashboard/__tests__/NavSheetContent.test.tsx src/components/dashboard/__tests__/DashboardRouteGuard.test.tsx src/components/dashboard/__tests__/DashboardHeader.test.tsx src/lib/help/__tests__/knowledge-facts.test.ts src/app/api/help/chat/__tests__/route.test.ts
~~~

Expected: PASS.

- [ ] **Step 5: Run static validation and inspect the focused diff**

Run:

~~~bash
npx tsc --noEmit
git diff --check
git diff -- src/app/dashboard/page.tsx src/components/dashboard/DashboardCreatorHome.tsx src/components/dashboard/DashboardHeader.tsx src/components/dashboard/NavSheetContent.tsx src/components/dashboard/DashboardRouteGuard.tsx src/lib/dashboard/routes.ts src/lib/dashboard/nav-items.ts src/lib/constants/feature-gating.ts src/lib/help/knowledge-facts.ts 'src/app/dashboard/articles/[id]/page.tsx'
~~~

Expected: TypeScript exits 0, the whitespace check exits 0, and the diff contains only the creator-home route, navigation, accessibility, and header-title changes.

- [ ] **Step 6: Commit**

~~~bash
git add src/components/dashboard/DashboardHeader.tsx src/components/dashboard/__tests__/DashboardHeader.test.tsx
git commit -m "feat: label dashboard home"
~~~
