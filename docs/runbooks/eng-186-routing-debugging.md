# ENG-186 Routing Debugging

## What this debugs

ENG-186 debugs the application decision made before execution:

- which top-level media families were eligible;
- which existing production tool and modality the decision maps to;
- which video routes were eligible after a video-family decision;
- which route was selected;
- which safe reason codes support that selection;
- whether clarification should have been requested;
- whether a model or policy change regressed known examples.

It does not debug Vercel Workflow replay, approval suspension, database effect
claims, or crash recovery. Those remain ENG-19 responsibilities.

## Local workflow

Run the checked-in deterministic corpus:

```bash
npm run eval:agent-media-routing
npm run eval:agent-video-routing
```

Inspect one normalized media decision manually:

```bash
npm run eval:agent-media-routing -- \
  --subject "Create a seven-slide LinkedIn carousel" \
  --slides 7
```

Useful flags are `--route`, `--text`, `--video-script`, `--carousel`,
`--image`, `--audio`, `--video`, `--slides`, `--reference-image`, and
`--allow-text-default`.

Run the contract tests:

```bash
npm run test:run -- \
  __tests__/lib/agent/routing-capability-view.test.ts \
  __tests__/lib/agent/routing-decision-schema.test.ts \
  __tests__/lib/agent/media-routing-policy.test.ts \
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
   reason codes in `media-routing-corpus.ts` or `video-routing-corpus.ts`.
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

## Current visibility boundary

Both harnesses accept normalized inputs. The checked-in `conversation` field is
the human-readable example behind each label; it is not sent through the live
Mission Control model in Phase A.

This proves:

```text
normalized signals -> route -> existing tool mapping + safe reason codes
```

It does not yet prove:

```text
raw chat -> model normalization -> route -> durable tool execution
```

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
