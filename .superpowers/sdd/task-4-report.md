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
