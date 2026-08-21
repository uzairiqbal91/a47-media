# DashScope Voice-Enrolment Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Safely move new Voice Studio clones to DashScope Qwen-Audio voice enrolment before `qwen-voice-enrollment` retires, while preserving legacy Qwen3 clones and private recordings.

**Architecture:** Keep both DashScope protocols behind an explicit per-clone adapter. The existing Qwen3 adapter remains the only path for historical rows; a Qwen-Audio adapter creates a new voice from a short-lived signed recording URL, polls provider status, and charges only when status is `OK`. A server-side rollout flag changes which adapter creates new voices only after a paid compatibility, privacy, and price measurement gate succeeds.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Vitest, Supabase Postgres/Storage, DashScope Singapore API.

**Spec:** `docs/superpowers/specs/2026-08-21-dashscope-voice-enrollment-migration-design.md`

## Global Constraints

- Do not change, re-enrol, charge, or delete an existing Qwen3 clone as part of this migration.
- `voice-clone-samples` remains private; never make the bucket or an object permanently public.
- New creation stays disabled until the live Singapore compatibility, signed-URL privacy, and actual-cost gates pass.
- Charge a clone only after provider status `OK`; release its reservation for a confirmed rejection or absence.
- Preserve existing server-side ownership checks, idempotency, billing-ledger RPCs, and removal/reaper recovery paths.
- Do not add Trigger.dev; the supported newsroom runtime is Next.js and Vercel Workflow DevKit.

---

## File map

| File | Responsibility |
| --- | --- |
| `docs/reference/dashscope-qwen-audio-voice-cloning-pilot.md` | Auditable paid compatibility, privacy, status, and cost measurements; no API key, sample URL, or recording. |
| `src/lib/ai/voice-clones.ts` | Canonical adapter/status types, safe public mapping, model-specific provider name, and creation feature flag. |
| `src/lib/ai/dashscope-tts.ts` | Existing Qwen3 adapter, plus dispatch to the Qwen-Audio adapter for clone synthesis only. |
| `src/lib/ai/dashscope-qwen-audio-voice-clones.ts` | New, focused Qwen-Audio registration/query/delete/synthesis client. **New because:** the current client serialises the retiring `qwen-voice-enrollment` request shape and base64 audio, which is incompatible with `voice-enrollment`. |
| `src/lib/ai/voice-clone-storage.ts` | Create a scoped signed URL for the private sample at the exact point of provider registration. |
| `src/app/api/voices/route.ts` | Select adapter for a new request, persist registration coordinates, and retain the reservation while a Qwen-Audio voice deploys. |
| `src/app/api/voices/[id]/refresh/route.ts` | Owner-authorised provider status refresh; commit or release the existing billing reservation exactly once. **New because:** GET remains read-only and Qwen-Audio reports an asynchronous deployment state. |
| `src/app/api/voices/[id]/route.ts` and `src/app/api/cron/reap-stranded-tasks/route.ts` | Dispatch delete/recovery by stored adapter rather than treating every voice as legacy Qwen3. |
| `src/app/api/ai-voice/route.ts`, `src/lib/ai/studio-voice-synthesis.ts`, `src/lib/brand/brand-identity.ts`, `src/lib/automation/pipeline.ts` | Pass the stored adapter through every supported clone-synthesis consumer. |
| `src/components/ai-voice/VoiceCloneSheet.tsx` and `src/components/ai-voice/VoiceLibrary.tsx` | Capture the user's sample language, describe a provider-review pending state, and call the explicit refresh endpoint while a clone is pending. |
| `supabase/migrations/20260821001000_qwen_audio_voice_clone_adapter.sql` | Add adapter/provider-status fields and extend existing service-only billing/reaper RPC results without changing historical rows. |

### Task 1: Run the paid Singapore compatibility, privacy, and cost gate

**Files:**
- Create: `docs/reference/dashscope-qwen-audio-voice-cloning-pilot.md`
- Test: a manual, disposable test voice in the DashScope Singapore tenant; delete it before closing the test.

**Consumes:** `DASHSCOPE_API_KEY`, the current private `voice-clone-samples` bucket, and Alibaba's documented `voice-enrollment` API.

