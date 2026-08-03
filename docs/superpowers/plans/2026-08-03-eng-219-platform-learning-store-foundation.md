# ENG-219 Platform Learning Store Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a staff-readable, service-role-written platform learning signal table plus a safe, idempotent writer API for ENG-220.

**Architecture:** A server-only `src/lib/platform-learning` module separates public types, pure runtime sanitization, and Supabase persistence. The database uses a globally unique normalized failure signature for retry dedupe, while explicit grants and staff-only RLS prevent client reads or writes.

**Tech Stack:** Next.js 16 server modules, TypeScript, Supabase/Postgres migrations, Vitest 4.

## Global Constraints

- Persist craft-level abstractions only; never raw content, House/Master Lens text, brand-kit material, prompts, guidelines, or source material.
- No workspace rejection/approval hook wiring in ENG-219.
- No generation, prompt, guideline, workspace-context, or quality-consumer read path.
- Service-role is the only writer; authenticated staff receive SELECT only; anon receives no privileges.
- `PLATFORM_LEARNING_STORE_ENABLED=false` disables writes before sanitization or database creation.
- The sibling-facing API is `recordPlatformLearningSignal(input: PlatformLearningSignalInput): Promise<PlatformLearningWriteResult>`.
- The current branch is `shiwei/eng-219-eng-187a-platform-learning-store-foundation-schema-sanitizer` and work remains in the current checkout at the user's request.

---

### Task 1: Define and test the sanitizer contract

**Files:**
- Create: `src/lib/platform-learning/types.ts`
- Create: `src/lib/platform-learning/sanitize.ts`
- Create: `src/lib/platform-learning/__tests__/sanitize.test.ts`

**Interfaces:**
- Produces: `PlatformLearningSignalInput`, `SanitizedPlatformLearningSignal`, `PlatformLearningWriteResult`, `PlatformLearningSignalValidationError`, and `sanitizePlatformLearningSignal(input: unknown)`.
- Consumes: no database or application state; this task is pure TypeScript.

- [ ] **Step 1: Add a failing sanitizer test for the allowed shape**

Create a Vitest fixture with mixed-case/spaced tokens, duplicate reason codes, nullable optional values, valid UUID provenance, and an unrelated unknown field. Assert the exact sanitized literal:

```ts
expect(sanitizePlatformLearningSignal(input)).toEqual({
  signal_type: 'rejection',
  failure_signature: 'buried_lead_number',
  content_format: 'linkedin_post',
  reason_codes: ['buried_lead', 'weak_hook'],
  abstracted_note: 'Lead with the verified number.',
  source_workspace_id: '11111111-1111-4111-8111-111111111111',
  content_output_id: '22222222-2222-4222-8222-222222222222',
})
```

- [ ] **Step 2: Run the sanitizer test and verify RED**

Run: `npm run test:run -- src/lib/platform-learning/__tests__/sanitize.test.ts`

Expected: FAIL because `@/lib/platform-learning/sanitize` does not exist.

- [ ] **Step 3: Add the public and persistence types**

Define the approved camel-case public input and discriminated writer result in `types.ts`; keep the snake-case database shape internal-facing but exported for the writer.

- [ ] **Step 4: Implement minimal normalization and allowlisting**

Implement `sanitizePlatformLearningSignal(input: unknown): SanitizedPlatformLearningSignal` with:

```ts
const TOKEN_PATTERN = /^[a-z0-9]+(?:_[a-z0-9]+)*$/
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
```

Normalize tokens using lowercase, non-alphanumeric-to-underscore replacement, edge trimming, and exact maximum lengths. Reject non-object inputs and empty required tokens with `PlatformLearningSignalValidationError`.

- [ ] **Step 5: Run the allowed-shape test and verify GREEN**

Run: `npm run test:run -- src/lib/platform-learning/__tests__/sanitize.test.ts`

Expected: PASS.

- [ ] **Step 6: Add failing safety-boundary tests**

Add table-driven tests that name the break they catch:

