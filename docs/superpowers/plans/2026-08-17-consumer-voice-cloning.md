# Consumer Voice Cloning Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let every signed-in consumer create a five-credit voice clone inside AI Voice, manage it in a My Voices library, and use it for normally priced voiceover generation.

**Architecture:** Extend the existing `cloned_voices`, `/api/voices`, DashScope clone, AI Voice billing, and stranded-work reaper paths. The browser sends stable clone record IDs; the server owns price, ownership checks, provider IDs, synthesis routing, storage, and refunds. The UI adds two focused components—a guided clone sheet and a voice library—then integrates them into the existing `VoiceStudio` without changing enterprise Brand Setup.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Supabase/Postgres, DashScope Qwen3-TTS, ILMU TTS, Vitest, Testing Library, Radix Sheet, MediaRecorder.

## Global Constraints

- Voice cloning is visible to every signed-in account; do not add a plan or Mission Control gate.
- Creating a clone always costs exactly `5` credits; generating audio retains the existing word-based Voice Studio price.
- Record and Upload receive equal visual weight.
- The consumer never enters or receives a DashScope voice ID or `preferred_name`.
- Consent capture, proof of permission, voice sharing, public discovery, and a separate settings page are out of scope.
- Reuse `cloned_voices`, `/api/voices`, `registerVoiceClone()`, the DashScope clone synthesizer, and `WorkspaceClonedVoices`; keep public stock previews in `voice-samples` and store consumer originals in a new private `voice-clone-samples` bucket.
- Use Editorial product tokens only: cream/white/ink/rule/rust; no raw Tailwind colors, gradients, or shadows.
- Validate before charging; after a confirmed charge, every failure path must call a clone-specific idempotent refund.
- Never reuse `refund_voice_credits`; its guard is hardcoded to `ai_voice_generations`.
- Keep reference audio private and expose only one-hour signed URLs.
- Do not add dependencies; use the existing Radix Sheet, browser `MediaRecorder`, and audio helpers.
- The migration is a deploy gate: database columns and `refund_clone_credits` must exist before application code ships.
- Provision the private Storage bucket through `supabase/infrastructure/`, not a public-schema migration; the local migration replay harness does not create the `storage` schema.
- Treat `cloned_voices` as a server-managed billing/provider table: revoke authenticated writes and raw-row reads, authenticate with the user client, then perform owned lifecycle operations with the service client and explicit `publisher_id` filters.
- A clone create request carries a browser-generated clone UUID that is reused on retry. The server uses it as the owned row ID and credit dedupe key so an ambiguous response cannot create a second charge.
- A refund is valid only when the matching debit transaction exists, and registration recovery must claim an eligible non-ready row before refunding so it cannot race a successful registration.
- Persist cleanup coordinates before each external side effect, bound clone registration with a deadline/refund headroom, and never surface raw provider error text.
- Before external deletion, transition a clone out of `ready`; only ready owned rows can be synthesized or linked. Provider/storage absence is idempotent success on deletion retry.
- AI Voice is the sole clone creation and management surface. Brand Setup remains a ready-clone linker and must not expose the legacy `preferred_name` creator.
- Use one safe server-row mapper for API and SSR consumers, reuse shared WAV parsing, and apply an explicit clone-specific input/output bound rather than assuming ILMU timing or MP3 size.
- Source deletion from the old public bucket is an irreversible deployment operation and is not part of local implementation verification without explicit deployment authority.

---

## File map

### New files

- `supabase/migrations/20260818_consumer_voice_cloning_credits.sql` — clone charge fields, generation label snapshot, lifecycle constraints, hardened grants, and the idempotent clone refund RPC.
- `supabase/infrastructure/20260818_ensure_voice_clone_samples_bucket.sql` — private clone-sample bucket and storage constraints, provisioned before application deployment.
- `src/lib/ai/voice-clones.ts` — shared five-credit constant, consumer clone types, typed selection contract, and provider-name derivation.
- `src/lib/ai/__tests__/voice-clones.test.ts` — shared contract and provider-name tests.
- `src/lib/credits/refund-clone-credits.ts` — service-only refund wrapper and operations alerting.
- `src/lib/credits/__tests__/refund-clone-credits.test.ts` — refund success, replay, RPC error, and throw coverage.
- `scripts/migrate-voice-clone-samples.ts` — idempotently copy existing clone originals from the public preview bucket to the private clone bucket, then delete sources only in an explicit cleanup pass.
- `src/app/api/voices/__tests__/route.test.ts` — list/create billing and failure-path tests.
- `src/app/api/voices/__tests__/id-route.test.ts` — rename/delete ownership and cleanup tests.
- `src/lib/ai/studio-voice-synthesis.ts` — one adapter that returns normalized ILMU MP3 or chunked DashScope WAV output.
- `src/lib/ai/__tests__/studio-voice-synthesis.test.ts` — stock/clone routing, chunking, concatenation, and timeout tests.
- `src/components/ai-voice/VoiceCloneSheet.tsx` — the three-step name/capture/review flow.
- `src/components/ai-voice/VoiceLibrary.tsx` — empty, registering, ready, failed, rename, delete, and preview states.
- `src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx` — guided flow, record/upload, cleanup, and pricing tests.
- `src/components/ai-voice/__tests__/VoiceLibrary.test.tsx` — state, selection, rename, delete, and refund-copy tests.
- `src/components/workspace/brand/__tests__/WorkspaceClonedVoices.test.tsx` — enterprise Brand Setup compatibility with the safe clone response.

### Modified files

- `src/types/database.ts` — regenerated `cloned_voices` credit/error fields and `ai_voice_generations.voice_label`.
- `src/app/api/voices/route.ts` — owned list with signed previews and charged clone registration.
- `src/app/api/voices/[id]/route.ts` — rename and strict delete lifecycle.
- `src/app/api/cron/reap-stranded-tasks/route.ts` — stale `registering` clone refund sweep.
- `src/app/api/cron/reap-stranded-tasks/route.test.ts` — clone sweep tests.
- `src/lib/ai/dashscope-tts.ts` — deadline-aware clone synthesis fetches.
- `src/app/api/ai-voice/route.ts` — typed stock/clone resolution and synthesis adapter.
- `src/app/api/ai-voice/__tests__/route.test.ts` — ownership, routing, file type, and refund tests.
- `src/lib/ai/ai-voice-models.ts` — generated-history voice snapshot field and selection-friendly types.
- `src/app/dashboard/ai-voice/page.tsx` — initial owned clone load and signed sample URLs.
- `src/components/ai-voice/VoiceStudio.tsx` — My Voices integration and typed active selection.
- `src/components/ai-voice/VoiceHistoryList.tsx` — stable clone display-name snapshots.
- `src/components/ai-voice/__tests__/VoiceStudio.test.tsx` — integration and selection tests.
- `src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx` — clone label snapshot coverage.
- `src/components/workspace/brand/WorkspaceClonedVoices.tsx` — consume `StudioClonedVoice` as a ready-clone linker and remove the legacy clone creator without changing workspace linking.