**Produces:** A signed, dated go/no-go record containing the verified endpoint, request/response fields, status transition, synthesis format, provider deletion result, actual provider cost, and whether DashScope successfully fetched a short-lived Supabase signed URL.

- [ ] **Step 1: Prepare a disposable consented sample and private storage object**

Use a 10–20 second, clear, consented English or Bahasa Melayu recording that is not a customer recording. Upload it only to the existing private `voice-clone-samples` bucket. Generate a URL whose expiry is no longer than 10 minutes; record only the expiry and HTTP result in the pilot document, never the URL or audio path.

- [ ] **Step 2: Prove the replacement registration request against the Singapore tenant**

Call the documented `voice-enrollment` `create_voice` action with the generated
short-lived signed URL as `url`:

```json
{
  "model": "voice-enrollment",
  "input": {
    "action": "create_voice",
    "target_model": "qwen-audio-3.0-tts-flash",
    "prefix": "a47pilot1",
    "url": "signed URL generated in Step 1",
    "language_hints": ["en"]
  }
}
```

Record the exact redacted endpoint, response field carrying `voice_id`, accepted prefix constraints, and request ID. If registration fails because DashScope cannot retrieve the signed URL, mark the gate **NO-GO** and stop before code changes.

- [ ] **Step 3: Prove lifecycle, synthesis, deletion, and privacy behaviour**

Poll the documented `query_voice` action until it reaches a terminal state. Synthesize one short phrase using the returned voice ID and `qwen-audio-3.0-tts-flash`; confirm the response can be converted to the Voice Studio audio contract. Delete it with the documented `delete_voice` action. Confirm the signed URL is no longer valid after expiry and that the bucket/object was not made public.

- [ ] **Step 4: Measure and approve the cost before deciding credits**

Capture the tenant's billable unit, price, and the actual line-item cost for this registration and one synthesis request. Calculate the maximum provider cost per clone under the product's 10–60 second sample rule, compare it with the 5-credit policy in `docs/reference/credit-pricing.md`, and write one of:

Record one unambiguous decision: either the approved whole-credit creation
charge, the approver, and decision date; or a specific observed cost, privacy,
or protocol reason that blocks rollout.

Do not change `VOICE_CLONE_COST` or enable the flag without the explicit GO record.

- [ ] **Step 5: Commit the redacted evidence only**

```bash
git add docs/reference/dashscope-qwen-audio-voice-cloning-pilot.md
git commit -m "docs: record Qwen-Audio clone migration pilot"
```

### Task 2: Add a backward-compatible clone adapter contract and schema

**Files:**
- Modify: `src/lib/ai/voice-clones.ts`
- Modify: `src/lib/ai/voice-clone-storage.ts`
- Create: `supabase/migrations/20260821001000_qwen_audio_voice_clone_adapter.sql`
- Test: `src/lib/ai/__tests__/voice-clones.test.ts`
- Test: `src/lib/ai/__tests__/voice-clone-storage.test.ts`

**Consumes:** The GO record from Task 1 and current clone storage/billing schema.

**Produces:** `VoiceCloneProviderAdapter`, provider deployment state, a strict short-lived signed-URL helper, and an additive schema that marks every historical row `qwen_tts_legacy`.

- [ ] **Step 1: Write failing contract tests**

Add cases that assert:

```ts
expect(deriveQwenAudioClonePrefix('29e8c28f-00f2-4f1d-9f87-1e3466065d6d'))
  .toMatch(/^a47[A-Za-z0-9]{7}$/)
expect(deriveQwenAudioClonePrefix('29e8c28f-00f2-4f1d-9f87-1e3466065d6d')).toHaveLength(10)
expect(isQwenAudioCloneCreationEnabled({
  QWEN_AUDIO_VOICE_CLONING_ENABLED: 'true',
})).toBe(true)
expect(isQwenAudioCloneCreationEnabled({
  QWEN_AUDIO_VOICE_CLONING_ENABLED: 'false',
})).toBe(false)
```

Add storage tests proving the helper requests a signed URL for the existing private bucket, scopes it to the clone's stored path, and rejects a non-private bucket or expiry above 10 minutes.

- [ ] **Step 2: Run the focused tests to prove the contract does not exist yet**

