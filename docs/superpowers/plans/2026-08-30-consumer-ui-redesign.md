# Consumer UI Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild A47’s self-serve creator experience to match the 18 desktop and eight gallery-led mobile mockups while preserving the production generation, credits, auth, and refund behavior already in the app.

**Architecture:** Keep the current Next.js routes and domain APIs as the behavioral core, then replace their presentation through shared consumer shell, studio, library, detail-sheet, settings, and state components. Add only two small persistence contracts: first-run onboarding fields on `publishers`, and cross-media title/favourite metadata; all generation rows, credit rows, signed URLs, and refund truth remain owned by their existing tables and APIs.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS, shadcn/Radix, Lucide, Supabase, Vitest + Testing Library, Stripe Checkout.

**Spec:** `docs/product/consumer-ui-redesign-spec.md`

## Global Constraints

- Desktop and mobile mockups govern the creator product's visual language, information architecture, layout, and interactions. Product truth, accessibility, and existing behavioral contracts override generated-image artifacts.
- Mobile composition targets 390 × 844 and must reflow at 320 and 768 pixels. Home/Create/Library/top-level Settings show the four-item bottom navigation; onboarding, Activity, media detail, and an open purchase-review sheet hide it.
- Generated-image artifacts never override production truth: use canonical copy, current pricing constants, real credits/status/refund data, and exactly one Notification preferences destination.
- Light mode only. Use creator-scoped semantic tokens for the mockups' neutral surfaces, warm orange accent, compact spacing, rounded utility controls, and restrained elevation.
- Desktop creator rail has Home, Create, Library. Below `lg`, retain the existing bottom tab bar and safe-area utilities.
- Preserve all generation provider, deduct-first credit, model-specific refund, signed voice URL, workspace authorization, and publish-gate behavior.
- Existing `/dashboard/ai-images`, `/dashboard/ai-videos`, `/dashboard/ai-voice`, and `/dashboard/library` URLs remain valid.
- The inspiration gallery uses production-owned local media with truthful alt text. Never crop flattened mockup screenshots, use remote stock URLs, or show another publisher’s private media.
- No new runtime dependency.
- Every interaction must work with keyboard, visible focus, Escape-to-close, focus return, and 44px touch targets.

## Adversarial Review Decisions

- **Cutover:** use a fully verified preview deployment and Vercel rollback, not a nominal UI flag. The tasks recompose existing components in place, so a real flag would require maintaining a second complete presentation tree and would materially expand scope.
- **Activity:** aggregate existing generation, notification, and credit rows at read time. A new event-write pipeline would touch every completion/refund path and create consistency risk for a presentation-only feed.
- **Library metadata:** add one small polymorphic metadata table instead of adding title/favourite columns and duplicate mutation logic to all three generation tables. Generation rows remain authoritative and ownership is checked before metadata writes.
- **Creation handoff:** use expiring, one-use `sessionStorage` rather than prompt-bearing query strings or draft database rows. This avoids URL leakage and unnecessary persistence while preserving route compatibility.
- **Voice detail:** use real script and whole-track progress. Sentence timing remains out of scope until the provider returns alignment data.
- **Design assets:** visible inspiration cards use production-owned local assets sized for their slots. Flat mockup screenshots remain review references, not production media.

## Approved Visual References

Desktop references live in `/Users/leongshiwei/ShiWei_Local_Mac/1_Projects/A47/ui-redesign/ui-redesign-mockups`. The selected mobile direction lives in its `mobile/` child directory:

- `01-home-gallery-led.png` — Home hierarchy, sticky composer, bottom navigation.
- `02-onboarding-mode.png` — standalone onboarding shell and mode selection.
- `03-image-studio.png` — results-first studio and sticky creation action.
- `04-library.png` — mobile mixed-media filters and masonry.
- `05-image-detail.png` — full-screen detail and solid lower information panel.
- `06-activity.png` — full-screen activity grouping; implement one Notification preferences row, not the generated duplicate.
- `07-settings-profile.png` — mobile settings selector, form rhythm, More-selected navigation.
- `08-credits-review.png` — modal purchase-review bottom sheet.

---

## File Structure

### Existing files to extend

- `src/app/dashboard/layout.tsx` — authenticated consumer shell and onboarding gate.
- `src/components/dashboard/{DashboardNav,DashboardHeader,MobileTabBar,NavSheetContent}.tsx` — three-destination shell.
- `src/lib/dashboard/{nav-items,routes}.ts` — grouped Create route matching.
- `src/components/auth/AuthLayout.tsx` and auth pages — mosaic authentication presentation.
- `src/components/dashboard/DashboardCreatorHome.tsx` — inspiration Home.
- `src/components/ai-images/AiImageStudio.tsx` and children — image creation workspace.
- `src/components/media-library/MediaLibrary.tsx` — normalized mixed-media library.
- `src/components/settings/{SettingsForm,ProfileTab,BillingTab}.tsx` — settings and credits.
- `src/components/notifications/NotificationBell.tsx` — activity trigger.
- `src/app/dashboard/help/page.tsx`, `src/lib/help/faq-entries.ts` — redesigned help.

### New focused files

- `src/app/onboarding/page.tsx` and `src/components/onboarding/CreatorOnboarding.tsx` — standalone first-run flow.
- `src/app/api/onboarding/complete/route.ts` and `src/lib/onboarding/creator-onboarding.ts` — validated completion.
- `src/lib/dashboard/creation-prefill.ts` — one-use handoff from onboarding/Home/Library into a studio.
- `src/lib/dashboard/inspiration-catalog.ts` and `src/components/dashboard/InspirationGallery.tsx` — curated Home catalog.
- `src/components/dashboard/ActivitySheet.tsx` and `src/app/api/activity/route.ts` — normalized recent activity read model.
- `src/lib/media-library/types.ts`, `normalize.ts`, and `query.ts` — cross-media read model.
- `src/app/api/media-library/route.ts` and `src/app/api/media-library/[type]/[id]/metadata/route.ts` — list and metadata APIs.
- `src/components/media-library/{LibraryToolbar,LibraryMasonry,MediaDetailDialog}.tsx` — library presentation.
- `src/components/creation/CreationModeNav.tsx` — shared Image/Video/Voice switch.
- Two migrations described in Tasks 3 and 7.

