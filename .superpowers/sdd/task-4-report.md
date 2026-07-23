# Task 4 — canonical production tool registry and scene reorder CAS

## Status

Implemented and verified. Ready to commit.

## Delivered

- Added one canonical, versioned registry for the exact 17 existing public tool names.
- Moved model-facing input schemas to Zod and generate the existing OpenAI-compatible/OpenRouter
  definitions from those schemas.
- Added per-tool execution class, approval policy, default/gated/always availability, maximum credit
  exposure, timeout, retry semantics, child operation keys, empty-by-default recovery-field
  allowlists, output schemas, and bounded sensitive-key result redaction.
- Kept `publish_content` gated off by default and derives the policy sets from registry metadata.
  `complete_task` remains always available, including with a non-empty workspace allowlist.
- `executeAgentTool` now rejects unknown names, validates arguments from the registry, rechecks the
  workspace tool policy, and calls `resolveWorkspaceActor(..., { requireOnboarded: true })` for every
  local mutation, external effect, and asynchronous effect. Valid-but-unoffered calls still fail at
  the execution boundary.
- Kept the existing OpenRouter chat-completions path and compatibility exports. Moved client-only
  chat labels to a small module so importing a label does not execute the server registry/Zod JSON
  schema generation in the browser bundle.
- Replaced `reorder_video_scenes` index permutations with version 2 input:
  `{ assemblyId, expectedVersion, orderedSceneIds }`.
- Added immutable UUID `scene_id` assignment in storyboard generation and a persistence-level
  fallback; fresh storyboards start with `assembly_version: 1`.
- `get_video_assembly` and the shared scene serializer now expose `assemblyId`, `version`, and stable
  `sceneId` values. Modern status route/tool scene parity remains by construction.
- Generated `20260722170048_agent_video_scene_reorder_cas.sql`. Its one-time backfill handles modern
  `storyboard.sections` and legacy `graphic_structure.sections`, preserves existing `scene_id` or
  legacy `id`, repairs missing/later duplicate IDs with UUIDs, and initializes a valid version.
- Added the service-role-only `reorder_agent_video_scenes` SECURITY DEFINER RPC. It locks the content
  output and run, checks the pre-approval state and expected version, validates both the stored IDs
  and the requested exact full set, rewrites the array in its original storage path, and increments
  the version atomically.
- Regenerated the public database types from the migrated real PostgreSQL scratch database through
  Postgres Meta. The generated portion differs only by the new RPC signature.

## Task-file expansion

The plan's original file list did not include a migration or the storyboard creation/serialization
sites. The CAS contract cannot be correct using only the old application handler because
`runs.storyboard` had no durable version or stable scene identity. The minimum expansion was:

- the generated migration and generated database type;
- storyboard generation/persistence and shared status serialization;
- focused existing tests for UUID generation and route/tool scene parity;
- a real-PostgreSQL integration suite;
- a client-only label module/import to avoid pulling the server registry into `ChatMessage`.

## RED evidence

Initial focused RED:

```text
npm run test:run -- src/lib/agent/__tests__/tool-registry.test.ts \
  __tests__/lib/agent/tool-policy.test.ts \
  __tests__/lib/agent/reorder-video-scenes.test.ts

# Test Files  3 failed (3)
# The registry imports did not exist. Three new reorder tests failed because the handler still
# required `{content_output_id, order}` and performed an application read-then-write.
```

Initial real-PostgreSQL RED:

```text
npm run test:integration -- __tests__/integration/reorder-agent-video-scenes.test.ts

# Test Files  1 failed (1)
# Tests       2 failed | 4 passed (6)
# The successful reorder and service-role grant assertions failed with 42883 because the CAS RPC
# did not exist. The four rejection cases observed a database error and no mutation.
```

Stable-identity RED added before generation/serializer changes:

```text
npm run test:run -- src/lib/agent/video/__tests__/build-storyboard.test.ts \
  __tests__/lib/agent/scene-status-parity.test.ts \
  __tests__/lib/agent/reorder-video-scenes.test.ts

# Test Files  2 failed | 1 passed (3)
# Generated sections had undefined scene IDs, and tool-only scene IDs broke shared status parity.
```

## GREEN evidence

Focused registry/policy/reorder/identity suites:

```text
npm run test:run -- src/lib/agent/__tests__/tool-registry.test.ts \
  __tests__/lib/agent/tool-policy.test.ts \
  __tests__/lib/agent/reorder-video-scenes.test.ts \
  src/lib/agent/video/__tests__/build-storyboard.test.ts \
  __tests__/lib/agent/scene-status-parity.test.ts

# Test Files  5 passed (5)
# Tests       28 passed (28)
```