---

### Task 1: Add the clone domain contract and credit foundation

**Files:**
- Create: `src/lib/ai/voice-clones.ts`
- Create: `src/lib/ai/__tests__/voice-clones.test.ts`
- Create: `supabase/migrations/20260818_consumer_voice_cloning_credits.sql`
- Modify: `src/types/database.ts`
- Create: `src/lib/credits/refund-clone-credits.ts`
- Create: `src/lib/credits/__tests__/refund-clone-credits.test.ts`
- Create: `scripts/migrate-voice-clone-samples.ts`

**Interfaces:**
- Produces: `VOICE_CLONE_COST`, `StudioVoiceSelection`, `StudioClonedVoice`, `deriveCloneProviderName()`.
- Produces: `refundCloneCredits(serviceClient, cloneId, publisherId, creditsCharged, reason): Promise<boolean>`.
- Produces DB fields: `credits_charged`, `credits_refunded`, `error_code` on `cloned_voices`, plus nullable `voice_label` on `ai_voice_generations`.
- Produces the private `voice-clone-samples` storage bucket; `voice-samples` remains the public stock-preview bucket.

- [ ] **Step 1: Write failing contract and refund tests**

```ts
// src/lib/ai/__tests__/voice-clones.test.ts
import { describe, expect, it } from 'vitest'
import { deriveCloneProviderName, VOICE_CLONE_COST } from '../voice-clones'

describe('voice clone contract', () => {
  it('charges five credits', () => expect(VOICE_CLONE_COST).toBe(5))
  it('derives a legal stable provider name without exposing user text', () => {
    const name = deriveCloneProviderName('123e4567-e89b-12d3-a456-426614174000')
    expect(name).toBe('a47_123e4567e89b')
    expect(name).toMatch(/^[a-zA-Z0-9_]{1,16}$/)
  })
})
```

```ts
// src/lib/credits/__tests__/refund-clone-credits.test.ts
it('uses the clone-specific RPC and stored amount', async () => {
  const client = clientWithRpc({ data: 25, error: null })
  await expect(refundCloneCredits(client, 'clone-1', 'pub-1', 5, 'provider')).resolves.toBe(true)
  expect(client.rpc).toHaveBeenCalledWith('refund_clone_credits', {
    p_publisher_id: 'pub-1',
    p_amount: 5,
    p_description: 'Voice clone refund — provider — 5 credits — clone clone-1',
    p_clone_id: 'clone-1',
  })
})

it('treats the -1 replay sentinel as an idempotent no-op', async () => {
  await expect(refundCloneCredits(clientWithRpc({ data: -1, error: null }), 'c', 'p', 5, 'retry'))
    .resolves.toBe(false)
})
```

- [ ] **Step 2: Run the tests and verify they fail**

Run:

```bash
npm run test:run -- src/lib/ai/__tests__/voice-clones.test.ts src/lib/credits/__tests__/refund-clone-credits.test.ts
```

Expected: FAIL because both modules are missing.

- [ ] **Step 3: Implement the shared TypeScript contract**