---

### Task 1: Lock the consumer shell contract

**Files:**
- Delete: `DESIGN.md` (superseded by the approved mockups and redesign spec)
- Modify: `src/lib/dashboard/nav-items.ts`
- Modify: `src/lib/dashboard/routes.ts`
- Modify: `src/components/dashboard/DashboardNav.tsx`
- Modify: `src/components/dashboard/NavSheetContent.tsx`
- Modify: `src/components/dashboard/MobileTabBar.tsx`
- Modify: `src/components/dashboard/DashboardHeader.tsx`
- Modify: `src/app/dashboard/layout.tsx`
- Modify: `src/lib/constants/feature-gating.ts`
- Test: `src/components/dashboard/__tests__/MobileTabBar.test.tsx`
- Test: `src/components/dashboard/__tests__/DashboardHeader.test.tsx`
- Test: `src/components/dashboard/__tests__/NavSheetContent.test.tsx`
- Test: `src/lib/dashboard/__tests__/routes.test.ts`

**Interfaces:**
- Produces: `CREATOR_ROUTE_PREFIXES`, `isCreateRoute(pathname)`, and grouped active-state matching used by desktop and mobile navigation.
- Preserves: account menu, staff-only Mission Control, gated-route allowlist, mobile safe areas, credit provider, toaster, and OAuth callback suppression.

- [x] **Step 1: Write route and navigation tests for the three-item information architecture**

```ts
expect(navItems.map((item) => item.label)).toEqual(['Home', 'Create', 'Library'])
expect(isCreateRoute('/dashboard/ai-images')).toBe(true)
expect(isCreateRoute('/dashboard/ai-videos/run-1')).toBe(true)
expect(isCreateRoute('/dashboard/ai-voice')).toBe(true)
expect(isCreateRoute('/dashboard/library')).toBe(false)
```

- [x] **Step 2: Run the focused tests and confirm the old five-item contract fails**

Run: `npx vitest run src/components/dashboard/__tests__/MobileTabBar.test.tsx src/components/dashboard/__tests__/NavSheetContent.test.tsx src/lib/dashboard/__tests__/routes.test.ts`

Expected: FAIL because Image, Video, and Voice are still separate navigation entries and grouped matching does not exist.

- [x] **Step 3: Implement grouped Create navigation and the light desktop rail**

```ts
export const CREATOR_ROUTE_PREFIXES = [
  '/dashboard/create',
  '/dashboard/ai-images',
  '/dashboard/ai-videos',
  '/dashboard/ai-voice',
] as const

export function isCreateRoute(pathname: string | null): boolean {
  return Boolean(pathname && CREATOR_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  ))
}
```

Use a labelled `w-36 xl:w-40` light rail on desktop, remove hover expansion, retain a hairline right border, and keep Home/Create/Library labels visible. Update the dashboard content offset accordingly. The compact header retains credits, Activity, and account controls; Settings/Help remain in the account menu.

- [x] **Step 4: Update mobile navigation to Home, Create, Library, More**

Match `mobile/01-home-gallery-led.png`: create links to Home, the default Image studio for Create, and Library. Put Settings, Help, and staff Mission Control in More. Mark Create active for all three studio routes with `aria-current="page"` and the rust rule. Onboarding remains outside the dashboard shell. Activity, media detail, and purchase review use modal/full-screen primitives that cover the bar and make the underlying shell inert; test this behavior in their owning tasks rather than adding global overlay state to navigation.

- [x] **Step 5: Supersede the legacy product design guidance with the approved mockups and redesign spec**

Document the consumer light rail as the self-serve exception and retain the existing dark rail for Mission Control/client workspaces. Update the mobile pinned-destination paragraph so code and design guidance agree.

- [x] **Step 6: Verify and commit**

Run: `npx vitest run src/components/dashboard/__tests__/MobileTabBar.test.tsx src/components/dashboard/__tests__/DashboardHeader.test.tsx src/components/dashboard/__tests__/NavSheetContent.test.tsx src/lib/dashboard/__tests__/routes.test.ts src/lib/constants/__tests__/feature-gating.test.ts`

Expected: PASS.

```bash
git add AGENTS.md CLAUDE.md PRODUCT.md README.md docs/product/consumer-ui-redesign-spec.md src/app/dashboard/layout.tsx src/components/dashboard src/lib/dashboard src/lib/constants/feature-gating.ts
git commit -m "feat: establish consumer dashboard shell"
```

### Task 2: Rebuild authentication around the approved mosaic

**Files:**
- Modify: `src/components/auth/AuthLayout.tsx`
- Modify: `src/app/auth/login/page.tsx`
- Modify: `src/app/auth/sign-up/page.tsx`
- Modify: `src/app/auth/forgot-password/page.tsx`
- Create: `src/components/auth/AuthMosaic.tsx`
- Create: `src/components/auth/__tests__/AuthMosaic.test.tsx`
- Test: `src/app/auth/__tests__/auth-copy.test.tsx`
- Create: `src/components/dashboard/InspirationPlaceholder.tsx`
- Create: `src/components/dashboard/__tests__/InspirationPlaceholder.test.tsx`

**Interfaces:**
- Consumes: existing Supabase email/password and Google OAuth handlers.
- Produces: `AuthMosaic` shared by sign-in and sign-up without changing authentication contracts.