Broader agent regression suite:

```text
npm run test:run -- src/lib/agent __tests__/lib/agent

# Test Files  34 passed (34)
# Tests       461 passed (461)
```

Real-PostgreSQL reorder suite after the final backfill/concurrency cases:

```text
npm run test:integration -- __tests__/integration/reorder-agent-video-scenes.test.ts

# Test Files  1 passed (1)
# Tests       11 passed (11)
```

Full unit suite:

```text
npm run test:run

# Test Files  263 passed | 7 skipped (270)
# Tests       2421 passed | 186 todo (2607)
```

The full real-PostgreSQL result and final diff checks are appended below immediately before commit.

## Generated types evidence

The scratch database was rebuilt by the integration global setup, including every post-baseline
migration. A temporary `public.ecr.aws/supabase/postgres-meta:v0.96.6` server generated the public
types. Comparing the checked-in generated portion against that output produced exactly one delta:

```text
reorder_agent_video_scenes: {
  Args: {
    p_assembly_id: string
    p_expected_version: number
    p_ordered_scene_ids: string[]
    p_workspace_id: string
  }
  Returns: Json
}
```

After applying that delta, the generated portions compare byte-for-byte. The temporary container
was stopped.

## Self-review

- Confirmed the registry name array and generated definitions are the exact ordered 17-name set
  with no duplicates.
- Confirmed every effect-class tool uses only `proven_pre_submit_only` or `observe_existing` retry
  metadata. `proven_pre_submit_only` is a classification, not permission to reclaim after provider
  contact; Task 3's durable submission fence remains authoritative.
- Confirmed every registry recovery allowlist is empty. Future recovery fields require an explicit,
  tool-specific allowlist before Task 3 can persist private arguments.
- Confirmed policy filtering and execution enforcement consume the same registry. The model is not
  offered gated tools by default, and the executor independently rejects a valid hallucinated call.
- Confirmed all mutation/effect classes opt into the folded onboarding gate on every dispatch and
  still execute as the human `triggered_by` actor supplied by the caller.
- Confirmed the new reorder schema rejects the retired index shape and duplicate requested IDs
  before database I/O.
- Confirmed the database rejects stale versions, requested duplicate/missing/foreign IDs, stored
  missing/duplicate IDs, and approved/published storyboards before mutation.
- Confirmed two concurrent calls with the same expected version yield exactly one commit; the loser
  observes a serialization/stale-version error. The version increments exactly once.
- Confirmed both modern and legacy storage paths preserve their shape and scene JSON through reorder.
- Confirmed the exact migration backfill SQL against real PostgreSQL: existing IDs survive, missing
  IDs receive UUIDs, duplicate later occurrences are repaired, both paths receive version 1, and all
  resulting IDs are unique.
- Confirmed the RPC has a fixed search path and browser roles receive `42501`; only `service_role`
  has execute privilege.
- Confirmed the OpenRouter-compatible definition shape and existing import paths remain available.
- Confirmed no generated type drift remains and `git diff --check` is clean.

## Known environment/pre-existing checks

`npx tsc --noEmit --pretty false` reports only the same eight pre-existing errors documented by
Tasks 2–3: three `PoolClient.processID` test types, two research-topic mock tuple errors, and three X
access-token fixture errors. There is no Task 4 type error.

`npx next build --webpack` completes Workflow compilation, the optimized webpack compilation, and
Next's TypeScript phase. Page-data collection then stops because this shell has no
`NEXT_PUBLIC_SUPABASE_URL`; the failure is configuration-only and occurs in the existing
`/api/ai-videos` routes.

## Final verification

```text
npm run test:integration
# Test Files  5 passed (5)
# Tests       116 passed (116)

git diff --check
# exit 0
```

## Reviewer follow-up — enforcement gaps closed

The first review found that the registry boundary was correct for agent reorder calls but incomplete
for the human assembly surface and too permissive in three registry-adjacent areas. The follow-up is
a separate commit and keeps the exact public 17-name inventory.

### Browser assembly CAS

- `GET /assembly` now returns top-level `assemblyId` and `version`; every persisted scene is exposed
  with its immutable `sceneId`. Invalid persisted storyboards with missing/duplicate IDs fail closed
  instead of inventing a position-derived identity.
- The server-rendered assembly page passes the current version and stable IDs into SmartAssembly.
  SmartAssembly sends `{expectedVersion, orderedSceneIds}` for reorder and
  `{expectedVersion, sceneId, narration, image_prompt}` for scene edits. It accepts the returned
  version after each write and refetches/reconciles the authoritative assembly on HTTP 409.