```ts
// src/lib/ai/voice-clones.ts
export const VOICE_CLONE_COST = 5
export const VOICE_CLONE_MIN_SECONDS = 10
export const VOICE_CLONE_MAX_SECONDS = 60
export const VOICE_CLONE_MAX_BYTES = 10 * 1024 * 1024

export type StudioVoiceSelection =
  | { type: 'stock'; model: string; voiceId: string }
  | { type: 'clone'; cloneId: string }

export interface StudioClonedVoice {
  id: string
  name: string
  status: 'registering' | 'ready' | 'failed'
  sampleDurationSeconds: number | null
  sampleUrl: string | null
  creditsCharged: number
  creditsRefunded: boolean
  errorCode: 'validation' | 'provider' | 'timeout' | 'credit_indeterminate' | null
  errorMessage: string | null
  createdAt: string
}

export function deriveCloneProviderName(cloneId: string): string {
  return `a47_${cloneId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`
}
```

- [ ] **Step 4: Write the migration and regenerate the table type**

The migration must contain these exact money invariants and grants:

```sql
ALTER TABLE public.cloned_voices
  ADD COLUMN IF NOT EXISTS credits_charged integer NOT NULL DEFAULT 0
    CHECK (credits_charged >= 0),
  ADD COLUMN IF NOT EXISTS credits_refunded boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS error_code text
    CHECK (error_code IS NULL OR error_code IN (
      'validation', 'provider', 'timeout', 'credit_indeterminate'
    ));

ALTER TABLE public.ai_voice_generations
  ADD COLUMN IF NOT EXISTS voice_label text;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'voice-clone-samples',
  'voice-clone-samples',
  false,
  10485760,
  ARRAY['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/webm', 'audio/aac']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE OR REPLACE FUNCTION public.refund_clone_credits(
  p_publisher_id uuid,
  p_amount integer,
  p_description text DEFAULT 'Voice clone refund',
  p_clone_id uuid DEFAULT NULL
) RETURNS integer AS $$
DECLARE v_new_balance integer;
BEGIN
  IF p_amount <= 0 THEN RAISE EXCEPTION 'Amount must be positive'; END IF;
  IF p_clone_id IS NOT NULL THEN
    UPDATE public.cloned_voices
      SET credits_refunded = true, updated_at = now()
      WHERE id = p_clone_id
        AND publisher_id = p_publisher_id
        AND credits_refunded = false;
    IF NOT FOUND THEN RETURN -1; END IF;
  END IF;
  UPDATE public.credits
    SET balance = balance + p_amount, updated_at = now()
    WHERE publisher_id = p_publisher_id
    RETURNING balance INTO v_new_balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'Credits row not found for publisher'; END IF;
  INSERT INTO public.credit_transactions
    (publisher_id, type, amount, description, related_run_id, balance_after)
    VALUES (p_publisher_id, 'refund', p_amount, p_description, NULL, v_new_balance);
  RETURN v_new_balance;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE EXECUTE ON FUNCTION public.refund_clone_credits FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_clone_credits TO service_role;
```

Update `src/types/database.ts` so the `cloned_voices` Row/Insert/Update shapes contain the three columns with the same nullability and `ai_voice_generations` contains nullable `voice_label`.

- [ ] **Step 5: Implement the refund wrapper**

Mirror `refund-voice-credits.ts`, but call only `refund_clone_credits`, use the stored amount, return `false` for `-1`, RPC errors, throws, and non-positive amounts, and call `reportRefundFailure` with `table: 'cloned_voices'` on genuine failures.

```ts
export async function refundCloneCredits(
  serviceClient: SupabaseClient,
  cloneId: string,
  publisherId: string,
  creditsCharged: number,
  reason: string,
): Promise<boolean>
```

- [ ] **Step 6: Add the idempotent existing-sample copy script**

The script accepts `--apply` and `--delete-source` separately. Default is dry-run. It reads `cloned_voices.ref_audio_path`, never prints audio or credentials, copies the same object path from `voice-samples` to `voice-clone-samples`, verifies the destination byte length, and deletes the public source only when both flags are present and verification passed.

```ts
const apply = process.argv.includes('--apply')
const deleteSource = process.argv.includes('--delete-source')
if (deleteSource && !apply) throw new Error('--delete-source requires --apply')

for (const row of rows.filter((value) => value.ref_audio_path)) {
  const path = row.ref_audio_path as string
  if (!apply) {
    console.log(JSON.stringify({ cloneId: row.id, path, action: 'copy' }))
    continue
  }
  const { data: source, error: downloadError } = await client.storage.from('voice-samples').download(path)
  if (downloadError || !source) throw new Error(`download failed for clone ${row.id}`)
  const bytes = new Uint8Array(await source.arrayBuffer())
  const extension = path.split('.').pop()?.toLowerCase()
  const fallbackTypes: Record<string, string> = {
    wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', webm: 'audio/webm', aac: 'audio/aac',
  }
  const contentType = source.type || (extension ? fallbackTypes[extension] : undefined)
  if (!contentType) throw new Error(`unknown MIME type for clone ${row.id}`)
  const { error: uploadError } = await client.storage.from('voice-clone-samples').upload(path, bytes, {
    contentType,
    upsert: true,
  })
  if (uploadError) throw new Error(`upload failed for clone ${row.id}`)
  const { data: copied } = await client.storage.from('voice-clone-samples').download(path)
  if (!copied || copied.size !== bytes.byteLength) throw new Error(`verification failed for clone ${row.id}`)
  if (deleteSource) {
    const { error: removeError } = await client.storage.from('voice-samples').remove([path])
    if (removeError) throw new Error(`source cleanup failed for clone ${row.id}`)
  }
}
```

- [ ] **Step 7: Run focused tests and RPC guard**

```bash
npm run test:run -- src/lib/ai/__tests__/voice-clones.test.ts src/lib/credits/__tests__/refund-clone-credits.test.ts
npm run lint:rpc-guard
```

Expected: PASS.

- [ ] **Step 8: Commit the foundation**

```bash
git add supabase/migrations/20260818_consumer_voice_cloning_credits.sql src/types/database.ts src/lib/ai/voice-clones.ts src/lib/ai/__tests__/voice-clones.test.ts src/lib/credits/refund-clone-credits.ts src/lib/credits/__tests__/refund-clone-credits.test.ts scripts/migrate-voice-clone-samples.ts
git commit -m "feat(voice): add clone credit foundation"
```

---

### Task 2: Make clone management owned, billed, and consumer-safe

**Files:**
- Create: `src/app/api/voices/__tests__/route.test.ts`
- Create: `src/app/api/voices/__tests__/id-route.test.ts`
- Modify: `src/app/api/voices/route.ts`
- Modify: `src/app/api/voices/[id]/route.ts`

**Interfaces:**
- Consumes: `VOICE_CLONE_COST`, `deriveCloneProviderName()`, `refundCloneCredits()`.
- Produces: `GET /api/voices -> { voices: StudioClonedVoice[] }` with signed sample URLs.
- Produces: `POST /api/voices` multipart create; `PATCH /api/voices/:id` rename; strict `DELETE /api/voices/:id`.

- [ ] **Step 1: Write failing create/list tests**

Cover these exact outcomes in `route.test.ts`:

```ts
it.each([
  ['audio/ogg', 400],
  ['audio/mpeg', 200],
])('validates %s before deducting', async (mime, expectedStatus) => {
  const res = await POST(cloneRequest({ mimeType: mime }))
  expect(res.status).toBe(expectedStatus)
  if (expectedStatus === 400) expect(mockRpc).not.toHaveBeenCalled()
})

it('derives preferred_name and deducts exactly five credits', async () => {
  const res = await POST(cloneRequest())
  expect(res.status).toBe(200)
  expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({
    publisher_id: 'user-1',
    preferred_name: 'a47_123e4567e89b',
    credits_charged: 5,
    status: 'registering',
  }))
  expect(mockRpc).toHaveBeenCalledWith('deduct_credits', expect.objectContaining({
    p_amount: 5,
    p_dedupe_id: '123e4567-e89b-12d3-a456-426614174000',
    p_related_id: null,
  }))
})

it('keeps an indeterminate-deduction row and never calls the provider', async () => {
  mockRpc.mockResolvedValue({ data: null, error: { message: 'network reply lost' } })
  const res = await POST(cloneRequest())
  expect(res.status).toBe(500)
  expect(mockRegister).not.toHaveBeenCalled()
  expect(mockDeleteRow).not.toHaveBeenCalled()
  expect(mockUpdate).toHaveBeenCalledWith(expect.objectContaining({
    status: 'failed', error_code: 'credit_indeterminate',
  }))
})

it('refunds a confirmed charge when registration fails', async () => {
  mockRegister.mockRejectedValue(new Error('provider failed'))
  await POST(cloneRequest())
  expect(mockRefundClone).toHaveBeenCalledWith(expect.anything(), 'clone-1', 'user-1', 5, 'provider')
})
```

Also assert GET filters `publisher_id`, never returns `dashscope_voice_id`/`preferred_name`, and signs only owned `voice-clone-samples` paths for one hour.

- [ ] **Step 2: Write failing rename/delete tests**

```ts
it('PATCH renames only an owned clone without re-registering or charging', async () => {
  const res = await PATCH(jsonRequest({ name: 'Maya News' }), { params: idParams('clone-1') })
  expect(res.status).toBe(200)
  expect(mockUpdate).toHaveBeenCalledWith({ name: 'Maya News', updated_at: expect.any(String) })
  expect(mockDeleteProvider).not.toHaveBeenCalled()
})

it('DELETE does not remove the row when provider cleanup fails', async () => {
  mockDeleteProvider.mockRejectedValue(new Error('provider unavailable'))
  const res = await DELETE(request, { params: idParams('clone-1') })
  expect(res.status).toBe(502)
  expect(mockDeleteRow).not.toHaveBeenCalled()
})
```

Include 401, cross-owner 404, blank/over-100-character rename, storage cleanup failure, successful deletion, and ON DELETE SET NULL workspace-link behavior.

- [ ] **Step 3: Run route tests and verify failure**

```bash
npm run test:run -- src/app/api/voices/__tests__/route.test.ts src/app/api/voices/__tests__/id-route.test.ts
```

Expected: FAIL because creation is unbilled, GET leaks provider fields, PATCH is absent, and DELETE treats cleanup failures as success.

- [ ] **Step 4: Implement the billed creation lifecycle**

In `POST /api/voices`, preserve the existing MIME and size allowlist, add the server-derived provider name, and order the money path exactly:

```ts
const cloneId = crypto.randomUUID()
const preferredName = deriveCloneProviderName(cloneId)
// validate name/file first
// insert registering row with id + credits_charged: VOICE_CLONE_COST
// deduct_credits with p_dedupe_id: cloneId
// upload private sample to voice-clone-samples
// registerVoiceClone({ audioBuffer, mimeType, preferredName, refText })
// CAS update registering -> ready
```

On insufficient credits, delete the uncharged row and return `402 { required: 5 }`. On any other deduction error, keep the row, mark `credit_indeterminate`, alert with clone ID, and do not call storage/provider. After a confirmed charge, refund with `refundCloneCredits()` for upload, provider, or finalize failure and persist only verified refund state.

Return the safe mapped clone record on both ready success and any failure that retains a row, so the UI can replace its temporary Creating card with the durable Ready or Failed card. Track the uploaded path and provider voice ID locally; on failure after either side effect, attempt idempotent provider/storage cleanup before returning. Treat provider `not found` during cleanup as success and alert operations if a real cleanup error leaves an orphan.

- [ ] **Step 5: Implement the consumer-safe list, rename, and delete responses**

Map DB rows to `StudioClonedVoice`; never spread the raw row into JSON. Add `PATCH` name validation. In DELETE, perform provider then storage cleanup, treat provider `not found` as already deleted, and retain the DB row for any other cleanup failure so a retry still has the storage path and provider ID. Delete the row only after both external resources are confirmed absent.

- [ ] **Step 6: Run route tests and RPC guard**

```bash
npm run test:run -- src/app/api/voices/__tests__/route.test.ts src/app/api/voices/__tests__/id-route.test.ts
npm run lint:rpc-guard
```

Expected: PASS.

- [ ] **Step 7: Commit the API lifecycle**

```bash
git add src/app/api/voices/route.ts 'src/app/api/voices/[id]/route.ts' src/app/api/voices/__tests__/route.test.ts src/app/api/voices/__tests__/id-route.test.ts
git commit -m "feat(voice): bill and manage consumer clones"
```

---

### Task 3: Reap interrupted clone registrations safely

**Files:**
- Modify: `src/app/api/cron/reap-stranded-tasks/route.ts`
- Modify: `src/app/api/cron/reap-stranded-tasks/route.test.ts`

**Interfaces:**
- Consumes: `refundCloneCredits()` and `cloned_voices.credits_*`.
- Produces: stale `registering` clones become `failed/error_code=timeout` after an idempotent refund attempt.

- [ ] **Step 1: Add failing reaper tests**

```ts
it('refunds stale registering clones before marking them failed', async () => {
  clonedVoiceRows.push({
    id: 'clone-1', publisher_id: 'pub-1', credits_charged: 5,
    credits_refunded: false, status: 'registering',
  })
  mockRefundClone.mockResolvedValue(true)
  await GET(cronRequest())
  expect(mockRefundClone).toHaveBeenCalledWith(expect.anything(), 'clone-1', 'pub-1', 5, 'timeout')
  expect(cloneUpdates).toContainEqual(expect.objectContaining({ status: 'failed', error_code: 'timeout' }))
})

it('does not double-refund an already-refunded stale clone', async () => {
  clonedVoiceRows.push({
    id: 'clone-2', publisher_id: 'pub-1', credits_charged: 5,
    credits_refunded: true, status: 'registering',
  })
  await GET(cronRequest())
  expect(mockRefundClone).not.toHaveBeenCalled()
})

it.each([
  ['ready', '2026-08-01T00:00:00.000Z'],
  ['failed', '2026-08-01T00:00:00.000Z'],
  ['registering', new Date().toISOString()],
])('does not touch %s clones created at %s', async (status, createdAt) => {
  clonedVoiceRows.push({ id: 'clone-3', publisher_id: 'pub-1', status, created_at: createdAt })
  await GET(cronRequest())
  expect(cloneUpdates).toHaveLength(0)
})
```

- [ ] **Step 2: Run the focused test and verify failure**

```bash
npm run test:run -- src/app/api/cron/reap-stranded-tasks/route.test.ts
```

Expected: FAIL because the reaper does not query `cloned_voices`.

- [ ] **Step 3: Add the bounded clone sweep**

Use `STRANDED_VOICE_MINUTES` and a separate `STRANDED_CLONE_BATCH` defaulting to 25. Query only `status = 'registering'` older than the same conservative 15-minute cutoff. Refund first, then CAS update `registering -> failed` with `error_message: 'Voice cloning was interrupted and did not finish.'`. Count refund failures in the cron response and logs.

- [ ] **Step 4: Run reaper and refund tests**

```bash
npm run test:run -- src/app/api/cron/reap-stranded-tasks/route.test.ts src/lib/credits/__tests__/refund-clone-credits.test.ts
```

Expected: PASS.

- [ ] **Step 5: Commit the reaper**

```bash
git add src/app/api/cron/reap-stranded-tasks/route.ts src/app/api/cron/reap-stranded-tasks/route.test.ts
git commit -m "fix(voice): refund stranded clone registrations"
```

---

### Task 4: Add a bounded stock/clone synthesis adapter

**Files:**
- Create: `src/lib/ai/studio-voice-synthesis.ts`
- Create: `src/lib/ai/__tests__/studio-voice-synthesis.test.ts`
- Modify: `src/lib/ai/dashscope-tts.ts`

**Interfaces:**
- Consumes: resolved stock or clone provider inputs; existing `ilmuSynthesize`, `synthesizeCloneSpeech`, `chunkTextForTTS`, `concatenateWavBuffers`.
- Produces:

```ts
export type ResolvedStudioVoice =
  | { type: 'stock'; voiceId: string }
  | { type: 'clone'; dashscopeVoiceId: string; model: string }

export interface StudioSynthesisResult {
  audio: ArrayBuffer
  extension: 'mp3' | 'wav'
  contentType: 'audio/mpeg' | 'audio/wav'
  durationSec: number | null
  providerModel: string
}

export function synthesizeStudioVoice(
  text: string,
  voice: ResolvedStudioVoice,
  deadlineMs: number,
): Promise<StudioSynthesisResult>
```

- [ ] **Step 1: Write failing adapter tests**

```ts
it('routes stock voices to ILMU MP3', async () => {
  const result = await synthesizeStudioVoice('Hello', { type: 'stock', voiceId: 'voice_1' }, future)
  expect(mockIlmu).toHaveBeenCalledWith('Hello', 'voice_1', 'mp3', { deadlineMs: future })
  expect(result).toMatchObject({ extension: 'mp3', contentType: 'audio/mpeg' })
})

it('chunks clone text at 500 characters and concatenates WAV output', async () => {
  await synthesizeStudioVoice('Sentence. '.repeat(100), {
    type: 'clone', dashscopeVoiceId: 'clone-provider-1', model: 'qwen3-tts-vc-2026-01-22',
  }, future)
  expect(mockCloneSynthesis.mock.calls.length).toBeGreaterThan(1)
  expect(mockConcat).toHaveBeenCalledOnce()
})

it('passes one shared deadline through every clone chunk', async () => {
  await synthesizeStudioVoice('Sentence. '.repeat(100), {
    type: 'clone', dashscopeVoiceId: 'clone-provider-1', model: 'qwen3-tts-vc-2026-01-22',
  }, future)
  for (const call of mockCloneSynthesis.mock.calls) {
    expect(call[0]).toEqual(expect.objectContaining({ deadlineMs: future }))
  }
})
```

- [ ] **Step 2: Run the adapter test and verify failure**

```bash
npm run test:run -- src/lib/ai/__tests__/studio-voice-synthesis.test.ts
```

Expected: FAIL because the adapter and deadline-aware DashScope option do not exist.

- [ ] **Step 3: Make DashScope clone synthesis deadline-aware**

Add `deadlineMs?: number` to the clone/synthesis options. Before each API and audio-download fetch, compute remaining time and attach `AbortSignal.timeout(remainingMs)`. Refuse a retry when the remaining deadline cannot cover its backoff. Tag deadline exhaustion as `[dashscope-timeout]` so the route classifies it without matching user/provider free text.

- [ ] **Step 4: Implement the synthesis adapter**

Stock calls ILMU exactly as today. Clone calls `chunkTextForTTS(text, 500)`, synthesizes chunks sequentially under one deadline, concatenates WAV buffers, and derives WAV duration from its `fmt` byte rate and `data` chunk. Return provider-specific extension/content type so storage metadata is truthful.

- [ ] **Step 5: Run adapter and existing provider tests**

```bash
npm run test:run -- src/lib/ai/__tests__/studio-voice-synthesis.test.ts src/lib/ai/__tests__/ilmu-tts.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit the adapter**

```bash
git add src/lib/ai/studio-voice-synthesis.ts src/lib/ai/__tests__/studio-voice-synthesis.test.ts src/lib/ai/dashscope-tts.ts
git commit -m "feat(voice): route studio synthesis by voice type"
```

---

### Task 5: Make AI Voice generation resolve owned clone IDs

**Files:**
- Modify: `src/lib/ai/ai-voice-models.ts`
- Modify: `src/app/api/ai-voice/route.ts`
- Modify: `src/app/api/ai-voice/__tests__/route.test.ts`

**Interfaces:**
- Consumes: `StudioVoiceSelection`, `synthesizeStudioVoice()`.
- Produces request body: `{ text: string; voice: StudioVoiceSelection }`.
- Produces generation snapshot field: `voice_label: string` on the response/type; add the matching nullable DB column in Task 1's migration before applying it.

- [ ] **Step 1: Add failing typed-selection route tests**

```ts
const STOCK = { text: 'Selamat pagi.', voice: { type: 'stock', model: 'ilmu-tts-v2', voiceId: 'voice_1' } }
const CLONE = { text: 'Selamat pagi.', voice: { type: 'clone', cloneId: 'clone-1' } }

it('rejects a browser-supplied provider ID', async () => {
  const res = await POST(req({ text: 'Hi', voice: { type: 'clone', cloneId: 'clone-1', dashscopeVoiceId: 'stolen' } }))
  expect(res.status).toBe(400)
})

it('404s a clone not owned by the caller before charging', async () => {
  mockOwnedCloneResult = { data: null, error: { code: 'PGRST116' } }
  const res = await POST(req(CLONE))
  expect(res.status).toBe(404)
  expect(mockRpc).not.toHaveBeenCalled()
})

it('resolves a ready owned clone and stores its display-name snapshot', async () => {
  mockOwnedCloneResult = { data: readyClone, error: null }
  await POST(req(CLONE))
  expect(mockStudioSynthesis).toHaveBeenCalledWith('Selamat pagi.', expect.objectContaining({
    type: 'clone', dashscopeVoiceId: readyClone.dashscope_voice_id,
  }), expect.any(Number))
  expect(inserted[0]).toMatchObject({ voice_id: 'clone-1', voice_label: 'Maya' })
})
```

Retain all existing billing, cap, indeterminate-deduction, provider failure, storage failure, finalize failure, quota alert, and refund tests for stock voices. Add clone WAV upload assertions (`.wav`, `audio/wav`).

- [ ] **Step 2: Run the route test and verify failure**

```bash
npm run test:run -- src/app/api/ai-voice/__tests__/route.test.ts
```

Expected: FAIL because the route only accepts `{ model, voiceId }` and always calls ILMU.

- [ ] **Step 3: Implement strict selection parsing and owned clone resolution**

Parse with an exact discriminant and reject extra provider fields. For stock, validate the current registry. For clone, query `cloned_voices` by `id`, `publisher_id`, and `status = ready`; select only `id,name,dashscope_voice_id,dashscope_model`. Do this before inserting or deducting.

Use the existing ILMU model's word count, cap, and rate as the billing model for both paths so clone generation retains the approved normal studio price. Store `voice_id` as the stock voice ID or clone record ID, store `voice_label` as a snapshot, and store `model` as `ilmu-tts-v2` for stock or the resolved clone's actual `dashscope_model` for clone. Do not pass the clone model into the billing functions.

- [ ] **Step 4: Replace direct ILMU synthesis with the adapter**

Use `extension` and `contentType` from the adapter for storage path/upload. Use its `durationSec` rather than the MP3 byte-rate approximation when the result is WAV. Extend fixed error classification to recognize `[dashscope-timeout]` as timeout without exposing provider text.

- [ ] **Step 5: Run route and model tests**

```bash
npm run test:run -- src/app/api/ai-voice/__tests__/route.test.ts src/lib/ai/__tests__/ai-voice-models.test.ts src/lib/ai/__tests__/studio-voice-synthesis.test.ts
```

Expected: PASS.

- [ ] **Step 6: Commit generation routing**

```bash
git add src/lib/ai/ai-voice-models.ts src/app/api/ai-voice/route.ts src/app/api/ai-voice/__tests__/route.test.ts
git commit -m "feat(voice): generate with owned clones"
```

---

### Task 6: Load clone previews and preserve history labels

**Files:**
- Modify: `src/app/dashboard/ai-voice/page.tsx`
- Modify: `src/components/ai-voice/VoiceHistoryList.tsx`
- Modify: `src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx`
- Modify: `src/components/voices/VoiceManager.tsx`
- Modify: `src/components/workspace/brand/WorkspaceClonedVoices.tsx`
- Create: `src/components/workspace/brand/__tests__/WorkspaceClonedVoices.test.tsx`

**Interfaces:**
- Consumes: `StudioClonedVoice`, `ai_voice_generations.voice_label`.
- Produces the `VoiceStudio` props `stockVoices`, `initialClones`, and `initialGenerations`.

- [ ] **Step 1: Add failing history snapshot tests**

```ts
it('keeps the cloned voice label after the clone is renamed or deleted', () => {
  render(<VoiceHistoryList generations={[generation({ voice_id: 'clone-1', voice_label: 'Maya' })]} onDelete={vi.fn()} />)
  expect(screen.getByText(/Maya · 2 words/)).toBeInTheDocument()
})
```

Update existing stock fixtures so `voice_label` is present, with the current roster lookup retained only as a backward-compatible fallback for older rows.

Also assert a `.wav` storage path renders `Download WAV` and a `.mp3` path retains `Download MP3`.

- [ ] **Step 2: Run the history test and verify failure**

```bash
npm run test:run -- src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx
```

Expected: FAIL because the component derives every label from the live stock roster.

- [ ] **Step 3: Load owned clones on the server page**

Add the owned clone query to the page's existing `Promise.all`, sign only non-null `voice-clone-samples` paths for one hour, map raw rows to `StudioClonedVoice`, and never pass provider IDs to the client. Keep public ILMU samples in `voice-samples` and private generated-history signing unchanged.

- [ ] **Step 4: Render snapshot labels**

Change `VoiceHistoryList` to prefer `generation.voice_label`, then stock lookup, then `voice_id`. Remove its dependency on clone records so deleting a clone cannot erase history meaning. Derive the download filename and accessible label from the storage-path extension so clone WAV files are never mislabeled as MP3.

- [ ] **Step 5: Update enterprise consumers to the safe clone response**

Change `VoiceManager` and `WorkspaceClonedVoices` from raw `ClonedVoice` to `StudioClonedVoice`, update snake-case field reads, and remove the provider-ID line from `VoiceManager`. Add this compatibility test:

```ts
it('lists ready safe-response clones for workspace linking', async () => {
  mockFetchVoices([{ id: 'clone-1', name: 'Maya', status: 'ready', sampleUrl: null }])
  render(<WorkspaceClonedVoices workspaceId="workspace-1" />)
  await user.click(await screen.findByRole('combobox', { name: /workspace brand voice/i }))
  expect(screen.getByRole('option', { name: 'Maya' })).toBeVisible()
})
```

- [ ] **Step 6: Run page-adjacent component tests**

```bash
npm run test:run -- src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx src/components/workspace/brand/__tests__/WorkspaceClonedVoices.test.tsx
```

Expected: PASS after fixture updates.

- [ ] **Step 7: Commit server loading and history**

```bash
git add src/app/dashboard/ai-voice/page.tsx src/components/ai-voice/VoiceHistoryList.tsx src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx src/components/voices/VoiceManager.tsx src/components/workspace/brand/WorkspaceClonedVoices.tsx src/components/workspace/brand/__tests__/WorkspaceClonedVoices.test.tsx
git commit -m "feat(voice): load clones into the studio"
```

---

### Task 7: Build the guided clone sheet

**Files:**
- Create: `src/components/ai-voice/VoiceCloneSheet.tsx`
- Create: `src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx`

**Interfaces:**
- Consumes: `VOICE_CLONE_COST`, duration/size constants.
- Produces:

```ts
interface VoiceCloneSheetProps {
  open: boolean
  onOpenChange(open: boolean): void
  onCreateStarted(name: string): void
  onCreated(voice: StudioClonedVoice): void
  onCreateFinished(): void
}
```

- [ ] **Step 1: Write failing guided-flow tests**

```ts
it('does not charge or call the API before the final step', async () => {
  renderSheet()
  await user.type(screen.getByLabelText(/voice name/i), 'Maya')
  await user.click(screen.getByRole('button', { name: /continue/i }))
  expect(fetch).not.toHaveBeenCalled()
})

it('gives Record and Upload equal control semantics', () => {
  renderSheetAtCapture()
  expect(screen.getByRole('button', { name: /^record$/i })).toBeVisible()
  expect(screen.getByRole('button', { name: /^upload$/i })).toBeVisible()
})

it('shows the exact final charge', () => {
  renderSheetAtReview()
  expect(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' })).toBeEnabled()
})

it('stops recorder tracks, pauses preview, and revokes object URLs on close', async () => {
  const stop = vi.fn()
  mockGetUserMedia.mockResolvedValue({ getTracks: () => [{ stop }] })
  const { unmount } = renderSheetAtCapture()
  await user.click(screen.getByRole('button', { name: /^record$/i }))
  unmount()
  expect(stop).toHaveBeenCalledOnce()
  expect(mockAudioPause).toHaveBeenCalled()
  expect(URL.revokeObjectURL).toHaveBeenCalled()
})

it('keeps Upload available when microphone permission is denied', async () => {
  mockGetUserMedia.mockRejectedValue(new DOMException('Denied', 'NotAllowedError'))
  renderSheetAtCapture()
  await user.click(screen.getByRole('button', { name: /^record$/i }))
  expect(await screen.findByText(/microphone access/i)).toBeVisible()
  expect(screen.getByRole('button', { name: /^upload$/i })).toBeEnabled()
})
```

Also cover step Back, blank/long names, 10–60 second validation, supported extensions, 10 MB cap, replace/remove sample, optional transcript, 402 copy, and final focus restoration through Radix.

- [ ] **Step 2: Run the sheet test and verify failure**

```bash
npm run test:run -- src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx
```

Expected: FAIL because the component is missing.

- [ ] **Step 3: Implement the state machine and shell**

Use one local discriminated state:

```ts
type CloneStep = 'name' | 'capture' | 'review'
type Sample =
  | { source: 'recording'; file: File; durationSeconds: number; previewUrl: string }
  | { source: 'upload'; file: File; durationSeconds: number | null; previewUrl: string }
```

Use the existing `Sheet`, `SheetContent`, `SheetTitle`, Inputs, Textarea, and Buttons. Render textual `Step 1 of 3` equivalents and a decorative progress rule hidden from screen readers. On mobile, stack Record/Upload only when necessary while preserving equal height and emphasis.

- [ ] **Step 4: Implement recording, upload, review, and submission cleanup**

Use `MediaRecorder.isTypeSupported()` selection from the existing `VoiceUploader`, but move all stream, timer, `Audio`, and object URL cleanup into one idempotent `resetCapture()` called on replace, close, and unmount. Submit multipart fields `audio`, `name`, and optional `ref_text`; do not send `preferred_name` or price. Call `onCreateStarted(name)` immediately before fetch so the sheet can close and My Voices can show a temporary Creating card. Always call `onCreateFinished()` in `finally`; call `onCreated(body.voice)` for both retained failed rows and ready success rows.

- [ ] **Step 5: Run the sheet tests**

```bash
npm run test:run -- src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx
```

Expected: PASS.

- [ ] **Step 6: Commit the sheet**

```bash
git add src/components/ai-voice/VoiceCloneSheet.tsx src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx
git commit -m "feat(voice): add guided clone creation sheet"
```

---

### Task 8: Build My Voices and integrate it into Voice Studio

**Files:**
- Create: `src/components/ai-voice/VoiceLibrary.tsx`
- Create: `src/components/ai-voice/__tests__/VoiceLibrary.test.tsx`
- Modify: `src/components/ai-voice/VoiceStudio.tsx`
- Modify: `src/components/ai-voice/__tests__/VoiceStudio.test.tsx`

**Interfaces:**
- Consumes: `StudioClonedVoice`, `StudioVoiceSelection`, `VoiceCloneSheet`.
- Produces:

```ts
interface VoiceLibraryProps {
  voices: StudioClonedVoice[]
  pendingCloneName: string | null
  activeCloneId: string | null
  onSelect(id: string): void
  onCreate(): void
  onChanged(): Promise<void>
}
```

- [ ] **Step 1: Write failing library state tests**

```ts
it('shows the five-credit first-voice empty state', () => {
  renderLibrary([])
  expect(screen.getByRole('button', { name: /create your first voice — 5 credits/i })).toBeVisible()
})

it('never allows a registering clone to be selected', () => {
  renderLibrary([clone({ status: 'registering' })])
  expect(screen.queryByRole('button', { name: /select maya/i })).not.toBeInTheDocument()
  expect(screen.getByText(/usually ready in under a minute/i)).toBeVisible()
})

it.each([
  [true, '5 credits returned'],
  [false, 'could not be returned automatically'],
])('renders only verified refund copy', (creditsRefunded, copy) => {
  renderLibrary([clone({ status: 'failed', creditsCharged: 5, creditsRefunded, errorCode: 'provider' })])
  expect(screen.getByText(new RegExp(copy, 'i'))).toBeVisible()
})

it('uses uncertain-charge copy for credit_indeterminate', () => {
  renderLibrary([clone({ status: 'failed', errorCode: 'credit_indeterminate' })])
  expect(screen.getByText(/checking your credit charge/i)).toBeVisible()
  expect(screen.queryByText(/credits returned/i)).not.toBeInTheDocument()
})
```

Add ready selection, play/pause cleanup, rename PATCH, delete confirmation/no-refund copy, failed retry, and mobile 44-pixel action class coverage.

- [ ] **Step 2: Write failing studio integration tests**

```ts
it('sends a clone record ID, never a provider ID', async () => {
  setup({ clones: [readyClone] })
  await user.click(screen.getByRole('button', { name: /select maya/i }))
  await user.type(scriptBox(), 'Ujian suara.')
  await user.click(generateButton())
  expect(JSON.parse(fetch.mock.calls.at(-1)[1].body)).toEqual({
    text: 'Ujian suara.', voice: { type: 'clone', cloneId: 'clone-1' },
  })
})

it('does not overwrite a manual stock selection when a clone finishes registering', async () => {
  const view = setup({ clones: [registeringClone] })
  await user.click(screen.getByRole('button', { name: 'Male 1' }))
  view.rerender(studio({ clones: [{ ...registeringClone, status: 'ready' }] }))
  expect(screen.getByRole('button', { name: 'Male 1' })).toHaveAttribute('aria-pressed', 'true')
})

it('falls back to the first stock voice after deleting the active clone', async () => {
  setup({ clones: [readyClone] })
  await user.click(screen.getByRole('button', { name: /select maya/i }))
  await user.click(screen.getByRole('button', { name: /more actions for maya/i }))
  await user.click(screen.getByRole('menuitem', { name: /delete/i }))
  await user.click(screen.getByRole('button', { name: /delete maya permanently/i }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Female 1' })).toHaveAttribute('aria-pressed', 'true'))
})
```

- [ ] **Step 3: Run library/studio tests and verify failure**

```bash
npm run test:run -- src/components/ai-voice/__tests__/VoiceLibrary.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx
```

Expected: FAIL because My Voices and typed selection are absent.

- [ ] **Step 4: Implement VoiceLibrary**

Render compact empty, temporary Creating, durable registering, ready, and failed cards using flat hairline surfaces. Use rust only for selected/primary states. `pendingCloneName` renders one non-selectable local card while the synchronous create request is running; clear it in `onCreateFinished()` and insert the safe row from `onCreated()`. Poll `/api/voices` only for durable `registering` rows, stop polling when none remain or the component unmounts, and merge fresh rows by ID. Rename and delete use the management routes; failed retry opens the sheet with the prior display name but no prior audio.

- [ ] **Step 5: Integrate typed active selection into VoiceStudio**

Change props to `stockVoices`, `initialClones`, and `initialGenerations`. Keep exactly one `StudioVoiceSelection` state. Render My Voices above a renamed Stock Voices section. The model chip reads `ILMU TTS v2` for stock and `Cloned voice` for clone, without DashScope terminology. Send `{ text, voice }` to `/api/ai-voice` and keep existing word count, cap, credits, composer clearing, optimistic deletion, and audio sample cleanup behavior.

- [ ] **Step 6: Run all consumer component tests**

```bash
npm run test:run -- \
  src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx \
  src/components/ai-voice/__tests__/VoiceLibrary.test.tsx \
  src/components/ai-voice/__tests__/VoiceStudio.test.tsx \
  src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx \
  src/components/workspace/brand/__tests__/WorkspaceClonedVoices.test.tsx
```

Expected: PASS.

- [ ] **Step 7: Commit the consumer UI**

```bash
git add src/components/ai-voice/VoiceLibrary.tsx src/components/ai-voice/VoiceStudio.tsx src/components/ai-voice/__tests__/VoiceLibrary.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx
git commit -m "feat(voice): add consumer clone library"
```

---

### Task 9: Verify the complete feature and deployment gate

**Files:**
- Verify only; fix failures in the owning files from Tasks 1–8.

**Interfaces:**
- Consumes all prior tasks.
- Produces a release-ready, migration-gated consumer voice cloning feature.

- [ ] **Step 1: Run all focused tests**

```bash
npm run test:run -- \
  src/lib/ai/__tests__/voice-clones.test.ts \
  src/lib/credits/__tests__/refund-clone-credits.test.ts \
  src/app/api/voices/__tests__/route.test.ts \
  src/app/api/voices/__tests__/id-route.test.ts \
  src/app/api/cron/reap-stranded-tasks/route.test.ts \
  src/lib/ai/__tests__/studio-voice-synthesis.test.ts \
  src/app/api/ai-voice/__tests__/route.test.ts \
  src/components/ai-voice/__tests__/VoiceCloneSheet.test.tsx \
  src/components/ai-voice/__tests__/VoiceLibrary.test.tsx \
  src/components/ai-voice/__tests__/VoiceStudio.test.tsx \
  src/components/ai-voice/__tests__/VoiceHistoryList.test.tsx
```

Expected: PASS.

- [ ] **Step 2: Run repository safety checks**

```bash
npm run lint:rpc-guard
npx tsc --noEmit --pretty false
npm run test:run
npm run build
```

Expected: all pass. If a pre-existing unrelated failure occurs, compare the exact failing test/type names with `origin/main`; do not dismiss a red `main` without evidence.

- [ ] **Step 3: Verify the migration before app deployment**

Run against the target database after applying the migration:

```sql
SELECT
  to_regprocedure('public.refund_clone_credits(uuid,integer,text,uuid)') AS refund_rpc,
  EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'cloned_voices'
      AND column_name = 'credits_charged'
  ) AS charge_column,
  (SELECT public FROM storage.buckets WHERE id = 'voice-clone-samples') AS clone_bucket_public,
  has_function_privilege('authenticated', 'public.refund_clone_credits(uuid,integer,text,uuid)', 'EXECUTE') AS authenticated_can_refund;
```

Expected: RPC present, charge column `true`, clone bucket public `false`, authenticated execute privilege `false`.

- [ ] **Step 4: Copy existing clone samples before switching application reads**

```bash
npx tsx scripts/migrate-voice-clone-samples.ts
npx tsx scripts/migrate-voice-clone-samples.ts --apply
```

Expected: dry-run and apply report the same clone IDs; apply verifies every destination object. Do not run source deletion yet.

- [ ] **Step 5: Perform the responsive and accessibility walkthrough**

At 320, 375, 768, and 1280 pixel widths verify:

1. My Voices appears above Stock Voices without hiding the script.
2. Record and Upload are equally prominent and at least 44 pixels tall.
3. Sheet focus is trapped, Escape closes it, and focus returns to New clone.
4. Microphone denial leaves Upload usable.
5. Five-credit copy appears before the final action and nowhere as the generation price.
6. Registering, ready, failed-refunded, failed-not-refunded, and credit-indeterminate copy are distinct.
7. A ready clone can generate and download a private WAV result; stock still generates MP3.
8. Deleting the active clone falls back to the first stock voice and clears any workspace link.

- [ ] **Step 6: Confirm enterprise reuse**

In Brand Setup, link a ready clone, rename it in AI Voice, reload Brand Setup, and verify the link remains by stable clone ID with the new display name. Delete it from AI Voice and verify `brand_kits.cloned_voice_id` becomes null through the existing foreign key.

- [ ] **Step 7: Delete public source copies only after application verification**

```bash
npx tsx scripts/migrate-voice-clone-samples.ts --apply --delete-source
```

Expected: each source is deleted only after the script downloads and byte-verifies its private destination. A failed row stops the script and leaves that public source for a later retry.

- [ ] **Step 8: Confirm verification left no unstaged fix**

```bash
git status --short
git diff --check
```

Expected: clean status and no whitespace errors. If verification changed a file, return to its owning task, rerun that task's focused tests, and amend that task with a dedicated fix commit before repeating Task 9.