- [x] **Step 1: Write failing placeholder component tests**

Test `InspirationPlaceholder` directly with `{ type: 'image', title: 'Jungle gateway' }` and `{ type: 'video', title: 'Ocean current' }`. Assert each has its accessible label, the video variant renders a poster-style treatment, and neither variant renders an `img`, `video`, or remote URL.

- [x] **Step 2: Write auth presentation tests**

```tsx
expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeInTheDocument()
expect(screen.getByRole('link', { name: 'Help & support' })).toHaveAttribute('href', 'mailto:support@a47media.com')
expect(screen.getByText(`Start creating with ${DEFAULT_CREDIT_BALANCE} free credits.`)).toBeInTheDocument()
```

- [x] **Step 3: Implement `InspirationPlaceholder`, `AuthMosaic`, and recompose `AuthLayout`**

Render catalog entries with production-owned local media, truthful alt text, and stable dimensions; do not use remote images or crop mockup screenshots. `AuthMosaic` composes those assets as decorative content only. Hide the mosaic below `lg`; keep the form as the only mobile column.

- [x] **Step 4: Align form copy and controls without changing auth behavior**

Use sentence case, `rounded-sm`, visible labels, password reveal labels, and current error/success handling. Derive the free-credit number from `DEFAULT_CREDIT_BALANCE`; do not type `30` in page copy.

- [x] **Step 5: Verify and commit**

Run: `npx vitest run src/components/dashboard/__tests__/InspirationPlaceholder.test.tsx src/components/auth/__tests__/AuthMosaic.test.tsx src/app/auth/__tests__/auth-copy.test.tsx`

Expected: PASS.

```bash
git add src/components/dashboard/InspirationPlaceholder.tsx src/components/dashboard/__tests__/InspirationPlaceholder.test.tsx src/components/auth src/app/auth
git commit -m "feat: redesign creator authentication"
```

### Task 3: Add safe first-run onboarding persistence

**Files:**
- Create: `supabase/migrations/20260830_creator_onboarding.sql`
- Modify: `src/types/database.ts`
- Create: `src/lib/onboarding/creator-onboarding.ts`
- Create: `src/app/api/onboarding/complete/route.ts`
- Create: `src/app/api/onboarding/complete/route.test.ts`
- Create: `src/app/onboarding/page.tsx`
- Create: `src/components/onboarding/CreatorOnboarding.tsx`
- Create: `src/components/onboarding/__tests__/CreatorOnboarding.test.tsx`
- Modify: `src/app/dashboard/layout.tsx`

**Interfaces:**
- Produces: `CreatorMode = 'image' | 'video' | 'voice'` and `completeCreatorOnboarding(mode)`.
- Migration invariant: existing publishers are completed; only publishers created after migration enter onboarding.

- [x] **Step 1: Write migration assertions and route tests**

```ts
expect(await post({ mode: 'image' })).toMatchObject({ status: 200 })
expect(await post({ mode: null })).toMatchObject({ status: 200 })
expect(await post({ mode: 'article' })).toMatchObject({ status: 400 })
expect(await postUnauthenticated({ mode: 'image' })).toMatchObject({ status: 401 })
```

- [x] **Step 2: Add onboarding columns with an existing-user backfill**

```sql
ALTER TABLE public.publishers
  ADD COLUMN creator_onboarding_completed_at timestamptz,
  ADD COLUMN preferred_creation_mode text
    CHECK (preferred_creation_mode IN ('image', 'video', 'voice'));

UPDATE public.publishers
SET creator_onboarding_completed_at = now()
WHERE creator_onboarding_completed_at IS NULL;
```

Do not set a non-null default: the signup trigger’s future rows must remain incomplete.

- [x] **Step 3: Implement the authenticated completion route**

Accept `{ mode: 'image' | 'video' | 'voice' | null }`, validate it server-side, update only `auth.uid()`’s publisher row, set completion once, and allow a later non-null mode change without clearing completion. `null` is the explicit skip contract; it is not accepted for later preference changes.

- [x] **Step 4: Build the standalone two-step onboarding UI**

Step one selects Image/Video/Voice. Step two renders mode-specific input:

```ts
type OnboardingDraft =
  | { mode: 'image'; prompt: string }
  | { mode: 'video'; prompt: string }
  | { mode: 'voice'; script: string }
```

Match `mobile/02-onboarding-mode.png` below `lg`: use a standalone shell with no bottom navigation, Step 1 of 2 progress, three full-width mode rows, a full-width Continue action, and Skip for now. Step two keeps the same shell and renders the selected mode’s fields. Skip calls completion with no preferred mode and routes Home. Continue stores the one-use draft described in Task 4, completes onboarding, then routes to the selected studio.

- [x] **Step 5: Gate dashboard entry server-side**

Include `creator_onboarding_completed_at` in the dashboard publisher select. Redirect incomplete users to `/onboarding`; never apply this gate to `/onboarding` itself. Treat a publisher-read error as an error boundary/logged failure, not as completed onboarding.

- [x] **Step 6: Verify migration and flow tests, then commit**

Run: `npx vitest run src/app/api/onboarding/complete/route.test.ts src/components/onboarding/__tests__/CreatorOnboarding.test.tsx`

Expected: PASS.

```bash
git add supabase/migrations/20260830_creator_onboarding.sql src/types/database.ts src/lib/onboarding src/app/api/onboarding src/app/onboarding src/components/onboarding src/app/dashboard/layout.tsx
git commit -m "feat: add creator first-run onboarding"
```

### Task 4: Add one-use creation prefill and shared mode navigation