- The browser reorder route now calls the same `reorder_agent_video_scenes` RPC as the agent.
- Added `edit_agent_video_scene`, a service-role-only `SECURITY DEFINER` RPC. It locks content output
  then run, validates workspace/kind/review/video state/version/stable identity, changes only
  `narration` and/or `image_prompt` within the existing limits, preserves render/billing fields, and
  increments `assembly_version`.
- Both RPCs accept only `draft`/`pending_review` + `video_status='storyboarding'` +
  `content.kind='agent_video_storyboard'`. Approval and authoring now serialize on the same content
  output row. The only remaining whole-storyboard writer is the post-approval render pipeline;
  pre-review browser writes can no longer bypass CAS.
- Backfill predicates now update only rows whose version or scene identities need repair; valid rows
  are not rewritten.

### Registry and policy enforcement

- `loadEnabledTools` now throws on database error, missing workspace/config, or malformed config.
  Default tools and even `complete_task` require a successful authoritative policy read.
- All 17 tools now have distinct standard success/failure envelope schemas with tool-specific success
  data. `executeAgentTool` validates handler results; an invalid success is replaced with a bounded,
  opaque contract error. `renderSafeResult` redacts only after that same validation.
- `generate_full_pipeline` advertises the exact Task 6 checkpoint keys:
  `prepare`, `generate-angles`, `select-angle`, `build-storyboard`, `generate-content`,
  `run-compliance`, `render-carousel`, `synthesize-audio`, `finalize`.
- The legacy `format` alias is normalized before Zod validation, including
  `format:'infographic' -> modality:'image'`.
- Media ceilings are derived from enforced constants: avatar is
  `MAX_SCRIPT_CHARS * AVATAR_CREDITS_PER_SECOND`; generate-video is the maximum of that and
  `MAX_SCENES * MAX_SCENE_SECONDS`; partial retry is the scene cap; the legacy `render_video`
  command has zero direct credit exposure.

### Follow-up RED/GREEN evidence

Initial browser/policy/registry RED:

```text
# Test Files  6 failed (6)
# Tests       13 failed | 36 passed (49)
```

The failures were the old index request bodies, absent browser assembly version, fail-open policy
reads, placeholder output schemas, old operation keys, hardcoded credit caps, and the legacy
`format` alias failing before handler normalization.

Real-PostgreSQL RED:

```text
# Test Files  1 failed (1)
# Tests       5 failed | 24 passed (29)
```

The failures proved valid rows were unnecessarily rewritten, reorder accepted wrong status/kind,
and the scene-edit RPC/grant did not exist.

Follow-up focused GREEN:

```text
npm run test:run -- src/lib/agent __tests__/lib/agent \
  src/app/api/w/[workspaceId]/video/[id]/reorder/route.test.ts \
  src/app/api/w/[workspaceId]/video/[id]/scene/route.test.ts \
  __tests__/components/video-assembly-cas-contract.test.ts

# Test Files  37 passed (37)
# Tests       488 passed (488)
```

Direct assembly GET contract also ran RED then GREEN with two tests, including fail-closed invalid
identity handling.

### Follow-up generated types

The integration harness rebuilt the real scratch schema. Postgres Meta v0.96.6 regenerated the
public `Database` type; the checked-in generated section matches that output byte-for-byte and
includes `edit_agent_video_scene`. The temporary Postgres Meta container was removed.

### Follow-up final verification

```text
npm run test:run
# Test Files  265 passed | 7 skipped (272)
# Tests       2435 passed | 186 todo (2621)

npm run test:integration
# Test Files  5 passed (5)
# Tests       135 passed (135)
```

The real-PostgreSQL suite includes valid-row no-rewrite, service-role-only grants, wrong workspace,
wrong kind, wrong video/review state, missing/duplicate/foreign IDs, authoring-field limits, render
field preservation, and edit-vs-reorder same-version concurrency (exactly one writer commits).
It also proves a valid-version row with only a legacy `id` is repaired to `scene_id` without changing
its version, while an already-valid row is not rewritten.

## Second re-review: final registry safety contracts

### Result finalization

- Every executor exit now passes through either the registered safe-result renderer or the same
  bounded opaque failure finalizer. Unknown tools, validation/auth/policy refusals, handler
  failures, invalid registered outputs, and thrown exceptions all receive a UUID `errorId`.
- Intentionally authored business refusals remain actionable and bounded. Unexpected exceptions
  expose only a generic message plus reference; exception text is neither returned nor logged.
- Registered successful outputs are rendered at runtime after schema validation. An oversized
  successful effect remains `success:true` with bounded data, preventing a false retry signal.

### Enforced cost and identity bounds