Run: `npx vitest run src/lib/ai/__tests__/voice-clones.test.ts src/lib/ai/__tests__/voice-clone-storage.test.ts`

Expected: FAIL because the Qwen-Audio provider contract and signed-URL helper are absent.

- [ ] **Step 3: Add the minimum shared contract and additive migration**

Define these exported types and helpers in `voice-clones.ts`:

```ts
export type VoiceCloneProviderAdapter = 'qwen_tts_legacy' | 'qwen_audio'
export type VoiceCloneProviderStatus = 'deploying' | 'ok' | 'rejected' | 'unknown'

export function deriveQwenAudioClonePrefix(cloneId: string): string
export function isQwenAudioCloneCreationEnabled(env = process.env): boolean
```

Create a storage helper with this exact boundary:

```ts
export async function createVoiceCloneProviderSignedUrl(
  clone: { id: string; ref_audio_bucket: string; ref_audio_path: string },
  expiresInSeconds?: number,
): Promise<string>
```

The migration must:

```sql
ALTER TABLE public.cloned_voices
  ADD COLUMN IF NOT EXISTS provider_adapter text NOT NULL DEFAULT 'qwen_tts_legacy',
  ADD COLUMN IF NOT EXISTS provider_status text;

ALTER TABLE public.cloned_voices
  ADD CONSTRAINT cloned_voices_provider_adapter_check
  CHECK (provider_adapter IN ('qwen_tts_legacy', 'qwen_audio'));
```

Extend every reaper/reconciliation RPC return table that currently returns `dashscope_voice_id` so application recovery can also receive `provider_adapter` and `provider_status`. Preserve existing grants: revoke from `PUBLIC`, `anon`, and `authenticated`, then grant only `service_role`.

- [ ] **Step 4: Run focused tests and SQL review**

Run: `npx vitest run src/lib/ai/__tests__/voice-clones.test.ts src/lib/ai/__tests__/voice-clone-storage.test.ts`

Expected: PASS. Review the migration to verify it contains no bucket policy change, no destructive update, and no change to stored legacy model/voice IDs.

- [ ] **Step 5: Commit the contract and migration**

```bash
git add src/lib/ai/voice-clones.ts src/lib/ai/voice-clone-storage.ts src/lib/ai/__tests__/voice-clones.test.ts src/lib/ai/__tests__/voice-clone-storage.test.ts supabase/migrations/20260821001000_qwen_audio_voice_clone_adapter.sql
git commit -m "feat: add Qwen-Audio clone adapter contract"
```

### Task 3: Implement the isolated Qwen-Audio provider adapter

**Files:**
- Create: `src/lib/ai/dashscope-qwen-audio-voice-clones.ts`
- Modify: `src/lib/ai/dashscope-tts.ts`
- Test: `src/lib/ai/__tests__/dashscope-qwen-audio-voice-clones.test.ts`
- Test: `src/lib/ai/__tests__/dashscope-voice-clone.test.ts`

**Consumes:** Task 1's verified redacted endpoint/response shape and Task 2 types.

**Produces:** Registration, status query, deletion, and synthesis dispatch for the Qwen-Audio adapter without changing the legacy Qwen3 request body.

- [ ] **Step 1: Write failing provider tests using the verified HTTP contract**

Mock `fetch` and assert that registration sends `model: 'voice-enrollment'`, `action: 'create_voice'`, target model `qwen-audio-3.0-tts-flash`, a 10-character alphanumeric prefix, a signed `url`, and only explicit `language_hints`. Add cases for:

```ts
await expect(queryQwenAudioVoice({ voiceId: 'voice-1' }))
  .resolves.toMatchObject({ status: 'deploying' })
await expect(queryQwenAudioVoice({ voiceId: 'voice-1' }))
  .resolves.toMatchObject({ status: 'ok' })
await expect(deleteQwenAudioVoice('missing-voice'))
  .rejects.toMatchObject({ code: 'VOICE_NOT_FOUND' })
```

Add a legacy regression asserting `registerVoiceClone` still sends the exact old `qwen-voice-enrollment` base64 request for an explicitly legacy call.

- [ ] **Step 2: Run the provider tests to verify they fail**

Run: `npx vitest run src/lib/ai/__tests__/dashscope-qwen-audio-voice-clones.test.ts src/lib/ai/__tests__/dashscope-voice-clone.test.ts`