**Files:**
- Create: `src/lib/dashboard/creation-prefill.ts`
- Create: `src/lib/dashboard/__tests__/creation-prefill.test.ts`
- Create: `src/components/creation/CreationModeNav.tsx`
- Create: `src/components/creation/__tests__/CreationModeNav.test.tsx`
- Modify: `src/app/dashboard/create/page.tsx`
- Modify: `src/app/dashboard/ai-images/page.tsx`
- Modify: `src/app/dashboard/ai-videos/page.tsx`
- Modify: `src/app/dashboard/ai-voice/page.tsx`
- Modify: the three studio components to accept optional initial draft props.

**Interfaces:**
- Produces: `saveCreationPrefill`, `consumeCreationPrefill`, and `CreationModeNav`.
- Security: prefill is kept in `sessionStorage`, consumed once, and never placed in a URL or database log.

- [x] **Step 1: Write prefill lifecycle tests**

```ts
saveCreationPrefill({ mode: 'image', prompt: 'A jungle arch', referenceUrl: '/ref.jpg' })
expect(consumeCreationPrefill('image')).toEqual({ mode: 'image', prompt: 'A jungle arch', referenceUrl: '/ref.jpg' })
expect(consumeCreationPrefill('image')).toBeNull()
expect(consumeCreationPrefill('video')).toBeNull()
```

- [x] **Step 2: Implement schema validation and one-use storage**

Cap prompt/script lengths using the existing model constants, accept only HTTPS or local asset URLs for references, and clear malformed/expired values. Add a ten-minute expiry timestamp.

- [x] **Step 3: Build the shared mode switch**

Render Image/Video/Voice links with `aria-current`, semantic active state, and grouped Create breadcrumbs. Do not mount multiple studios at once.

- [x] **Step 4: Wire route compatibility**

Keep `/dashboard/create` as a redirect to `/dashboard/ai-images`; preserve all existing studio URLs. Each studio consumes only a matching draft and initializes its existing prompt/reference state.

- [x] **Step 5: Verify and commit**

Run: `npx vitest run src/lib/dashboard/__tests__/creation-prefill.test.ts src/components/creation/__tests__/CreationModeNav.test.tsx`

Expected: PASS.

```bash
git add src/lib/dashboard/creation-prefill.ts src/lib/dashboard/__tests__/creation-prefill.test.ts src/components/creation src/app/dashboard/create src/app/dashboard/ai-images src/app/dashboard/ai-videos src/app/dashboard/ai-voice src/components/ai-images src/components/ai-videos src/components/ai-voice
git commit -m "feat: connect creator entry points to studios"
```

### Task 5: Build the curated inspiration Home and variation sheet

**Files:**
- Create: `src/lib/dashboard/inspiration-catalog.ts`
- Create: `src/lib/dashboard/__tests__/inspiration-catalog.test.ts`
- Create: `src/components/dashboard/InspirationGallery.tsx`
- Create: `src/components/dashboard/InspirationVariationSheet.tsx`
- Modify: `src/components/dashboard/InspirationPlaceholder.tsx`
- Create: tests beside both components.
- Modify: `src/components/dashboard/DashboardCreatorHome.tsx`
- Modify: `src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx`

**Interfaces:**
- Consumes: `saveCreationPrefill`.
- Produces: searchable For you/Trending/New catalog, Image/Video variation handoff, and Image/Video/Voice quick creation.

- [x] **Step 1: Define and validate catalog entries**

```ts
export interface InspirationItem {
  id: string
  title: string
  alt: string
  prompt: string
  type: 'image' | 'video'
  previewSrc: string
  posterSrc?: string
  width: number
  height: number
  publishedAt: string
  rank: number
  featured?: boolean
}
```

Tests assert unique IDs, valid ISO dates, non-empty prompts/alt text, production-owned local preview paths, and no user-owned or remote URLs. Video cards ship with local lightweight loops and matching local posters.

- [x] **Step 2: Write Home interaction tests**

Test tab filtering, case-insensitive search, empty search results, Image/Video/Voice quick-composer mode changes, opening the variation sheet, shape/count selection, and studio routing after save.

- [x] **Step 3: Implement the masonry and composer**

Use CSS columns or a measured grid without adding a masonry dependency. Videos use poster-first loading and controls only after interaction. At 390 × 844, match `mobile/01-home-gallery-led.png`: compact header, serif heading, search/tabs, two-column gallery, and a sticky compact composer directly above the bottom navigation. The composer uses the existing bottom-rung/safe-area utilities, saves a prefill, and routes to the selected studio without covering the final gallery row.

- [x] **Step 4: Implement the variation sheet**

Use the existing shadcn Sheet primitive, source preview, editable prompt, Image/Video mode, valid aspect ratios from the selected studio’s model registry, and count bounded by `maxBatchFor()` for Image. “Start from scratch” routes without a prefill.

- [x] **Step 5: Verify and commit**

Run: `npx vitest run src/lib/dashboard/__tests__/inspiration-catalog.test.ts src/components/dashboard/__tests__/DashboardCreatorHome.test.tsx src/components/dashboard/__tests__/InspirationGallery.test.tsx src/components/dashboard/__tests__/InspirationVariationSheet.test.tsx`

Expected: PASS.

```bash
git add src/lib/dashboard/inspiration-catalog.ts src/lib/dashboard/__tests__/inspiration-catalog.test.ts src/components/dashboard
git commit -m "feat: add creator inspiration home"
```

### Task 6: Reshape Image Studio around the approved workspace

**Files:**
- Modify: `src/components/ai-images/AiImageStudio.tsx`
- Modify: `src/components/ai-images/ImagePromptBar.tsx`
- Modify: `src/components/ai-images/ImageGrid.tsx`
- Modify: `src/components/ai-images/ImageCard.tsx`
- Create: `src/components/ai-images/ImageResultsToolbar.tsx`
- Modify/Create tests in `src/components/ai-images/`.

