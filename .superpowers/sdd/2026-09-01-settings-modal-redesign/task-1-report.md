# Task 1 report — Route-aware modal shell

## Implementation

- Added `SettingsDialog`, a shared Radix Dialog shell with a labelled Settings dialog, safe-area padding, full-screen mobile/tablet behavior through `lg`, bounded desktop geometry, and independently scrolling settings content.
- Added `SettingsRouteContent`, which performs the existing authentication and publisher query. It throws `Unable to load publisher settings` when the query errors or returns no publisher.
- Replaced the canonical settings page with the shared route content using `closeMode="dashboard"`.
- Added the `@modal` parallel-route default and the `(.)settings` intercepted route, which uses `closeMode="back"`.
- Added the dashboard `modal` slot after the scroll-container div and before `CreditBalanceProvider` closes. No existing shell classes were changed.

## TDD evidence

### RED — 2026-09-01

Command:

```sh
npx vitest run src/components/settings/__tests__/SettingsDialog.test.tsx
```

Result: failed as expected because `../SettingsDialog` did not exist (`Failed to resolve import "../SettingsDialog"`).

Command:

```sh
npx vitest run __tests__/app/settings-modal-route.test.ts
```

Result: 3 failures as expected: the `@modal` default route was absent, the canonical route lacked `closeMode="dashboard"`, and the dashboard layout lacked `{modal}` after `</main>`.

### GREEN — 2026-09-01

Command:

```sh
npx vitest run src/components/settings/__tests__/SettingsDialog.test.tsx __tests__/app/settings-modal-route.test.ts
```

Result:

```text
Test Files  2 passed (2)
Tests  6 passed (6)
```

Additional checks:

```sh
npx tsc --noEmit
git diff --check
```

Both completed with exit code 0 and no output.

## Task files

- `src/components/settings/SettingsDialog.tsx`
- `src/components/settings/SettingsRouteContent.tsx`
- `src/components/settings/__tests__/SettingsDialog.test.tsx`
- `src/app/dashboard/@modal/default.tsx`
- `src/app/dashboard/@modal/(.)settings/page.tsx`
- `src/app/dashboard/settings/page.tsx`
- `src/app/dashboard/layout.tsx`
- `__tests__/app/settings-modal-route.test.ts`

## Self-review

- Dialog close paths use router APIs only: canonical Settings replaces to `/dashboard`; intercepted Settings goes back.
- The shared loader rejects both publisher-query errors and missing publisher data, so editable settings never render without a publisher.
- The modal node stays outside `<main>` and inside `CreditBalanceProvider`, preserving BillingTab context.
- The known `pl-20`/`pl-24` mismatch and all unrelated dirty files were left untouched.

## Concerns

- Desktop geometry and browser interaction checks are intentionally deferred to the browser-verification task, as required by the Task 1 brief. The component-level and source-level contracts are covered by the six focused tests above.
