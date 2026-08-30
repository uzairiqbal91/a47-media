# Task 3 — Safe first-run onboarding persistence

## Implementation

- Added `creator_onboarding_completed_at` and `preferred_creation_mode` to `publishers`, updated generated database types, and added a migration assertion block.
- Added `CreatorMode`, onboarding draft types, server-side mode validation, and `POST /api/onboarding/complete`.
- Added the standalone `/onboarding` page and two-step Image/Video/Voice UI. It has no dashboard navigation, persists a ten-minute prefill envelope, calls completion, then routes to the selected studio. Skip posts `null` and returns Home.
- Extended the existing authenticated dashboard layout without removing its providers, shell, guard, toaster, or mobile navigation. It now redirects incomplete publishers to `/onboarding` and throws after logging a publisher-read failure.

## Migration invariants

1. The migration only adds nullable columns; it does not set a non-null default for `creator_onboarding_completed_at`.
2. It backfills every publisher present at migration time with `now()`.
3. The SQL assertion aborts if any existing publisher remains incomplete or if the completion column gains a default.
4. Future signup-trigger publisher rows therefore start with `creator_onboarding_completed_at = NULL` and enter onboarding.
5. `preferred_creation_mode` is constrained to `image`, `video`, `voice`, or `NULL`.

## Security and completion contract

- The route obtains the authenticated user from the server session and every publisher read/write includes `.eq('id', user.id)`.
- Invalid modes are rejected with 400; unauthenticated requests receive 401.
- First completion updates only an incomplete self row by also filtering `creator_onboarding_completed_at IS NULL`, so a concurrent completion cannot overwrite the timestamp.
- `null` is accepted only for a first-run skip. A completed creator can later set Image, Video, or Voice without clearing or replacing the completion timestamp.
- A publisher read failure in the dashboard is logged and thrown into the error boundary path; it is never treated as onboarding completion.

## TDD evidence

### RED

Command:

```bash
npx vitest run src/app/api/onboarding/complete/route.test.ts src/components/onboarding/__tests__/CreatorOnboarding.test.tsx
```

Result: exit 1. Both suites failed at module resolution because the intended production modules did not exist:

- `Failed to resolve import "./route"` from `src/app/api/onboarding/complete/route.test.ts`
- `Failed to resolve import "../CreatorOnboarding"` from `src/components/onboarding/__tests__/CreatorOnboarding.test.tsx`

### GREEN

Command:

```bash
npx vitest run src/app/api/onboarding/complete/route.test.ts src/components/onboarding/__tests__/CreatorOnboarding.test.tsx
```

Final result: exit 0 — 2 test files passed, 9 tests passed.

Focused coverage verifies valid Image and skip completion, invalid mode rejection, unauthenticated rejection, later non-null preference changes, later skip rejection, Step 1 → Step 2 mode flow, no navigation landmark, skip routing, and draft/studio handoff.

## Files

- `supabase/migrations/20260830_creator_onboarding.sql`
- `src/types/database.ts`
- `src/lib/onboarding/creator-onboarding.ts`
- `src/app/api/onboarding/complete/route.ts`
- `src/app/api/onboarding/complete/route.test.ts`
- `src/app/onboarding/page.tsx`
- `src/components/onboarding/CreatorOnboarding.tsx`
- `src/components/onboarding/__tests__/CreatorOnboarding.test.tsx`
- `src/app/dashboard/layout.tsx`

## Self-review

- Confirmed the dashboard providers, shell, route guard, toaster, and mobile tab bar remain mounted for completed users.
- Confirmed onboarding is a separate route and does not mount dashboard navigation.
- Reviewed the supplied `mobile/02-onboarding-mode.png` and matched its standalone header, progress treatment, full-width selection rows, primary action, and skip action with existing semantic design tokens.
- `git diff --check` passed.

## Verification concern

`npx tsc --noEmit --pretty false` remains red due to a pre-existing type error in `src/workflows/__tests__/agent-turn.test.ts:335` involving an incompatible mocked `ModelMessage` tool result. It is outside Task 3; focused onboarding tests pass.

## Commit

`feat: add creator first-run onboarding`
