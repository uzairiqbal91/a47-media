# Task 2 — Usage tab and Credits split

## Result

Added a dedicated Usage tab for credit activity. Credits now contains only balance, packages, checkout, and Stripe return handling. The legacy `tab=billing` URL remains an alias for Credits.

## RED evidence

Before production edits, ran:

```bash
npx vitest run src/components/settings/__tests__/SettingsForm.test.tsx src/components/settings/__tests__/UsageTab.test.tsx src/components/settings/__tests__/BillingTab.test.tsx
```

The run failed as intended:

- `UsageTab.test.tsx` could not resolve `../UsageTab` because the module did not exist.
- SettingsForm could neither select nor render Usage.
- BillingTab still requested `/api/credits/transactions?limit=20` on mount.

The Stripe-oriented Billing tests also failed after their transaction setup was removed, confirming that the old transaction request still owned the first mocked response.

## GREEN evidence

After moving the transaction state, fetch, retry, date/amount formatting, and rows to `UsageTab`, ran:

```bash
npx vitest run src/components/settings/__tests__/SettingsForm.test.tsx src/components/settings/__tests__/UsageTab.test.tsx src/components/settings/__tests__/BillingTab.test.tsx src/lib/activity
```

Passed: 4 files, 22 tests.

Also ran:

```bash
npx vitest run src/lib/help/__tests__/faq-entries.test.ts
```

Passed: 1 file, 25 tests.

## Files changed

- `src/components/settings/UsageTab.tsx` — new transaction activity owner.
- `src/components/settings/BillingTab.tsx` — removed all activity fetching and rendering; checkout behavior remains.
- `src/components/settings/SettingsForm.tsx` — added `usage` routing, selector item, icon, and required description.
- Settings tests — cover Usage route/content, transaction empty/error/retry/tone behavior, and no Billing transaction fetch.
- `src/lib/activity/normalize.ts` and test — credit activity now links to Usage.
- `src/lib/help/faq-entries.ts` and test — working-tree-only, targeted updates to the generation-failure and credits-and-refunds entries point to Usage.

## Self-review

- `tab=billing` still resolves to Credits; Stripe/API contracts and success/cancel replacement URLs were not changed.
- Billing performs no credit-transaction request on mount; Usage makes the sole `/api/credits/transactions?limit=20` request.
- Positive and negative transaction amounts retain `text-primary` and `text-destructive` respectively.
- No generic hook was introduced; the existing transaction logic was moved intact.

## Concerns

- The two FAQ files already contain user-owned uncommitted edits, including the `action` type required by the targeted action changes. To avoid staging unrelated Help work, their Task 2 hunks are intentionally left uncommitted.
- `npx tsc --noEmit` is currently blocked by existing errors in `.next/dev/types/app/api/activity/route.ts`, `src/components/settings/__tests__/SettingsDialog.test.tsx`, and `src/workflows/__tests__/agent-turn.test.ts`; no error references Task 2 files.