```ts
it.each([
  ['body', 'client copy'],
  ['rawContent', 'client copy'],
  ['houseLens', 'voice text'],
  ['brandKit', { palette: ['#fff'] }],
  ['editorialGuideline', 'private rules'],
  ['prompt', 'private prompt'],
])('rejects the sensitive field %s', (key, value) => { /* real sanitizer assertion */ })
```

Also cover a nested sensitive key, an invalid UUID, more than 10 reason codes, and an abstracted note over 240 characters. Assert unrelated unknown fields are stripped and no source object property is copied.

- [ ] **Step 7: Run the expanded sanitizer tests and verify RED**

Expected: FAIL on the first unimplemented sensitive-key or bound check.

- [ ] **Step 8: Implement recursive sensitive-key detection and bounds**

Use a normalized-key denylist matched before allowlisting. Traverse arrays and plain objects with a `WeakSet<object>` cycle guard. Collapse note whitespace to a single space; reject rather than truncate over-limit notes and reason-code arrays.

- [ ] **Step 9: Run sanitizer tests and verify GREEN**

Run: `npm run test:run -- src/lib/platform-learning/__tests__/sanitize.test.ts`

Expected: all sanitizer tests pass with no warnings.

- [ ] **Step 10: Commit the sanitizer unit**

```bash
git add src/lib/platform-learning/types.ts src/lib/platform-learning/sanitize.ts src/lib/platform-learning/__tests__/sanitize.test.ts
git commit -m "feat(ENG-219): add platform signal sanitizer"
```

### Task 2: Define and test the idempotent writer

**Files:**
- Create: `src/lib/platform-learning/record-signal.ts`
- Create: `src/lib/platform-learning/index.ts`
- Create: `src/lib/platform-learning/__tests__/record-signal.test.ts`

**Interfaces:**
- Consumes: `sanitizePlatformLearningSignal`, the Task 1 types, and `createServiceClient` from `@/lib/supabase/server`.
- Produces: the stable `recordPlatformLearningSignal` API and re-exports `PlatformLearningSignalInput` plus `PlatformLearningWriteResult` from `index.ts`.

- [ ] **Step 1: Add failing writer tests for disabled, recorded, and duplicate outcomes**

Mock only `createServiceClient`. The Supabase boundary double must record the table, exact row, and options passed to `.upsert()`, then support `.select('id')` and return a complete `{ data, error }` response.

Test these observable behaviors:

- When the env flag is `false`, importing the module and calling the writer returns `{ status: 'disabled' }` without creating a client.
- One inserted ID returns `{ status: 'recorded', id }` and sends only the exact sanitized row to `platform_learning_signals` with `{ onConflict: 'failure_signature', ignoreDuplicates: true }`.
- An empty insert result returns `{ status: 'duplicate' }`.

- [ ] **Step 2: Run writer tests and verify RED**

Run: `npm run test:run -- src/lib/platform-learning/__tests__/record-signal.test.ts`

Expected: FAIL because `record-signal.ts` does not exist.

- [ ] **Step 3: Implement the minimal writer and barrel export**

At module scope:

```ts
export const PLATFORM_LEARNING_STORE_ENABLED =
  process.env.PLATFORM_LEARNING_STORE_ENABLED !== 'false'
```

Check this constant first. Catch only `PlatformLearningSignalValidationError` and translate it to `{ status: 'rejected', reason }`. For valid inputs, create the service client, upsert the sanitized row, select `id`, throw the Supabase error when present, and distinguish a returned row from an empty array.

- [ ] **Step 4: Run writer tests and verify GREEN**

Run: `npm run test:run -- src/lib/platform-learning/__tests__/record-signal.test.ts`

Expected: disabled, recorded, and duplicate tests pass.

- [ ] **Step 5: Add failing rejection and database-error tests**

Prove sanitizer rejection creates no client and returns `rejected`. Prove a real scripted Supabase `{ error: new Error('db unavailable') }` rejects the writer promise rather than reporting success.

