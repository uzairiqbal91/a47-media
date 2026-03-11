---
status: pending
priority: p3
issue_id: "215"
tags: [code-review, simplicity, yagni]
---

## Problem Statement

BillingTab has ~78 lines of non-functional UI: a Payment Methods section with `alert()` on "Add Card", an Invoices section showing "coming soon", and a Usage History tab that duplicates Transaction History with a second API call. These are YAGNI violations that add dead weight to the component.

## Findings

- **Payment Methods section** (~23 lines): Renders a card with an "Add Card" button that calls `alert()`. No payment integration exists.
- **Invoices section** (~15 lines): Renders a placeholder with "coming soon" text. No invoice backend exists.
- **Usage History tab** (~40 lines): Fetches usage data separately on mount, but displays nearly identical information to Transaction History. This duplicates the API call and UI.

## Proposed Solutions

1. Remove the Payment Methods section entirely (23 lines).
2. Remove the Invoices section entirely (15 lines).
3. Remove the Usage History tab and its associated fetch/state logic (40 lines).
4. Transaction History already shows credit deductions visually and covers the use case.

## Technical Details

### Files

- `src/components/settings/BillingTab.tsx`

### Scope

Pure deletion of dead/placeholder UI code. No new functionality needed.

## Acceptance Criteria

- [ ] BillingTab shows only: Credit Balance, Pricing Grid, Transaction History.
- [ ] No `alert()` calls remain in the component.
- [ ] No "coming soon" placeholder text remains.
- [ ] Only one API call for transaction data on mount (no separate usage fetch).
