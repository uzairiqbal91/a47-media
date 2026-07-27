# ENG-186 Routing Debugging

## What this debugs

ENG-186 debugs the application decision made before execution:

- which video routes were eligible;
- which route was selected;
- which safe reason codes support that selection;
- whether clarification should have been requested;
- whether a model or policy change regressed known examples.

It does not debug Vercel Workflow replay, approval suspension, database effect
claims, or crash recovery. Those remain ENG-19 responsibilities.

## Local workflow

Run the checked-in deterministic corpus:

```bash
npm run eval:agent-video-routing
```

Run the contract tests:

```bash
npm run test:run -- \
  __tests__/lib/agent/routing-capability-view.test.ts \
  __tests__/lib/agent/routing-decision-schema.test.ts \
  __tests__/lib/agent/video-routing-policy.test.ts
```

The evaluator exits non-zero when any case fails and reports:

- route accuracy;
- clarification accuracy;
- reason-code accuracy;
- high-confidence wrong-route rate;
- confusion matrix;
- accuracy by corpus tag;
- per-case results.

## Debugging a wrong route

1. Find the failing case ID in the report.
2. Inspect its conversation, normalized input, acceptable routes, and required
   reason codes in `video-routing-corpus.ts`.
3. Determine whether the defect is:
   - normalization: conversation was converted into the wrong structured input;
   - eligibility: an unavailable capability was considered eligible;
   - policy: eligible candidates were ranked incorrectly;
   - evaluation label: the expected route or acceptable-route set is wrong.
4. Change one versioned layer at a time.
5. Re-run the full corpus and compare the confusion matrix and tag-level results.

Do not fix a single case by adding its exact wording to production prompt text.
Add or adjust a stable signal, eligibility rule, reason code, or normalization
contract.

## Phase B live correlation

After ENG-19 lands, one live decision should be traceable as:

```text
conversation message IDs
  -> normalized routing input
  -> committed decisionId
  -> durable toolCallId
  -> WorkflowAgent task events
  -> effect/provider job
  -> final outcome
```

The Vercel workflow trace explains execution and resumption. The ENG-186
decision record explains why A47 chose the route. Supabase remains the product
audit source for both identifiers and their relationship.