**Interfaces:**
- Preserves: `/api/ai-images`, optimistic processing rows, retry, reference limits, model-specific batch caps, and phone `CreationSheet` branch.
- Consumes: `CreationModeNav` and optional one-use prefill.

- [x] **Step 1: Pin current generation behavior with regression tests**

Test request body, model-specific count cap, placeholder removal on failure, refusal rendering inside the phone sheet, retry prefill, and reference-limit behavior before changing layout.

- [x] **Step 2: Add results-toolbar tests**

```tsx
expect(screen.getByRole('combobox', { name: 'Sort images' })).toHaveValue('newest')
expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true')
expect(screen.getAllByTestId('image-result')).toHaveLength(4)
```

- [x] **Step 3: Recompose the desktop split workspace**

Build the mock’s bordered left controls and flexible results canvas inside the natural dashboard content box. Keep one prompt state and one reference state. Remove any backdrop blur and use solid semantic surfaces.

- [x] **Step 4: Implement deterministic result states**

Render four result slots for a four-image request, processing skeletons with elapsed text, completed actions, and failed/refunded messaging from real row fields. Keep processing rows visible rather than replacing them with a generic toast.

- [x] **Step 5: Preserve the phone results-first branch**

Match `mobile/03-image-studio.png`: keep the viewport branch so hidden desktop controls do not mount on mobile; render the Image/Video/Voice switch, compact result toolbar, two-column results, and sticky `Create images` action above the bottom navigation. `Create images` opens the existing `CreationSheet`. Verify failure reasons remain visible above the keyboard and the sheet/action never overlaps the bottom navigation.

- [x] **Step 6: Verify and commit**

Run: `npx vitest run src/components/ai-images src/app/api/ai-images`

Expected: PASS.

```bash
git add src/components/ai-images
git commit -m "feat: redesign image creation workspace"
```

### Task 7: Add normalized library metadata and read APIs

**Files:**
- Create: `supabase/migrations/20260830_media_asset_metadata.sql`
- Modify: `src/types/database.ts`
- Create: `src/lib/media-library/types.ts`
- Create: `src/lib/media-library/normalize.ts`
- Create: `src/lib/media-library/query.ts`
- Create: tests for normalization/query.
- Create: `src/app/api/media-library/route.ts`
- Create: `src/app/api/media-library/route.test.ts`
- Create: `src/app/api/media-library/[type]/[id]/metadata/route.ts`
- Create: matching route test.

**Interfaces:**
- Produces: `GET /api/media-library`, returning `{ items, nextCursor }` of `MediaLibraryItem`.
- Produces: `PATCH /api/media-library/:type/:id/metadata` with `{ displayName?, isFavorite? }`.
- Preserves: type-specific generation tables and delete endpoints as source of truth.

- [x] **Step 1: Write pure normalization tests**

Test image, video, and voice rows; signed voice URLs; failed/refunded truth; metadata title override; default title truncation; deterministic `type:id` keys; and newest-first merging.

- [x] **Step 2: Create metadata table and RLS**

```sql
CREATE TABLE public.media_asset_metadata (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES public.publishers(id) ON DELETE CASCADE,
  media_type text NOT NULL CHECK (media_type IN ('image', 'video', 'voice')),
  generation_id uuid NOT NULL,
  display_name text CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 120),
  is_favorite boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (publisher_id, media_type, generation_id)
);
```

Enable RLS and add own-row SELECT/INSERT/UPDATE/DELETE policies using `publisher_id = auth.uid()`.

- [x] **Step 3: Implement the authenticated mixed-media query**

Query the three generation tables and metadata in parallel, preserve existing `source IS NULL` filters, mint signed voice URLs through the existing voice helper/path, normalize, merge, and filter. Accept `type`, `favorite`, `query`, `sort`, `limit`, and `cursor`; clamp limit to 60.

Use an opaque base64url-encoded JSON cursor with a version and one consumed position per media type:

```ts
interface MediaLibraryCursor {
  v: 1
  positions: Partial<Record<MediaType, { createdAt: string; id: string }>>
}
```

Each source query starts strictly after its own `(created_at, id)` position for newest sort, or strictly before it for oldest sort, with `id` as the deterministic tie-breaker. Fetch `limit + 1` candidates per active type, merge them, emit at most `limit`, and advance only the positions of emitted items. Reject malformed, oversized, wrong-version, or filter-incompatible cursors with 400; include and validate the active filter/sort fingerprint in the cursor payload so a cursor cannot be reused under different query parameters.

- [x] **Step 4: Implement metadata mutation with ownership verification**

Before upsert, query the matching generation table with both `id` and authenticated `publisher_id`. Return 404 for missing/not-owned rows, 400 for invalid media type or title, and 200 with normalized metadata after upsert.

- [x] **Step 5: Verify and commit**

Run: `npx vitest run src/lib/media-library src/app/api/media-library`

Expected: PASS.

```bash
git add supabase/migrations/20260830_media_asset_metadata.sql src/types/database.ts src/lib/media-library src/app/api/media-library
git commit -m "feat: add unified media library read model"
```

### Task 8: Rebuild Library as mixed-media masonry

**Files:**
- Rewrite: `src/components/media-library/MediaLibrary.tsx`
- Create: `src/components/media-library/LibraryToolbar.tsx`
- Create: `src/components/media-library/LibraryMasonry.tsx`
- Create: `src/components/media-library/LibraryCard.tsx`
- Modify: `src/components/media-library/__tests__/MediaLibrary.test.tsx`
- Create tests for toolbar/card/masonry.

**Interfaces:**
- Consumes: normalized library API and metadata endpoint.
- Produces: filters All/Images/Videos/Voice/Favourites, search, sorting, selection, grouped dates, and item opening.

- [x] **Step 1: Replace old tab-fetch tests with the normalized contract**

Test one initial request, URL parameter construction, debounced search, filter/sort changes, stale-request abortion, no-results actions, favourite optimistic update with rollback, select mode, and “load more” cursor use.