Expected: FAIL because the Qwen-Audio adapter module and dispatch API do not exist.

- [ ] **Step 3: Implement the adapter and one dispatch boundary**

Export this interface from the new module:

```ts
export interface QwenAudioRegistration {
  voiceId: string
  model: 'qwen-audio-3.0-tts-flash'
  status: 'deploying' | 'ok'
  requestId: string
}

export async function registerQwenAudioVoice(options: {
  signedAudioUrl: string
  prefix: string
  languageHint: 'en' | 'ms'
  deadlineMs: number
}): Promise<QwenAudioRegistration>

export async function queryQwenAudioVoice(options: { voiceId: string; deadlineMs?: number }): Promise<{ status: VoiceCloneProviderStatus; requestId: string }>
export async function deleteQwenAudioVoice(voiceId: string, options?: { signal?: AbortSignal }): Promise<string>
export async function synthesizeQwenAudioCloneSpeech(options: { text: string; voiceId: string; deadlineMs?: number }): Promise<SynthesizeResult>
```

Make a single adapter-aware helper in `dashscope-tts.ts` for delete and synthesis dispatch. Keep `registerVoiceClone`, `listDashScopeVoices`, and `deleteDashScopeVoice` as legacy-only compatibility exports; do not silently route them to Qwen-Audio.

- [ ] **Step 4: Run focused provider tests**

Run: `npx vitest run src/lib/ai/__tests__/dashscope-qwen-audio-voice-clones.test.ts src/lib/ai/__tests__/dashscope-voice-clone.test.ts`

Expected: PASS, including exact legacy request compatibility and Qwen-Audio status/deletion handling.

- [ ] **Step 5: Commit the isolated adapter**

```bash
git add src/lib/ai/dashscope-qwen-audio-voice-clones.ts src/lib/ai/dashscope-tts.ts src/lib/ai/__tests__/dashscope-qwen-audio-voice-clones.test.ts src/lib/ai/__tests__/dashscope-voice-clone.test.ts
git commit -m "feat: add Qwen-Audio voice clone adapter"
```

### Task 4: Make registration, asynchronous readiness, and billing atomic

**Files:**
- Modify: `src/app/api/voices/route.ts`
- Create: `src/app/api/voices/[id]/refresh/route.ts`
- Modify: `src/app/api/cron/reap-stranded-tasks/route.ts`
- Modify: `supabase/migrations/20260821001000_qwen_audio_voice_clone_adapter.sql`
- Test: `src/app/api/voices/__tests__/route.test.ts`
- Test: `src/app/api/voices/__tests__/refresh-route.test.ts`
- Test: `src/app/api/cron/reap-stranded-tasks/route.test.ts`
- Test: `__tests__/integration/voice-clone-billing-ledger.test.ts`

**Consumes:** The adapter contract from Tasks 2–3 and the existing `voice_clone_billing` reservation/commit/release RPCs.

**Produces:** A pending Qwen-Audio clone with a durable provider ID, an owner-only status transition, and exactly-once reservation settlement.

- [ ] **Step 1: Write failing lifecycle and credit tests**

Add cases covering this state table:

| Provider result | Clone state | Billing result |
| --- | --- | --- |
| `DEPLOYING` | `registering` | reservation remains |
| `OK` | `ready` | `commit_voice_clone_charge` once |
| rejection/missing voice | `failed` | `release_voice_clone_reservation` once |
| unknown/timeout | `registering` or existing reconciliation state | never auto-charge |

Assert that a legacy row still uses `deleteDashScopeVoice`; a Qwen-Audio row uses `deleteQwenAudioVoice`. Assert a caller cannot refresh another publisher's voice and that a duplicate refresh never creates a second debit.

- [ ] **Step 2: Run failing lifecycle tests**

Run: `npx vitest run src/app/api/voices/__tests__/route.test.ts src/app/api/voices/__tests__/refresh-route.test.ts src/app/api/cron/reap-stranded-tasks/route.test.ts __tests__/integration/voice-clone-billing-ledger.test.ts`

Expected: FAIL because no refresh endpoint or async Qwen-Audio billing transition exists.

