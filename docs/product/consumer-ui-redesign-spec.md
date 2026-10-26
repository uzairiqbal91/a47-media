# Consumer UI Redesign Specification

**Desktop source mockups:** Git commit `958a01b8f`, under `ui-redesign-mockups/`.

**Approved mobile direction:** The same commit, under `ui-redesign-mockups/mobile/`.

Recover the reference images outside the application checkout with `git archive 958a01b8f ui-redesign-mockups | tar -x -C /path/to/reference-folder`.

Before rewriting Git history, preserve this snapshot and update these commit references.

**Scope:** The self-serve creator experience: authentication, first-run onboarding, Home, Create, Library, account settings, credits, and help. Mission Control, client workspaces, Story Studio, Reels, and publishing workflows retain their current information architecture.

## Design authority

The mockups are authoritative for the creator product's information architecture, spatial hierarchy, interaction patterns, visual language, and visible product copy. They replace the former editorial product styling. Product truth, accessibility, and existing behavioral contracts override image-generation artifacts when necessary.

Where the two conflict:

- The mockups intentionally replace the self-serve desktop dark hover rail with a light, labelled three-item rail: Home, Create, Library.
- The desktop creator shell has no top app bar. Its fixed left rail contains the A47 mark, a collapse control, Home/Create/Library, and the credits/account controls. Staff see Mission Control as a fourth primary row. The rail collapses to an accessible icon-only state and remembers that preference in the current browser.
- The approved gallery-led mobile direction is authoritative at a 390 × 844 reference viewport. It uses Home, Create, Library, and More as the four persistent destinations.
- Generated mobile mockups govern composition and interaction hierarchy, but image-generation artifacts do not override product truth. Exact copy, prices, credit balances, status/refund data, and accessibility come from this spec and production constants.
- Creator product UI uses Inter by default. Newsreader is reserved for isolated editorial display moments that are visibly present in the approved mockups.
- Implement the mockups' light neutral surfaces, orange accent, compact spacing, soft radii, hairline borders, and restrained elevation through product-scoped semantic tokens.
- Marketing retains its existing editorial implementation. Mission Control and workspace surfaces remain outside this initial visual cutover.

## Mockup inventory

| Mockup | Screen/state | Required behavior |
|---|---|---|
| `exec-499e871e-a208-43b6-9b9b-3d2b98a1dc02.png` | Sign in | Image mosaic brand panel, Google and email sign-in, password reveal, password recovery, help link. |
| `exec-e2971b33-b020-46fa-b60b-86a29bed3b05.png` | Create account | Matching mosaic, historical 30-credit promise (retired), Google and email sign-up, terms/privacy links. |
| `exec-8fa3a3ac-eb43-4dc1-aaad-159f9dcd889d.png` | Onboarding 1 of 2 | Choose Image, Video, or Voice; show the canonical new-account credit allocation; allow skip; continue to the selected studio. |
| `exec-5534cfb4-cd32-4d23-ab7d-50e9c5dde1f4.png` | Onboarding 2 of 2 | For Image, capture prompt and prompt suggestions; persist completion before entering the studio. Reference media is collected only through the existing studio upload flow, not onboarding. Video and Voice use equivalent mode-specific fields rather than an image-only form. |
| `exec-5b3c5b88-7f3d-4cb6-8840-8e79ec4343d8.png` | Home | Searchable inspiration masonry, For you/Trending/New tabs, media-type quick composer, hero idea action. |
| `exec-409391f0-cf7e-4302-866a-bebae05b9ff6.png` | Home + Activity (retired) | Historical reference only; the creator shell no longer exposes Activity. |
| `exec-9008a89c-6d30-4dcb-a672-9b5b154eabdf.png` | Home + variation | “Make something like this” opens a centered split modal with a dimmed gallery, source preview on the left, rounded controls on the right, and an action into the selected studio. |
| `exec-8488d880-caf7-4496-b87a-51ce59d674c6.png` | Image studio | Shared Image/Video/Voice mode switch, left creation controls, right results area, sort/view controls, batch generation, hover actions. |
| `exec-3b9828b1-bb59-4565-98a2-5e8e0bae161f.png` | Library | Mixed-media masonry, All/Images/Videos/Voice/Favourites filters, search, sorting, select mode, grouped dates. |
| `exec-fedbbd8b-b653-49f3-ae82-e4a763419a70.png` | Image detail | Large image viewer plus right metadata/action panel, previous/next, rename, favourite, download, reuse, prompt, details, delete. |
| `exec-3bcee2ca-7e5a-4496-bf03-632dde4679ba.png` | Video detail | Video player plus the same detail panel; variation, prompt reuse, and reference actions. |
| `exec-c02b6614-507e-4228-9840-ebf3e51b437b.png` | Voice detail | Audio waveform/player, script, voice selector, download, edit/reuse actions, details, delete. Exact sentence timestamps are not represented by the current TTS provider and must not be fabricated; phase one uses the real script and whole-track progress. |
| `exec-c4d65d88-d17b-46bd-88dc-b1ca7d923f7c.png` | Settings/Profile | Settings side navigation, avatar upload/remove, display name, email, timezone, bio, save feedback. |
| `exec-f9906a39-414e-4cc9-a845-6b892deafa23.png` | Settings/Plan & Credits | Live balance, package selection, recent credit activity, buy action. |
| `exec-95d25819-5519-49d0-a3a8-873f229a59e2.png` | Purchase review | Selected package review in a right sheet; balance projection; confirm launches existing Stripe checkout. |
| `exec-27d9ea2b-172d-42a8-9106-205dcd6b4574.png` | Purchase success | Realtime balance increase, success banner, refreshed transactions, start-creating action. |
| `exec-413ca3c4-1c4c-4d86-aeb1-0b94551fce10.png` | Help & support | Search, task shortcuts, popular guides, topic groups, contextual product links, and contact support. Third-party provider status is not presented as A47 system status. |
| `exec-d647c6da-14c4-4eb5-b0e0-cdc7eb3a6952.png` | Essential states | Generating, empty library, no results, ready, failed/refunded, and insufficient-credit states shared across Image, Video, Voice, Library, and Credits. |

