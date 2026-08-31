# Settings Modal Redesign

## Goal

Replace the creator Settings full-page experience with a route-aware modal that preserves and dims the current dashboard screen, simplifies Profile, and separates credit activity from credit purchasing.

## Scope

- Keep `/dashboard/settings` as the canonical, bookmarkable Settings URL.
- Open Settings over the current dashboard screen during in-app navigation.
- Use a centered, bounded two-column dialog on desktop.
- Use a full-screen modal overlay on mobile and tablet.
- Retain Profile, Security, and Credits; add Usage.
- Limit Profile to display name, email, and bio.
- Keep credit balance, packages, Stripe checkout, and purchase feedback in Credits.
- Move credit transaction activity into Usage.

No database, credit deduction/refund, checkout API, authentication, or publisher schema changes are included.

## Routing and Modal Behavior

The dashboard layout will render a parallel modal route. In-app navigation to `/dashboard/settings` will be intercepted so the existing dashboard page remains mounted beneath the dialog. A parallel-route default will render nothing when no modal is active.

The canonical `/dashboard/settings` page remains available for direct links, refreshes, bookmarks, and Stripe returns. It will render the same settings modal shell over the dashboard background and use `/dashboard` as its safe close destination. An intercepted modal closes to the previously visible in-app dashboard route.

The existing Radix Dialog wrapper supplies modal semantics, focus trapping, Escape dismissal, background inerting, and overlay behavior. The dialog will expose an accessible title and description. Closing by Escape, close button, or backdrop returns focus to the opener when one remains mounted.

The credit purchase review sheet remains nested above Settings. Its existing z-index and focus behavior stay unchanged.

## Responsive Layout

At desktop widths, Settings uses a centered surface constrained by viewport width and height. The section navigation occupies a fixed left column. The active section occupies a right column with its own vertical scrolling so navigation and close controls remain available.

On mobile and tablet, the modal fills the viewport and respects safe-area insets. The left navigation becomes the existing accessible section selector. The content area scrolls independently, and the dashboard mobile navigation remains behind the inert overlay.

The visual language continues to use creator semantic tokens: light neutral surfaces, orange accent, compact spacing, soft radii, hairline borders, and restrained elevation.

## Settings Sections

### Profile

Profile contains exactly:

- Display name: editable.
- Email: visible and disabled because authentication owns it.
- Bio: editable.

Saving updates only `name`, `bio`, and `updated_at` on the existing publisher row. Avatar upload/removal, avatar colour, timezone, phone number, and interests are removed from this surface. Existing stored values and APIs are not deleted.

### Security

Security retains its current account identity and password behavior without functional changes.

### Credits

Credits retains:

- Live credit balance.
- Credit packages.
- Purchase review sheet.
- Stripe checkout initiation.
- Successful-purchase balance feedback.
- Cancelled-purchase feedback.

Legacy `tab=billing` URLs continue resolving to Credits so existing entry points and Stripe returns remain compatible.

### Usage

Usage owns the existing credit transaction request and activity presentation:

- Loading state.
- Empty state.
- Retryable network and API error state.
- Transaction description, date, amount, and resulting balance.

It reuses `/api/credits/transactions` unchanged. Credit-related activity links should point to `?tab=usage`; purchase prompts continue pointing to Credits.

## Error Handling

- Profile preserves the existing success and failure feedback for saves.
- Usage preserves the existing retry action and does not affect purchasing when history fails.
- Credits preserves current checkout, ceiling, success, and cancellation behavior.
- Direct settings navigation always has a deterministic close destination at `/dashboard`.

## Testing

Implementation follows test-driven development:

- Modal shell: accessible dialog title, full-screen mobile class contract, desktop constrained layout, Escape/backdrop/close behavior, and safe navigation fallback.
- Settings navigation: Usage is selectable and URL-driven; unknown tabs fall back to Profile; legacy Billing resolves to Credits.
- Profile: only display name, email, and bio are rendered; saving persists only name and bio.
- Credits: package and Stripe behavior remain; it no longer loads or renders transaction history.
- Usage: loading, empty, error/retry, positive activity, and negative activity states.
- Existing navigation and checkout tests remain green.

## Constraints

- Reuse the existing Radix Dialog and Sheet primitives.
- Add no UI, animation, form, or state-management dependency.
- Preserve existing uncommitted dashboard-shell work and make only surgical layout edits.
- Do not remove the avatar API or stored profile columns as part of this UI change.
- Do not change credit charging, refunding, package, or Stripe contracts.