- [ ] **Step 3: Implement registration selection and the refresh endpoint**

In `POST /api/voices`, select `qwen_audio` only when `QWEN_AUDIO_VOICE_CLONING_ENABLED === 'true'`; otherwise retain the legacy adapter. For Qwen-Audio:

1. Persist the clone and reserve its approved credit amount using the existing idempotent flow.
2. Generate a 10-minute-or-less signed URL only after the private sample is durably stored.
3. Call `registerQwenAudioVoice`, durably persist `provider_adapter`, `dashscope_voice_id`, `dashscope_model`, and `provider_status`, then return `registering` unless the provider already reports `OK`.
4. On `OK`, use the current commit RPC; on a confirmed rejection, use the current release RPC. Preserve the existing indeterminate/reconciliation path for lost responses.

Implement `POST /api/voices/[id]/refresh` with `resolveWorkspaceActor()` ownership verification. It queries only a registering Qwen-Audio row, then performs the same idempotent commit/release transition. It returns the same browser-safe `StudioClonedVoice` shape as the existing route; never return provider IDs, signed URLs, storage paths, or provider response bodies.

Extend the reaper to query stale Qwen-Audio deployments before it releases a reservation. It must release only a confirmed provider absence/rejection; an unavailable provider remains reconciliation-required, matching the existing unknown-outcome safety model.

- [ ] **Step 4: Run focused API, cron, and ledger tests**

Run: `npx vitest run src/app/api/voices/__tests__/route.test.ts src/app/api/voices/__tests__/refresh-route.test.ts src/app/api/cron/reap-stranded-tasks/route.test.ts __tests__/integration/voice-clone-billing-ledger.test.ts`

Expected: PASS. Confirm the route tests show one commit at most, one release at most, and no final debit before `OK`.

- [ ] **Step 5: Commit lifecycle and billing integration**

```bash
git add src/app/api/voices/route.ts src/app/api/voices/[id]/refresh/route.ts src/app/api/cron/reap-stranded-tasks/route.ts supabase/migrations/20260821001000_qwen_audio_voice_clone_adapter.sql src/app/api/voices/__tests__/route.test.ts src/app/api/voices/__tests__/refresh-route.test.ts src/app/api/cron/reap-stranded-tasks/route.test.ts __tests__/integration/voice-clone-billing-ledger.test.ts
git commit -m "feat: settle Qwen-Audio clone billing on readiness"
```

### Task 5: Route every supported clone synthesis caller by stored adapter

**Files:**
- Modify: `src/lib/ai/studio-voice-synthesis.ts`
- Modify: `src/app/api/ai-voice/route.ts`
- Modify: `src/lib/brand/brand-identity.ts`
- Modify: `src/lib/automation/pipeline.ts`
- Modify: `src/lib/ai/tts-provider.ts`
- Test: `src/lib/ai/__tests__/studio-voice-synthesis.test.ts`
- Test: `src/app/api/ai-voice/__tests__/route.test.ts`
- Test: `src/app/dashboard/ai-voice/page.test.tsx`

**Consumes:** `VoiceCloneProviderAdapter` and adapter-aware synthesis dispatch from Task 3.

**Produces:** Each accepted clone synthesis request carries its stored adapter; historical clones remain Qwen3-compatible and Qwen-Audio clones use their target model.

- [ ] **Step 1: Write failing synthesis-routing tests**

Add two cases that pass the same text and different clone adapters:

```ts
await synthesizeStudioVoice('Legacy clone text', {
  type: 'clone', dashscopeVoiceId: 'legacy-1', model: 'qwen3-tts-vc-2026-01-22', providerAdapter: 'qwen_tts_legacy',
}, deadline)

await synthesizeStudioVoice('Qwen Audio clone text', {
  type: 'clone', dashscopeVoiceId: 'audio-1', model: 'qwen-audio-3.0-tts-flash', providerAdapter: 'qwen_audio',
}, deadline)
```

Assert that the first calls only the legacy client and the second only the Qwen-Audio client. Add API-route tests rejecting a non-ready or adapter/model-mismatched cloned voice before billing audio generation.

- [ ] **Step 2: Run failing synthesis tests**

