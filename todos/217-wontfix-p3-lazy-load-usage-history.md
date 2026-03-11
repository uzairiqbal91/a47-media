---
status: pending
priority: p3
issue_id: "217"
tags: [code-review, performance]
---

## Problem Statement

BillingTab fetches both transactions and usage data on mount, but the Usage History tab is not initially visible. This wastes an API call for data the user may never view.

**Note:** This issue is moot if issue #215 (remove Usage History tab entirely) is accepted.

## Findings

- On component mount, BillingTab fires two separate API calls: one for transactions and one for usage history.
- The Usage History tab is hidden behind a tab switch and not visible by default.
- The usage data fetch is wasted if the user never clicks the Usage History tab.

## Proposed Solutions

1. Defer the usage data fetch until the user clicks the "Usage History" tab.
2. Use a `useEffect` with `activeSection` as a dependency to trigger the fetch only when the tab becomes active.

## Technical Details

### Files

- `src/components/settings/BillingTab.tsx`

### Implementation

Move the usage fetch into a `useEffect` that depends on the active tab state. Only call the usage API when `activeSection === 'usage'` (or equivalent tab identifier).

## Acceptance Criteria

- [ ] Usage data is only fetched when the user activates the Usage History tab.
- [ ] Transaction data still loads on mount as before.
- [ ] No loading flicker when switching to Usage History tab (show spinner while fetching).