## Approved mobile mockup inventory

| Mockup | Screen/state | Required mobile behavior |
|---|---|---|
| `mobile/01-home-gallery-led.png` | Home | Gallery-led two-column inspiration masonry, compact header, sticky creation composer above the four-item bottom navigation. |
| `mobile/02-onboarding-mode.png` | Onboarding step 1 | Standalone screen with no bottom navigation, progress, three full-width mode choices, Continue, and Skip. Step 2 reuses the same shell with mode-specific fields. |
| `mobile/03-image-studio.png` | Image Studio | Results-first masonry, horizontal Image/Video/Voice switch, compact results controls, and a sticky Create images action that opens the existing creation sheet. |
| `mobile/04-library.png` | Library | Search, horizontally scrollable type filters, compact sort/filter controls, two-column mixed-media masonry, and Library-selected bottom navigation. |
| `mobile/05-image-detail.png` | Media detail | Full-screen drill-in with no global bottom navigation, large media viewer, touch actions, and a solid detail panel. Video and Voice use the same frame with truthful type-specific viewers. |
| `mobile/06-activity.png` | Activity (retired) | Historical reference only; mobile no longer exposes Activity or notification preferences. |
| `mobile/07-settings-profile.png` | Settings/Profile | Mobile section selector, stacked labelled form, sticky-safe Save action, and More-selected bottom navigation. |
| `mobile/08-credits-review.png` | Purchase review | Solid bottom sheet over Credits, dimmed background, truthful package/balance projection, confirm/cancel actions, and hidden global navigation while open. |

## Target information architecture

### Primary navigation

- Home → `/dashboard`
- Create → `/dashboard/ai-images`, `/dashboard/ai-videos`, and `/dashboard/ai-voice` as one active section; `/dashboard/create` redirects to Image.
- Library → `/dashboard/library`

Settings and Help & docs stay in the desktop account menu and remain available from the mobile More sheet. Staff see Mission Control beneath Library in the desktop rail and retain it in the mobile More sheet.

### Desktop shell contract

- At `lg` and wider, the left rail remains fixed while route content scrolls. The main content inset follows the expanded or collapsed rail width.
- The A47 mark and collapse control share the expanded rail header. Collapsed mode hides the mark, centers the expand control, and keeps the same destinations as icons with hover/focus tooltips.
- The rail uses spacing and hover states instead of horizontal separators between its header, navigation, and footer rows. The existing orange active-row treatment remains unchanged.
- The footer has exactly two rows: the live credit balance as a full-width billing link, then the profile avatar and display name as the account-menu trigger. Collapsed mode reduces both rows to accessible icons with tooltips or labels.
- The avatar menu matches the expanded rail width and contains Settings and Help & docs, followed by one separator and Log out. Profile and Mission Control are not duplicated there.
- Creator notification entry points are removed from desktop and mobile UI. The underlying Activity APIs remain available but are not surfaced by the creator shell.
- Below `lg`, the existing compact mobile header and four-item bottom navigation remain authoritative; desktop collapse state does not affect them.

### Mobile interaction contract

- The reference composition is 390 × 844; implementation must also reflow without horizontal scrolling at 320 and 768 pixels.
- Home, Create, Library, and top-level Settings retain the bottom navigation. Onboarding, media detail, and an open purchase-review sheet hide it to preserve focus and space.
- Home keeps the inspiration gallery dominant. The composer is pinned above the bottom navigation and must include the existing safe-area/bottom-rung clearance.
- Image Studio is results-first. `Create images` opens the existing mobile `CreationSheet`; the desktop control pane must not remain mounted invisibly behind it.
- Library type filters scroll horizontally on one line. Selection, search, sort, and filter controls cannot overlap the masonry or bottom navigation.
- Media detail is a full-screen route/dialog state with back navigation and focus return, not a desktop side panel squeezed into the viewport.
- Settings uses an accessible section selector plus compact secondary links. Credits review is a modal bottom sheet and traps focus until confirm, cancel, or close.