- [x] **Step 2: Implement the toolbar as controlled state**

```ts
export interface LibraryFilters {
  type: 'all' | 'image' | 'video' | 'voice'
  favorite: boolean
  query: string
  sort: 'newest' | 'oldest'
}
```

Every control has an accessible name and selected state. Search waits 250ms; tab/sort changes fetch immediately and abort the previous request.

- [x] **Step 3: Implement responsive mixed-media cards**

Images use `next/image`; videos use poster/player affordance; voice uses a compact waveform-style card generated from CSS bars and real duration. Use stable aspect classes, date groups, and semantic status overlays. Do not autoplay grid videos. At 390 × 844, match `mobile/04-library.png`: single-line horizontally scrolling type filters, compact sort/filter row, Today/Earlier headings, two-column mixed-media masonry, and Library-selected bottom navigation.

- [x] **Step 4: Implement selection and essential empty states**

Selection uses checkboxes and never conflicts with opening a card. Empty library routes to Create; no-results offers Clear filters and Browse all; loading preserves the masonry shell; API failure includes Retry.

- [x] **Step 5: Verify and commit**

Run: `npx vitest run src/components/media-library`

Expected: PASS.

```bash
git add src/components/media-library
git commit -m "feat: redesign mixed-media library"
```

### Task 9: Build one accessible media detail dialog for all types

**Files:**
- Create: `src/components/media-library/MediaDetailDialog.tsx`
- Create: `src/components/media-library/ImageDetailView.tsx`
- Create: `src/components/media-library/VideoDetailView.tsx`
- Create: `src/components/media-library/VoiceDetailView.tsx`
- Create: tests for each view.
- Modify: `LibraryMasonry.tsx`
- Reuse/refactor: `ImageLightbox.tsx`, `VideoLightbox.tsx`, download/refinement helpers.

**Interfaces:**
- Consumes: `MediaLibraryItem`, metadata PATCH, existing delete endpoints, and `saveCreationPrefill`.
- Produces: one dialog with previous/next navigation and type-specific center viewer.

- [x] **Step 1: Write dialog behavior tests**

Test focus trap/return, Escape, previous/next boundaries, rename validation, favourite rollback, download, delete confirmation, failed item rendering, each “Create with this” handoff, and that the full-screen mobile dialog covers/inerts the underlying bottom navigation.

- [x] **Step 2: Implement shared dialog frame and right panel**

Use Radix Dialog at `z-50`, a solid ink overlay, desktop media canvas + fixed-width detail panel, and no nested modal for rename. Keep title editing inline and save on Enter/blur; Escape cancels edit before closing the dialog. At 390 × 844, match `mobile/05-image-detail.png`: full-screen drill-in, top back/title/actions, large media viewer, solid lower detail panel, and no global bottom navigation. Back/Escape returns focus to the originating Library card.

- [x] **Step 3: Implement Image and Video viewers from current helpers**

Image supports contain-fit, previous/next, favourite, download, variation, reference, and animate-in-Video. Video reuses existing playback/refine/delete logic and never changes provider status or refund behavior.

- [x] **Step 4: Implement truthful Voice detail**

Render the real `input_text`, current voice label, whole-track progress, duration, download, edit-script prefill, and same-voice prefill. Do not invent sentence timestamps; explain that exact alignment is unavailable only in the implementation note, not as noisy UI copy.

- [x] **Step 5: Verify and commit**

Run: `npx vitest run src/components/media-library src/components/ai-videos/VideoLightbox.test.tsx`

Expected: PASS.

```bash
git add src/components/media-library src/components/ai-images/ImageLightbox.tsx src/components/ai-videos/VideoLightbox.tsx
git commit -m "feat: add unified media detail viewer"
```

### Task 10: Replace notification dropdown with Activity sheet

**Files:**
- Create: `src/lib/activity/types.ts`
- Create: `src/lib/activity/normalize.ts`
- Create: `src/app/api/activity/route.ts`
- Create: tests for activity normalization and route.
- Create: `src/components/dashboard/ActivitySheet.tsx`
- Create: `src/components/dashboard/__tests__/ActivitySheet.test.tsx`
- Modify: `src/components/dashboard/DashboardHeader.tsx`
- Modify or retire presentation in `src/components/notifications/NotificationBell.tsx`

**Interfaces:**
- Produces: one read-only feed composed from existing notifications, the three generation tables, and credit transactions.
- Preserves: notification mark-all/read APIs for rows that originate in `notifications`.

- [x] **Step 1: Define activity normalization tests**

Test completed image/video/voice, failed/refunded generation, credit purchase/refund, and system notification entries; date grouping; target link; unread state only where backed by a notification row; exactly one Notification preferences link; and full-screen mobile focus containment over the bottom navigation.

- [x] **Step 2: Implement authenticated activity query**

Query recent rows in parallel, normalize to `ActivityItem`, merge newest-first, cap at 30, and never read another publisher’s generations or transactions. Return `unreadCount` from notifications.

- [x] **Step 3: Implement the right-side Activity sheet**

Render Today/Earlier groups, media thumbnail/icon, title/message, relative time, contextual action, mark-all-read, and one notification-preferences link. Fetch the aggregate feed when the sheet opens and refresh it every 60 seconds only while the sheet is open and the document is visible; abort on close/unmount. The closed header badge continues to use the existing lightweight notification unread count rather than polling all generation tables. Desktop uses the approved right sheet; at 390 × 844, match `mobile/06-activity.png` as a full-screen overlay with no bottom navigation. Do not reproduce the duplicate Notification preferences row visible in the generated reference.

- [x] **Step 4: Verify and commit**

