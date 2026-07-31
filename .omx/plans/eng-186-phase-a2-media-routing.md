# ENG-186 Phase A.2 — Top-Level Media Routing

## Requirements Summary

Extend the dormant ENG-186 routing foundation so a normalized Mission Control
request can select one of the existing production entry points:

- `text` -> `generate_full_pipeline({ modality: "text" })`
- `carousel` -> `generate_full_pipeline({ modality: "carousel" })`
- `image` -> `generate_full_pipeline({ modality: "image" })`
- `audio` -> `generate_full_pipeline({ modality: "audio" })`
- `video` -> the existing video routing policy, then `generate_video`

This phase remains offline and side-effect free. It must not import or modify
WorkflowAgent, dispatch tasks, write Supabase rows, spend credits, or replace
the established automation/orchestration/rendering code.

## Evidence and Existing Seams

- `src/lib/agent/tool-definitions.ts:56` defines the existing
  `generate_full_pipeline` tool.
- `src/lib/agent/tool-definitions.ts:71` defines its production modalities as
  `text`, `carousel`, `audio`, and `image`.
- `src/lib/agent/tool-definitions.ts:64` keeps actual video generation on the
  separate `generate_video` tool.
- `src/lib/agent/routing/video-routing-policy.ts:49` is the existing pure video
  sub-router.
- `src/lib/agent/routing/decision-schema.ts:17` already supports a
  `content_format` decision type.
- `src/lib/agent/routing/evaluation.ts:77` establishes the offline corpus
  evaluation pattern.

## Routing Contract

Add a pure top-level policy with structured input, candidates, reason codes,
confidence, clarification state, and missing information.

The normalized input should distinguish:

- actual produced video from a written video script;
- multi-slide/swipeable output from a single graphic;
- spoken/audio output from written copy;
- explicit operator requests from inferred defaults;
- unusably ambiguous requests that require clarification.

The policy must route to existing tools only. It must not create new carousel,
image, audio, text, or video generators.

## Implementation Steps

1. Extend `src/lib/agent/routing/reason-codes.ts` with media-family reason codes,
   including explicit media request, multi-slide request, single-graphic
   request, spoken-audio request, actual-video request, written-script request,
   text default, and ambiguous media request.
2. Add `src/lib/agent/routing/media-routing-policy.ts` containing the pure
   top-level policy and a result shape consistent with the video policy.
3. Add `src/lib/agent/routing/media-routing-corpus.ts` with representative
   clear, ambiguous, follow-up, safety, and format-confusion cases.
4. Generalize or add an evaluator that reports route, clarification, reason-code,
   high-confidence-error, confusion-matrix, and tag accuracy for the media
   corpus without regressing the video evaluator.
5. Add a CLI runner for the media corpus.
6. Add focused unit tests for policy precedence and the checked-in corpus.
7. Update the ENG-186 architecture document and debugging runbook with the
   two-stage routing shape:

   `media family -> existing production tool -> optional video sub-route`.

## Corpus Minimums

The checked-in baseline must include at least:

1. LinkedIn carousel -> `carousel`
2. Seven-slide Instagram carousel -> `carousel`
3. Single infographic -> `image`
4. Hero image/poster -> `image`
5. Podcast/voice piece -> `audio`
6. Written article/press release -> `text`
7. Written video script -> `text`
8. Actual generated video -> `video`
9. Presenter video -> `video`
10. “Make content” with no usable format -> clarification
11. Follow-up changing image to carousel -> `carousel`
12. Follow-up changing carousel to one graphic -> `image`
13. Reference image without an output request -> clarification
14. Explicit media choice wins when eligible
15. Slide count implies carousel
16. “Video script” must not call the video production route

## Acceptance Criteria

- The media policy exposes exactly five top-level routes: `text`, `carousel`,
  `image`, `audio`, and `video`.
- Every selected route maps to an already-existing production tool/modality.
- No live agent/runtime file imports the new policy in this phase.
- No Supabase, provider, credit, WorkflowAgent, or effect-executor dependency is
  imported by the policy or evaluator.
- The baseline media corpus passes with:
  - route accuracy `1`;
  - clarification accuracy `1`;
  - reason-code accuracy `1`;
  - high-confidence wrong-route rate `0`.
- Existing video corpus remains 16/16.
- Existing routing unit tests remain 8/8.
- New tests explicitly prove that “video script” routes to `text`, while
  “generate a video” routes to `video`.

## Risks and Mitigations

- **Risk: duplicating the canonical tool registry.**
  Keep the policy output at the route/tool-intent level and continue deriving
  operational capability metadata through `deriveCapabilityView`.
- **Risk: policy guesses from raw prose.**
  This phase accepts normalized signals only. Raw-conversation normalization
  remains a later agent integration concern.
- **Risk: silently changing production behavior.**
  Keep the new modules dormant and assert no live runtime imports.
- **Risk: coupling to an unmerged ENG-19 event contract.**
  Do not add persistence, `decisionId -> toolCallId`, or task-event wiring until
  ENG-19 is merged or its final interface is explicitly stabilized.

## Verification

Run:

```bash
node --import tsx scripts/evaluate-agent-media-routing.ts
node --import tsx scripts/evaluate-agent-video-routing.ts
npx vitest run \
  __tests__/lib/agent/media-routing-policy.test.ts \
  __tests__/lib/agent/routing-capability-view.test.ts \
  __tests__/lib/agent/routing-decision-schema.test.ts \
  __tests__/lib/agent/video-routing-policy.test.ts
```

Then verify the dormant boundary with a repository search proving no
Mission Control runtime, chat route, or WorkflowAgent file imports
`media-routing-policy`.

## Stop Condition

Phase A.2 is complete when the new offline corpus and all existing routing tests
pass, documentation reflects the two-stage route model, and the diff contains
no live WorkflowAgent/runtime integration.

The subsequent integration phase starts only from ENG-19’s stabilized runtime
contract and will own persisted decisions, task events, tool-call correlation,
and live UI debugging.
