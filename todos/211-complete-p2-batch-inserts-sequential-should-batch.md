---
status: pending
priority: p2
issue_id: "211"
tags: [code-review, performance]
---

## Problem Statement

The POST route in `src/app/api/ai-videos/route.ts` inserts N rows sequentially in a `for` loop, resulting in multiple database round-trips (e.g., 4 round-trips for `quantity=4`) when Supabase supports batch inserts in a single call.

## Findings

The current implementation loops through the requested quantity and performs individual `.insert().select()` calls for each row. This approach:

- Makes N separate database round-trips instead of 1
- Introduces partial-failure scenarios where some rows are inserted and others fail
- Adds unnecessary latency to the POST response, proportional to the quantity requested

Supabase's `.insert()` method natively supports array inserts, which would handle all rows atomically in a single call.

## Proposed Solutions

Replace the sequential `for` loop with a single `.insert([...rows]).select()` call:

1. Build an array of row objects with all required fields
2. Pass the entire array to a single `.insert()` call
3. Handle the response as a batch, eliminating partial-failure cleanup

## Technical Details

- **Files affected:**
  - `src/app/api/ai-videos/route.ts` (POST handler, row insertion loop)
- **Current behavior:** N sequential `.insert().select()` calls in a `for` loop
- **Proposed behavior:** Single `.insert([row1, row2, ...rowN]).select()` call
- **Performance impact:** Reduces N round-trips to 1 (e.g., 4 to 1 for quantity=4)

## Acceptance Criteria

- [ ] All pending rows for a multi-quantity request are inserted in a single database call
- [ ] No sequential `for` loop for individual inserts remains
- [ ] Partial-failure cleanup logic is removed or simplified since batch insert is atomic
- [ ] Existing functionality (rate limiting, validation, provider submission) is preserved