Run: `npx vitest run src/lib/activity src/app/api/activity src/components/dashboard/__tests__/ActivitySheet.test.tsx src/components/dashboard/__tests__/DashboardHeader.test.tsx`

Expected: PASS.

```bash
git add src/lib/activity src/app/api/activity src/components/dashboard src/components/notifications/NotificationBell.tsx
git commit -m "feat: add unified creator activity sheet"
```

### Task 11: Recompose Settings around Profile, Security, Preferences, and Credits

**Files:**
- Modify: `src/app/dashboard/settings/page.tsx`
- Modify: `src/components/settings/SettingsForm.tsx`
- Modify: `src/components/settings/ProfileTab.tsx`
- Create: `src/components/settings/AccountSecurityTab.tsx`
- Modify: `src/components/settings/PreferencesTab.tsx`
- Add/modify settings tests.

**Interfaces:**
- Preserves: publisher profile fields, avatar API, password reset modal, user preferences, and staff-only integrations.
- Produces: desktop settings side navigation; mobile accessible select/tabs.

- [x] **Step 1: Write settings navigation and profile tests**

Test URL-driven section selection, Profile default, staff-only Integrations visibility, avatar upload/remove, timezone choice, profile save payload, account security visibility for email identities, and success/error feedback.

- [x] **Step 2: Replace top tab strip with side navigation**

Use values `profile`, `security`, `preferences`, `credits`, plus `integrations` for staff. Keep query-string deep links; accept legacy `tab=billing` by mapping it to `credits`. Desktop uses the side navigation; at 390 × 844, match `mobile/07-settings-profile.png` with an accessible full-width section selector, compact secondary section links, stacked labelled fields, Save above the safe-area rung, and More selected in bottom navigation.

- [x] **Step 3: Flatten Profile presentation without changing writes**

Reuse `ProfileTab` state and avatar API, but match the mock’s single content column, inline fields, and save feedback. Keep phone/interests fields only if product still needs them; place them below the mock’s primary fields instead of deleting stored capabilities.

- [x] **Step 4: Extract Account & Security**

Move password controls from Profile into the new section. Show email/provider identity truth from Supabase; do not add fake session/device management.

- [x] **Step 5: Verify and commit**

Run: `npx vitest run src/components/settings src/app/api/settings`

Expected: PASS.

```bash
git add src/app/dashboard/settings src/components/settings
git commit -m "feat: redesign creator settings"
```

### Task 12: Redesign Plan & Credits with purchase review

**Files:**
- Modify: `src/components/settings/BillingTab.tsx`
- Create: `src/components/settings/CreditPurchaseSheet.tsx`
- Create: `src/components/settings/__tests__/CreditPurchaseSheet.test.tsx`
- Modify: `src/components/settings/AnimatedCreditCounter.tsx`
- Preserve: `src/app/api/checkout/session/route.ts`
- Modify tests around Billing.

**Interfaces:**
- Consumes: `CreditBalanceProvider`, `PRICING_TIERS`, transactions API, existing checkout session route.
- Produces: selected-tier review before redirecting to Stripe.

- [x] **Step 1: Write pricing and review tests**

Test all tiers render from `PRICING_TIERS`, popular tier, balance projection, 100,000-credit ceiling, cancel behavior, confirm request body, checkout error, disabled double-submit, mobile focus trapping, and that the sheet covers the bottom navigation while open.

- [x] **Step 2: Recompose the credits page**

Render live balance, pay-as-you-go label, package row, and recent activity table. Keep amounts derived from constants and transactions. Replace confetti/large glow with the mock’s restrained success banner and reduced-motion-safe counter update.

- [x] **Step 3: Add review sheet before Stripe**

Selecting a package opens `CreditPurchaseSheet`; only confirm calls `/api/checkout/session`. Show current balance, projected balance, per-credit price, one-time-purchase note, and the exact button amount. At 390 × 844, match `mobile/08-credits-review.png`: a solid modal bottom sheet over a restrained backdrop, top handle/close, confirm/cancel controls, focus trap, and no visible global bottom navigation while open. Values always come from `PRICING_TIERS` and live balance, not the pixels in the reference.

- [x] **Step 4: Handle Stripe return and realtime success**

Continue using the live provider as source of truth. On `success=true`, refresh transactions and show “credits added” only after a positive balance delta. On `cancelled=true`, show the existing no-charge message.

- [x] **Step 5: Verify and commit**

Run: `npx vitest run src/components/settings src/app/api/checkout/session src/app/api/credits/transactions`

Expected: PASS.

```bash
git add src/components/settings
git commit -m "feat: redesign credits and purchase review"
```

### Task 13: Redesign Help without duplicating product facts

**Files:**
- Modify: `src/lib/help/faq-entries.ts`
- Modify: `src/lib/help/__tests__/faq-entries.test.ts`
- Rewrite presentation: `src/app/dashboard/help/page.tsx`
- Modify: `src/components/help/FAQChatWidget.tsx`
- Create: `src/components/help/HelpSearch.tsx`
- Create: `src/components/help/__tests__/HelpSearch.test.tsx`

**Interfaces:**
- Consumes: `FAQ_ENTRIES`, knowledge-fact renderers, Help Assistant endpoint.
- Produces: searchable help rows and topic groups without copying model/price/cost facts.

- [x] **Step 1: Add stable topic metadata to FAQ entries**

```ts
export type HelpTopic = 'images' | 'videos' | 'voice' | 'library' | 'credits' | 'security'
export interface FaqEntry {
  id: string
  topic: HelpTopic
  question: string
  answer: string
  bullets?: string[]
  popular?: boolean
}
```

Keep every volatile fact in existing renderers.

- [x] **Step 2: Write search and topic tests**

Test question/answer/bullet matching, no-results state, popular ordering, topic links, keyboard navigation, and that rendered prices/model names still equal the canonical constants.

- [x] **Step 3: Implement mock-aligned Help page**

