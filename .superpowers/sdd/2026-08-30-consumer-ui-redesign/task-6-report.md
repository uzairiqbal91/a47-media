# Task 6 report — Image Studio workspace

## Status

Implemented and committed the Image Studio workspace redesign.

## Delivered

- Rebuilt the desktop studio as a flat, bordered controls/results split inside the dashboard content box.
- Added a reusable results toolbar with newest/oldest sorting and grid/list controls.
- Kept phone rendering results-first with a compact toolbar, two-column results, and the existing `CreationSheet` branch.
- Preserved generation submission, optimistic rows, retry/prefill, reference limits, model batch caps, and server refund behavior.
- Added visible processing elapsed text and retained persisted failure reasons in their result rows.

## Tests

`npx vitest run src/components/ai-images src/app/api/ai-images`

- PASS — 3 files, 5 tests.

Additional focused red/green cycles covered the toolbar and processing elapsed state.

## Concerns

- Repository-wide `npx tsc --noEmit` remains blocked by an existing type mismatch in `src/workflows/__tests__/agent-turn.test.ts:335`; it is outside the Image Studio change set.
- No database, API, credit/refund, or provider code was changed.

---

## Round 1 fixes

### RED/GREEN record

- **RED:** `ImageCard` did not update its elapsed text after advancing a deterministic one-second timer. **GREEN:** processing and pending rows now run a one-second interval while mounted and clear it on cleanup.
- **RED:** `CreationSheet` rendered the literal visible text `Create` despite receiving `Create video`. **GREEN:** the trigger now renders `triggerLabel` visibly and remains accessible by the same label.
- **RED:** the same trigger carried `shadow-lg`. **GREEN:** it is a flat semantic primary control with a semantic border and no shadow utility.
- Added behavior regressions against real component interactions: Seedream's four-image request body and optimistic failure cleanup, GPT Image 2's one-image cap, retry prompt/reference prefill, and a rate-limit refusal rendered inside the phone sheet.
- Replaced the touched ImageCard overlay's raw black/white utility colours with semantic foreground/background tokens.

### Round 1 tests

```text
npx vitest run src/components/ai-images src/app/api/ai-images src/components/dashboard/__tests__/CreationSheet.test.tsx
```

Result: PASS — 6 files, 20 tests.

---

## Round 2 fix — model batch-cap transition

- **RED:** changing a Seedream quantity of four to GPT Image 2 still submitted `count: 4`, producing four optimistic processing slots despite GPT's one-image cap.
- **GREEN:** `ImagePromptBar` clamps its stored quantity when the model changes and derives the submitted quantity from `maxBatchFor(model)`, preventing same-render submission races.
- Regression: the real desktop Studio switches Seedream → GPT Image 2, submits the form, and verifies both the request body and visible processing-row count equal one.