### First-run routing

New publishers have `creator_onboarding_completed_at = NULL`. Existing publishers are backfilled as completed during migration. Authenticated dashboard entry redirects incomplete publishers to `/onboarding`. Completion accepts a chosen mode or `null`; a chosen mode routes to that studio with a one-use client-side prefill, while `null` records an explicit skip and routes Home.

### Inspiration source

The inspiration feed is a curated, versioned product catalog, not another publisher’s private generations. Each entry has a type, prompt, title, publication state, ranking metadata, and a production-owned local preview asset. Visible placeholder blocks are not acceptable for the finished Home experience. Flattened mockup screenshots must not be cropped into production assets.

Local image assets and video posters should match each card's intended subject, crop, palette, and density. The catalog IDs remain stable so richer or animated media can be substituted without changing the gallery UI.

## Data contracts

### Creator onboarding

Add to `publishers`:

- `creator_onboarding_completed_at timestamptz NULL`
- `preferred_creation_mode text NULL CHECK (preferred_creation_mode IN ('image', 'video', 'voice'))`

Backfill existing rows with the migration timestamp. New rows retain `NULL` until completion.

### Library metadata

Generation tables remain the source of truth for media status, URLs, prompts, costs, and refunds. Add `media_asset_metadata` only for cross-media UI metadata:

- `publisher_id uuid NOT NULL`
- `media_type text NOT NULL CHECK (media_type IN ('image', 'video', 'voice'))`
- `generation_id uuid NOT NULL`
- `display_name text NULL CHECK (char_length(display_name) <= 120)`
- `is_favorite boolean NOT NULL DEFAULT false`
- timestamps and unique `(publisher_id, media_type, generation_id)`

The API verifies that the generation belongs to the authenticated publisher before upserting metadata. RLS limits metadata reads/writes to `publisher_id = auth.uid()`.

### Normalized library item

```ts
export type MediaType = 'image' | 'video' | 'voice'
export type MediaStatus = 'pending' | 'processing' | 'downloading' | 'completed' | 'failed' | 'cancelled'

export interface MediaLibraryItem {
  key: `${MediaType}:${string}`
  id: string
  type: MediaType
  title: string
  prompt: string
  status: MediaStatus
  previewUrl: string | null
  playbackUrl: string | null
  durationSec: number | null
  createdAt: string
  completedAt: string | null
  isFavorite: boolean
  creditsCharged: number | null
  creditsRefunded: boolean | null
  errorMessage: string | null
  sourceUrl: string | null
  model: string
  options: Record<string, unknown>
}
```

## Reuse map

| Target | Existing implementation to extend |
|---|---|
| Auth | `src/components/auth/AuthLayout.tsx`, existing login/sign-up handlers and Supabase callback. |
| Shell | `DashboardNav`, `DashboardHeader`, `MobileTabBar`, `nav-items.ts`, route guard tests. |
| Credits | `CreditBalanceProvider`, `BillingTab`, `PRICING_TIERS`, checkout session route, transaction route. |
| Create | Existing Image/Video/Voice pages, forms, APIs, polling, refund handling, and mobile `CreationSheet`. |
| Library | `MediaLibrary`, `ImageCard`, `VideoCard`, `VoiceHistoryList`, type-specific delete endpoints. |
| Detail | `ImageLightbox`, `VideoLightbox`, existing download/refine/retry helpers. |
| Activity infrastructure | Existing Notifications GET/read APIs remain intact but have no creator-shell entry point. |
| Help | `/dashboard/help` compatibility redirect to `https://docs.a47media.com/`; public articles live in `a47media-docs-public`. |
| Profile | `ProfileTab`, avatar API, publisher fields, password modal. |

## Non-goals

- No changes to generation providers, credit deduction/refund rules, publish gates, client workspaces, or the durable agent runtime.
- No public feed built from other publishers’ generated media.
- No fabricated word- or sentence-level voice alignment.
- No new animation, icon, form, or state-management dependency.
- No removal of legacy creator routes; existing bookmarks continue to work.

## Acceptance matrix

- Desktop visual checks at 1024, 1440, and 2560 pixels.
- Mobile visual checks at 320, 390, and 768 pixels using the approved gallery-led references, existing bottom-navigation, and safe-area utilities.
- At 390 × 844, compare implementation captures directly against all eight mobile references for hierarchy, spacing, control placement, navigation visibility, and content density. Production copy/data overrides any generated-image text artifact.
- Keyboard traversal, visible focus, Escape-to-close, focus trapping/return for every sheet/dialog.
- Screen-reader labels for media cards, player controls, icon buttons, selected states, and credit amounts.
- Empty, loading, no-result, ready, failed/refunded, low-credit, and network-error states are deterministic and tested.
- Existing generation, credit, checkout, refund, auth, and notification APIs retain their contracts unless the plan explicitly adds a backwards-compatible read endpoint.