Build search, operational-status link, popular rows, two-column topic list, contact support, and external system status. Keep the Help Assistant as an optional floating action and restyle it to semantic flat surfaces; retain mobile rung utilities.

- [x] **Step 4: Verify and commit**

Run: `npx vitest run src/lib/help src/components/help`

Expected: PASS.

```bash
git add src/lib/help src/app/dashboard/help src/components/help
git commit -m "feat: redesign creator help"
```

### Task 14: Consolidate essential states and run full verification

**Files:**
- Create: `src/components/shared/CreatorEmptyState.tsx`
- Create: `src/components/shared/GenerationStatePanel.tsx`
- Create: tests for both.
- Modify consumers in Image, Video, Voice, Library, and Credits.
- Modify: `docs/product/consumer-ui-redesign-spec.md` only if implementation discoveries require a factual correction.

**Interfaces:**
- Produces: shared, semantic loading/empty/no-result/ready/failed/low-credit states.
- Preserves: per-model credit cost and real refund fields; never asserts a refund from status alone.

- [x] **Step 1: Write state truth-table tests**

```ts
expect(stateFor({ status: 'failed', creditsCharged: 10, creditsRefunded: true }).message)
  .toContain('10 credits were refunded')
expect(stateFor({ status: 'failed', creditsCharged: 10, creditsRefunded: false }).message)
  .toContain('could not be returned automatically')
expect(stateFor({ status: 'processing' }).action).toBe('cancel')
```

- [x] **Step 2: Implement shared states and replace duplicated dead ends**

Use the six states from the mockup board. Empty and no-result states always provide a next action. Low-credit state receives `required` and `balance` from real API/context values; it links to Settings → Credits and offers adjustment where the studio supports it.

- [ ] **Step 3: Run focused suites by subsystem**

Run:

```bash
npx vitest run src/components/dashboard src/components/auth src/components/onboarding
npx vitest run src/components/ai-images src/components/ai-videos src/components/ai-voice
npx vitest run src/components/media-library src/lib/media-library src/app/api/media-library
npx vitest run src/components/settings src/lib/activity src/app/api/activity src/lib/help src/components/help
```

Expected: all PASS with no hanging watch process because every command uses `vitest run`.

- [ ] **Step 4: Run type, lint guard, and production build checks**

Run:

```bash
npx tsc --noEmit
npm run lint:rpc-guard
npm run build
```

Expected: exit 0. If `prebuild` cannot fetch the private manifest, record that external dependency separately and run `npx next build` only after confirming the checked-in manifest path is current.

- [ ] **Step 5: Perform responsive and accessibility browser verification**

Start `npm run dev` and verify authenticated fixtures at 320, 390, 768, 1024, 1440, and 2560 pixels. At exactly 390 × 844, capture Home, onboarding, Image Studio, Library, image detail, Activity, Settings/Profile, and Credits/review; compare each capture side-by-side with the matching `mobile/01` through `mobile/08` reference. Verify hierarchy, spacing, control placement, content density, and when bottom navigation is visible. Then capture Video/Voice detail, Credits success, Help, and each essential state. Check keyboard-only operation, focus return, Escape, tab order, no horizontal overflow, bottom-nav clearance, reduced motion, colour-independent selected states, and production copy/data instead of generated-image artifacts.

- [ ] **Step 6: Run a behavior smoke test against production contracts**

With a test account: generate one image, video, and voiceover; confirm live credits decrement; open all three in Library; favourite and rename; reuse each; force one safe failed generation and confirm refund copy matches the transaction; launch then cancel Stripe checkout; sign out/in; confirm existing bookmarks still open.

- [ ] **Step 7: Final review and commit**

Run `git diff --check` and inspect `git diff --stat`. Confirm no changes under publish gates, agent runtime, provider clients, deduct/refund RPCs, or workspace authorization.

```bash
git add src/components/shared docs/product/consumer-ui-redesign-spec.md
git commit -m "test: verify consumer ui redesign states"
```

---

## Rollout Order

1. Apply `20260830_creator_onboarding.sql`; verify existing publishers are backfilled and a newly created test publisher remains incomplete.
2. Apply `20260830_media_asset_metadata.sql`; verify RLS with two test publishers before app deployment.
3. Build and deploy the complete redesign to a Vercel preview environment. Run the browser matrix and smoke test there against a non-production Supabase/Stripe test configuration.
4. Merge and deploy the complete route-compatible redesign only after preview approval. Mission Control and client workspaces remain outside the changed consumer shell.
5. Keep legacy route URLs and the previous production deployment available for one release window; remove dead presentation code only after analytics and support confirm no rollback is needed.

## Rollback

- Use Vercel deployment rollback to restore the previous application bundle. The additive database changes remain in place and are backwards-compatible with that bundle.
- Do not drop onboarding columns or `media_asset_metadata` during rollback; they contain user state and are backwards-compatible.
- Existing generation, credit, checkout, notification, and profile APIs remain callable throughout rollout.
- If onboarding gating misbehaves, disable only the dashboard redirect; never bulk-mark users complete from application code.

## Self-Review Checklist

- [ ] All 18 desktop and eight mobile mockups map to at least one task.
- [ ] No task requires a new generation, credit, refund, auth, or publish implementation.
- [ ] New files have one responsibility and existing behavior is extended before new abstractions are introduced.
- [ ] Gallery-led mobile behavior is defined at 390 × 844 and reflows at 320 and 768 pixels.
- [ ] Original media asset export is explicit and screenshot cropping is forbidden.
- [ ] Voice timing limitation is handled truthfully.
- [ ] Existing users do not enter onboarding after migration.
- [ ] Library metadata mutation verifies generation ownership before upsert.
- [ ] Full verification includes the previously documented worktree/scroll/mobile-shell failure classes.
