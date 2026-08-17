# Task 4 report: shared dashboard landing route

## RED / baseline

Added `DashboardRouteGuard` coverage for the two required route-guard contracts:

- An unknown locked route redirects to `DEFAULT_DASHBOARD_ROUTE`.
- `/dashboard/library` is allowed for a locked user and does not redirect.

The baseline test was already green for the behavioral contracts because the current fallback string matched the current constant and Task 1 had already allowlisted Library. The test therefore pins those behaviors to the exported constant before the refactor.

## GREEN

Replaced generic dashboard landing fallbacks with `DEFAULT_DASHBOARD_ROUTE` in:

- dashboard home redirect
- password login success
- signup success
- OAuth callback default and unsafe-`next` fallback
- client dashboard route guard

The existing sidebar logo already consumed `DEFAULT_DASHBOARD_ROUTE`. Video-specific links were not changed.

Focused verification:

```text
npx vitest run src/components/dashboard src/app/auth src/lib/constants
4 files passed, 14 tests passed
```

`git diff --check` also passed.