Run: `npx vitest run src/lib/ai/__tests__/studio-voice-synthesis.test.ts src/app/api/ai-voice/__tests__/route.test.ts src/app/dashboard/ai-voice/page.test.tsx`

Expected: FAIL because the resolved clone type does not carry an adapter.

- [ ] **Step 3: Thread the adapter through the existing clone selection flow**

Extend the clone selection shape exactly once:

```ts
export type ResolvedStudioVoice =
  | { type: 'stock'; voiceId: string }
  | { type: 'clone'; dashscopeVoiceId: string; model: string; providerAdapter: VoiceCloneProviderAdapter }
```

Every database read that presently selects `dashscope_voice_id, dashscope_model, status` must additionally select `provider_adapter`. Validate that the row's adapter/model combination is legal before constructing `VoiceConfig`; do not accept an adapter supplied by the browser. Route synthesis through the adapter-aware helper. Keep the same clone text/chunk/output limits and server-side word billing.

- [ ] **Step 4: Run focused synthesis tests**

Run: `npx vitest run src/lib/ai/__tests__/studio-voice-synthesis.test.ts src/app/api/ai-voice/__tests__/route.test.ts src/app/dashboard/ai-voice/page.test.tsx`

Expected: PASS for both adapters, with legacy Qwen3 behaviour unchanged.

- [ ] **Step 5: Commit synthesis compatibility**

```bash
git add src/lib/ai/studio-voice-synthesis.ts src/app/api/ai-voice/route.ts src/lib/brand/brand-identity.ts src/lib/automation/pipeline.ts src/lib/ai/tts-provider.ts src/lib/ai/__tests__/studio-voice-synthesis.test.ts src/app/api/ai-voice/__tests__/route.test.ts src/app/dashboard/ai-voice/page.test.tsx
git commit -m "feat: route cloned synthesis by DashScope adapter"
```

### Task 6: Update the clone form and pending-card behaviour

**Files:**
- Modify: `src/components/ai-voice/VoiceCloneSheet.tsx`
- Modify: `src/components/ai-voice/VoiceLibrary.tsx`
- Modify: `src/components/ai-voice/VoiceStudio.tsx`
- Test: `src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx`
- Test: `src/components/ai-voice/__tests__/VoiceLibrary.test.tsx`
- Test: `src/components/ai-voice/__tests__/VoiceStudio.test.tsx`

**Consumes:** `POST /api/voices/[id]/refresh` and the browser-safe pending/ready/failed response shape from Task 4.

**Produces:** An explicit sample-language choice and an accessible pending state that refreshes provider status without treating a pending clone as selectable.

- [ ] **Step 1: Write failing user-interface tests**

Add tests that:

```tsx
expect(screen.getByLabelText('Language spoken in this recording')).toBeVisible()
await user.selectOptions(screen.getByLabelText('Language spoken in this recording'), 'ms')
expect(postedBody.languageHint).toBe('ms')
```

Add library tests where a registering Qwen-Audio clone triggers its own refresh route, stays unselectable during `DEPLOYING`, announces “still preparing”, and becomes selectable only after a returned ready row. Assert no browser request includes a provider ID, audio path, or signed URL.

- [ ] **Step 2: Run failing component tests**

Run: `npx vitest run src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx src/components/ai-voice/__tests__/VoiceLibrary.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx`

Expected: FAIL because the language choice and refresh endpoint call do not exist.

- [ ] **Step 3: Implement the minimal user-facing changes**

Add a required select labelled `Language spoken in this recording` with values `en` (English) and `ms` (Bahasa Melayu). Send the selected `languageHint` to the server; the server validates this two-value allowlist. Do not ask for ethnicity or infer it from the recording.

Keep the existing poll timing, but make the poller's refresh callback call the explicit refresh route for Qwen-Audio pending clones before it reloads the safe library list. Use plain copy: “Your voice is still being prepared. We’ll make it available once it is ready.” Keep registering/deleting/ambiguous clones unavailable for selection and preserve all existing error/refund copy.

- [ ] **Step 4: Run focused UI tests**

Run: `npx vitest run src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx src/components/ai-voice/__tests__/VoiceLibrary.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx`

Expected: PASS, including no-select-until-ready and no sensitive provider data in browser responses.

- [ ] **Step 5: Commit the UI changes**