- [ ] **Step 6: Run the new writer tests and verify RED**

Expected: FAIL on the first missing error branch.

- [ ] **Step 7: Implement the error branches and verify GREEN**

Run: `npm run test:run -- src/lib/platform-learning/__tests__/record-signal.test.ts`

Expected: all writer tests pass with no warnings.

- [ ] **Step 8: Commit the writer unit**

```bash
git add src/lib/platform-learning/record-signal.ts src/lib/platform-learning/index.ts src/lib/platform-learning/__tests__/record-signal.test.ts
git commit -m "feat(ENG-219): add idempotent platform signal writer"
```

### Task 3: Add the secure store migration

**Files:**
- Create: `supabase/migrations/20260803_platform_learning_signals.sql`

**Interfaces:**
- Consumes: the exact snake-case persistence row emitted by Task 1.
- Produces: `public.platform_learning_signals` with unique `failure_signature`, staff SELECT RLS, and service-role-only writes.

- [ ] **Step 1: Write the migration**

Create the columns and foreign keys from the design. Add SQL CHECK constraints for non-empty/bounded signal type, failure signature, format, reason-code count, and note length so direct service-role mistakes cannot bypass TypeScript bounds.

- [ ] **Step 2: Apply explicit grants and RLS**

Use the repository posture:

```sql
REVOKE ALL ON public.platform_learning_signals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.platform_learning_signals TO authenticated;
GRANT ALL ON public.platform_learning_signals TO service_role;

ALTER TABLE public.platform_learning_signals ENABLE ROW LEVEL SECURITY;
CREATE POLICY platform_learning_signals_staff_select
  ON public.platform_learning_signals
  FOR SELECT TO authenticated
  USING (public.is_staff(auth.uid()));
```

Do not create INSERT, UPDATE, DELETE, or ALL policies for authenticated users and do not add the table to `supabase_realtime`.

- [ ] **Step 3: Review the migration against the writer shape**

Verify every inserted field exists with compatible null/default behavior and that the unique constraint name supports `onConflict: 'failure_signature'`.

- [ ] **Step 4: Run static SQL checks**

Run `git diff --check` and inspect every grant/policy statement. If a local Supabase database is available, apply the migration and query `information_schema.role_table_grants`; otherwise document that live DDL application remains outside this code-only ticket execution.

- [ ] **Step 5: Commit the schema unit**

```bash
git add supabase/migrations/20260803_platform_learning_signals.sql
git commit -m "feat(ENG-219): add platform learning signal store"
```

### Task 4: Verify API stability, isolation, and repository health

**Files:**
- Modify only if verification finds a defect in Task 1–3 files.

**Interfaces:**
- Consumes: all prior task deliverables.
- Produces: verification evidence and a clean reviewable branch.

- [ ] **Step 1: Run focused tests together**

```bash
npm run test:run -- \
  src/lib/platform-learning/__tests__/sanitize.test.ts \
  src/lib/platform-learning/__tests__/record-signal.test.ts
```

- [ ] **Step 2: Run TypeScript validation**

Run the repository-supported compiler command discovered from configuration, expected to be `npx tsc --noEmit`.

- [ ] **Step 3: Run the full unit suite**

Run: `npm run test:run`

- [ ] **Step 4: Verify isolation by import search**

Use `rg` to confirm `platform-learning` is not imported by workspace-context, prompt, guideline, generation, or route files in this ticket. The only production files should be the new module itself.

- [ ] **Step 5: Review the final diff and migration posture**

Run `git diff main...HEAD --check`, `git diff main...HEAD --stat`, and inspect `git diff main...HEAD`. Map each ENG-219 acceptance criterion to code/test/migration evidence.

- [ ] **Step 6: Update Linear handoff**

Comment on ENG-219 with the stable import path, public signature, test evidence, and explicit note that ENG-220 hook wiring remains out of scope. Do not mark the ticket complete unless all required verification succeeds.