- Avatar WAV duration is finite, positive, and capped at
  `MAX_AVATAR_DURATION_SECONDS = 300` before any row, credit, upload, or provider action.
- Avatar, aggregate-video, and partial-video registry ceilings use the production credit helpers,
  including ceil billing at the duration boundary.
- Scene identity is a trimmed canonical UUID end to end. The migration preserves only valid UUIDs,
  repairs invalid/missing/duplicate identities, and the RPCs, GET route, page, tool input, and tool
  output fail closed on invalid identity or assembly version. Read paths no longer invent version 1.

### Backfill scope and UI/status reconciliation

- Both backfill CTEs require a current `content_outputs` row whose exact kind is
  `agent_video_storyboard`; a real-PostgreSQL test proves unrelated carousel-shaped storyboard
  JSON retains the same `xmin` and payload.
- The scope predicate is supported by existing `idx_content_outputs_current (run_id, is_current)
  WHERE is_current=true`; no broad index was added.
- Assembly refresh reconciles review/video/stage/partial-accept state as well as scenes/version.
  Scene-save and reorder network failures refetch the authoritative assembly.
- Nullable database `review_status` is normalized to the explicit model-facing value `unknown`.

### Second-round verification evidence

```text
Focused registry/avatar/UI/identity/status suite:
Test Files  9 passed (9)
Tests       69 passed (69)

Real-PostgreSQL reorder/backfill suite:
Test Files  1 passed (1)
Tests       31 passed (31)

Full real-PostgreSQL suite:
Test Files  5 passed (5)
Tests       136 passed (136)

Full unit/component suite:
Test Files  266 passed | 7 skipped (273)
Tests       2446 passed | 186 todo (2632)
```

`npx tsc --noEmit` remains blocked by eight pre-existing test-only type errors in
`agent-workflow-production.test.ts`, `research-topic.test.ts`, and the X access-token tests; no
reported error points at a Task 4 changed production file.

`npm run build` compiled and completed its TypeScript phase, then stopped during page-data
collection because `NEXT_PUBLIC_SUPABASE_URL` is absent in this worktree environment. The prebuild
also used the committed manifest fallback after the unauthenticated GitHub request hit rate limits.

## Final commit audit

The closing audit found and corrected one parse typo in the strict server-page scene mapping
(`sections.map(...)` had been closed with `}]` instead of `})`). TypeScript first reproduced the
two syntax diagnostics at that line. After the correction:

```text
npx tsc --noEmit --pretty false
# Only the same eight pre-existing test-only errors listed above; no Task 4 production error.

npm run test:run -- __tests__/lib/agent/agent-tools.test.ts \
  src/lib/agent/__tests__/tool-registry.test.ts \
  src/lib/ai/__tests__/avatar-duration-cap.test.ts \
  __tests__/components/video-assembly-cas-contract.test.ts \
  src/app/api/w/[workspaceId]/video/[id]/assembly/route.test.ts \
  __tests__/lib/agent/reorder-video-scenes.test.ts \
  __tests__/lib/agent/scene-status-parity.test.ts \
  __tests__/lib/agent/generate-format-spec.test.ts \
  src/lib/agent/__tests__/generate-pipeline-format-intent.test.ts
# Test Files  9 passed (9)
# Tests       69 passed (69)
```

## Final Minor: canonical backfill storage

The backfill now distinguishes merely parseable legacy values from canonical persisted values:

- a positive integer stored as a JSON string is selected and rewritten as a JSON number while
  preserving its value when it fits the RPC's PostgreSQL `integer` contract;
- canonical scene IDs are stored as exact trimmed lowercase UUID strings;
- padded and/or mixed-case aliases are normalized before duplicate detection, so only the first
  canonical identity survives and later duplicates receive fresh UUIDs;
- already canonical agent-video storyboards still retain their `xmin`, and unrelated current
  content kinds remain outside the backfill.

Test-first real-PostgreSQL evidence:

```text
npm run test:integration -- __tests__/integration/reorder-agent-video-scenes.test.ts
# RED: Test Files 1 failed; Tests 2 failed | 31 passed
# GREEN: Test Files 1 passed; Tests 33 passed

npm run test:run -- src/lib/agent/__tests__/tool-registry.test.ts \
  __tests__/lib/agent/reorder-video-scenes.test.ts \
  __tests__/lib/agent/scene-status-parity.test.ts \
  src/app/api/w/[workspaceId]/video/[id]/assembly/route.test.ts \
  __tests__/components/video-assembly-cas-contract.test.ts
# Test Files  5 passed (5)
# Tests       25 passed (25)

git diff --check
# exit 0
```