```bash
git add src/components/ai-voice/VoiceCloneSheet.tsx src/components/ai-voice/VoiceLibrary.tsx src/components/ai-voice/VoiceStudio.tsx src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx src/components/ai-voice/__tests__/VoiceLibrary.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx
git commit -m "feat: show Qwen-Audio clone readiness safely"
```

### Task 7: Stage the rollout, prove rollback, and document support operations

**Files:**
- Modify: `docs/reference/dashscope-qwen-audio-voice-cloning-pilot.md`
- Modify: `docs/reference/credit-pricing.md`
- Create: `docs/runbooks/qwen-audio-voice-clone-operations.md`
- Test: the complete focused suite from Tasks 2–6

**Consumes:** A committed implementation, Task 1 GO record, and the approved integer credit amount.

**Produces:** A staged release sequence where turning the flag off only reverts new creation; both ready legacy and ready Qwen-Audio clones continue working.

- [ ] **Step 1: Document exact support and rollback commands**

Write a runbook containing:

1. The server environment flag `QWEN_AUDIO_VOICE_CLONING_ENABLED=false` as the immediate creation rollback.
2. The query fields needed to identify pending Qwen-Audio rows (`provider_adapter = 'qwen_audio'`, `status = 'registering'`, `provider_status`).
3. How to invoke the existing reaper safely rather than issuing ad-hoc credit updates.
4. The rule that historical `qwen_tts_legacy` rows must not be re-enrolled automatically.
5. The escalation path for provider statuses that cannot be confirmed, preserving the reservation and the current reconciliation alert flow.

- [ ] **Step 2: Set and test staging configuration**

Deploy the migration and code with `QWEN_AUDIO_VOICE_CLONING_ENABLED=false`. Confirm the default path still creates one legacy clone in staging without changing its request body. Set the flag to `true`, create one disposable Qwen-Audio clone with the Task 1 evidence procedure, verify ready synthesis and one final debit, then delete it.

- [ ] **Step 3: Prove rollback without touching ready voices**

Set `QWEN_AUDIO_VOICE_CLONING_ENABLED=false` again. Verify a new request selects the legacy adapter while the staged Qwen-Audio row (created before deletion) and a legacy row both remain synthesizable by their stored adapters. Confirm no sample bucket policy changed.

- [ ] **Step 4: Run the full relevant suite**

Run:

```bash
npx vitest run src/lib/ai/__tests__/voice-clones.test.ts src/lib/ai/__tests__/voice-clone-storage.test.ts src/lib/ai/__tests__/dashscope-voice-clone.test.ts src/lib/ai/__tests__/dashscope-qwen-audio-voice-clones.test.ts src/lib/ai/__tests__/studio-voice-synthesis.test.ts src/app/api/voices/__tests__/route.test.ts src/app/api/voices/__tests__/refresh-route.test.ts src/app/api/voices/__tests__/id-route.test.ts src/app/api/ai-voice/__tests__/route.test.ts src/app/api/cron/reap-stranded-tasks/route.test.ts src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx src/components/ai-voice/__tests__/VoiceLibrary.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx __tests__/integration/voice-clone-billing-ledger.test.ts
```

Expected: PASS. Run `npm run build` before production release.

- [ ] **Step 5: Commit release documentation**

```bash
git add docs/reference/dashscope-qwen-audio-voice-cloning-pilot.md docs/reference/credit-pricing.md docs/runbooks/qwen-audio-voice-clone-operations.md
git commit -m "docs: add Qwen-Audio clone rollout runbook"
```

## Review checklist

- [ ] The paid pilot proves the exact Singapore protocol, short-lived signed-URL fetch, status handling, deletion, and cost before code enables the new provider.
- [ ] New creation is feature-flagged; existing Qwen3 rows use their explicit legacy adapter and are never auto-re-enrolled.
- [ ] A final debit happens only after `OK`; all rejection, timeout, and unknown-outcome paths preserve the current idempotent billing/reconciliation invariants.
- [ ] No private recording URL, storage path, provider ID, or provider error body reaches the browser or logs.
- [ ] Every clone synthesis consumer selects an adapter from the server-owned row, not client input.
- [ ] Rollback changes new creation only and leaves both kinds of ready clone usable.
