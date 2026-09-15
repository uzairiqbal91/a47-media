# Audio Studio and Seed Audio Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename the consumer Voice studio to Audio Studio and add a Sound Scene mode, selected by default, that creates a private finished audio mix through BytePlus Seed Audio 1.0 from a direct brief, owned audio references, or one image.

**Architecture:** Keep Voiceover on its existing synchronous, character-billed engine. Add a separate duration-billed Sound Scene domain with its own tables, private storage, provider adapter, durable Workflow DevKit job, API routes, and refund RPC. A shared client shell switches the two modes without unmounting either draft. Sound Scene outputs are normalized into the existing Media Library's internal audio category while retaining a source discriminator for correct detail, metadata, deletion, and reuse behavior.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript, Supabase Postgres/Storage, Workflow DevKit, Vitest/Testing Library, Zod, Tiptap, ffmpeg-static, BytePlus Seed Audio 1.0 REST API.

**Spec:** [`docs/superpowers/specs/2026-09-15-audio-studio-seed-audio-design.md`](../specs/2026-09-15-audio-studio-seed-audio-design.md)

## Global Constraints

- Preserve the current Voiceover model registry, character pricing, synthesis route, generation table, and `refund_voice_credits` behavior.
- Keep `/dashboard/ai-audio` canonical. It defaults to `mode=sound-scene` for enabled users; `/dashboard/ai-voice` redirects to `mode=voiceover`.
- Sound Scene uses `max(1, Math.ceil(requestedDurationSeconds / 30))` credits for 5–120 seconds. Billing is based on requested duration, never returned duration.
- Treat a transport break after a Seed Audio request may have been accepted as `indeterminate`. Do not automatically retry or refund it.
- Decode the successful provider response's base64 audio directly. Never fetch or persist BytePlus's temporary result URL.
- Resolve all references from authenticated A47 records and snapshot their bytes before accepting a job. Never accept a browser-supplied external URL or provider voice ID.
- Keep Sound Scene output and input snapshots in a private bucket. Browsers receive only short-lived signed URLs.
- Keep image mode and `/` timing independently disabled until the paid provider probes in Task 4 confirm their public API behavior.
- Do not change the unrelated existing modification to `next-env.d.ts`.
- Run the task-specific test after every red/green cycle. Before completion run `npm run test:run`, `npm run build`, `npm run docs:check`, and `git diff --check`.

## File Map

### Create

- `src/lib/ai/audio-scene-model.ts` — shared domain types, limits, pricing, mode parsing, and public serializers.
- `src/lib/ai/audio-scene-feature.ts` — server-side feature and cohort gates.
- `src/lib/ai/audio-scene-media.ts` — bounded media inspection, normalization, clipping, and private storage helpers.
- `src/lib/ai/audio-scene-references.ts` — owned reference catalogue and immutable snapshot resolution.
- `src/lib/ai/seed-audio-provider.ts` — BytePlus request construction, execution, response validation, and outcome classification.
- `src/lib/ai/audio-scene-dispatch.ts` — durable workflow enqueue and binding.
- `src/lib/ai/audio-scene-workflow-steps.ts` — Node-only workflow steps.
- `src/lib/ai/process-audio-scene.ts` — idempotent generation state machine.
- `src/workflows/audio-scene-generation.ts` — Workflow DevKit entrypoint.
- `src/app/api/audio-scenes/route.ts` — create/list endpoint.
- `src/app/api/audio-scenes/[id]/route.ts` — refresh/delete endpoint.
- `src/app/api/audio-scenes/assets/route.ts` — reusable private upload endpoint.
- `src/app/api/audio-scenes/assets/[id]/route.ts` — upload deletion endpoint.
- `src/app/api/audio-scenes/references/route.ts` — grouped owned-reference search endpoint.
- `src/app/dashboard/ai-audio/page.tsx` — canonical server page.
- `src/components/audio-studio/AudioStudio.tsx` — mode shell and browser-session draft preservation.
- `src/components/audio-studio/AudioModeSwitcher.tsx` — approved light mode dropdown.
- `src/components/audio-studio/SoundSceneStudio.tsx` — Sound Scene form/history layout.
- `src/components/audio-studio/SoundScenePromptEditor.tsx` — atomic `@` references and `/` timing nodes.
- `src/components/audio-studio/AudioReferencePicker.tsx` — grouped searchable source picker.
- `src/components/audio-studio/AudioClipSelector.tsx` — start and duration selection for audio over 30 seconds.
- `src/components/audio-studio/SoundSceneHistoryList.tsx` — queued/generating/ready/checking/failed result list.
- `scripts/probe-seed-audio.ts` — paid, opt-in provider contract probe with sanitized output.
- `scripts/reconcile-audio-scene.ts` — evidence-required operator resolution for indeterminate jobs.
- `supabase/migrations/20260915_03_audio_scene_generations.sql` — tables, indexes, billing, idempotency, and workflow RPCs.
- `supabase/infrastructure/20260915_ensure_audio_scenes_bucket.sql` — private storage bucket.
- Focused tests beside each new library, route, workflow, and component.

### Modify

- `.env.example` — dedicated Seed Audio key and staged feature flags.
- `package.json` and `package-lock.json` — Tiptap mention/suggestion extensions pinned to the current Tiptap version.
- `src/app/dashboard/ai-voice/page.tsx` — legacy server redirect only.
- `src/components/ai-voice/VoiceStudio.tsx` — accept the shared mode switcher without changing generation logic.
- `src/components/creation/CreationModeNav.tsx`, `src/lib/dashboard/routes.ts`, `src/components/dashboard/DashboardCreatorHome.tsx`, `src/components/onboarding/CreatorOnboarding.tsx` — Audio label and canonical route.
- `src/lib/media-library/types.ts`, `src/lib/media-library/normalize.ts`, `src/app/api/media-library/route.ts`, `src/components/media-library/MediaLibrary.tsx`, `src/components/media-library/LibraryToolbar.tsx`, `src/components/media-library/MediaDetailDialog.tsx` — Sound Scene ingestion and audio-aware actions.
- `src/app/api/media-library/[type]/[id]/metadata/route.ts` — owner lookup by explicit audio source kind.
- `src/app/api/cron/reap-stranded-tasks/route.ts` — recover jobs left queued before workflow binding and alert on indeterminate jobs.
- `src/lib/help/faq-entries.ts`, `src/lib/help/knowledge-facts.ts`, `src/app/manifest.ts` — Audio Studio naming and duration pricing.
- `src/types/database.ts` — generated types for the new schema and widened media request kind.
- Existing tests covering the modified files.

---

## Task 1: Lock the Domain Contract, Pricing, and Feature Gates

**Files:**

- Create: `src/lib/ai/audio-scene-model.ts`
- Create: `src/lib/ai/audio-scene-feature.ts`
- Create: `src/lib/ai/__tests__/audio-scene-model.test.ts`
- Create: `src/lib/ai/__tests__/audio-scene-feature.test.ts`
- Modify: `.env.example`

- [ ] **Step 1: Write failing pricing, limit, prompt-part, public-serialization, and mode tests**

```ts
import { describe, expect, it } from 'vitest'
import {
  calculateAudioSceneCredits,
  parseAudioStudioMode,
  serializePublicAudioScene,
} from '../audio-scene-model'

describe('calculateAudioSceneCredits', () => {
  it.each([[5, 1], [30, 1], [31, 2], [60, 2], [61, 3], [90, 3], [91, 4], [120, 4]])(
    'charges %i seconds as %i credits',
    (seconds, credits) => expect(calculateAudioSceneCredits(seconds)).toBe(credits),
  )

  it.each([0, 4, 121])('rejects unsupported duration %i', seconds => {
    expect(() => calculateAudioSceneCredits(seconds)).toThrow('between 5 and 120 seconds')
  })
})

describe('parseAudioStudioMode', () => {
  it('defaults enabled users to Sound Scene', () => {
    expect(parseAudioStudioMode(null, true)).toBe('sound-scene')
  })

  it('preserves an explicit Voiceover link', () => {
    expect(parseAudioStudioMode('voiceover', true)).toBe('voiceover')
  })
})

it('never serializes storage coordinates or workflow ids', () => {
  expect(serializePublicAudioScene({
    id: 'generation-1',
    status: 'completed',
    prompt: 'Rainy cafe',
    requested_duration_sec: 30,
    credits_charged: 1,
    credits_refunded: false,
    source_mode: 'text',
    model: 'seed-audio-1.0',
    created_at: '2026-09-15T00:00:00.000Z',
    completed_at: '2026-09-15T00:00:10.000Z',
    output_duration_sec: 29.8,
    storage_path: 'private/path.mp3',
    workflow_run_id: 'run-1',
  } as never, 'signed-url')).not.toHaveProperty('storage_path')
})
```

- [ ] **Step 2: Run the tests and confirm they fail because the modules do not exist**

Run: `npm run test:run -- src/lib/ai/__tests__/audio-scene-model.test.ts src/lib/ai/__tests__/audio-scene-feature.test.ts`

Expected: FAIL with module resolution errors.

- [ ] **Step 3: Implement the shared contract**

Use these exported types and signatures so later tasks share one vocabulary:

```ts
export const AUDIO_SCENE_MODEL = 'seed-audio-1.0' as const
export const AUDIO_SCENE_DURATION = { min: 5, max: 120, presets: [15, 30, 60, 90, 120] } as const
export const AUDIO_SCENE_MAX_PROMPT_CHARS = 3_000
export const AUDIO_SCENE_MAX_REFERENCES = 3
export const AUDIO_SCENE_MAX_REFERENCE_SECONDS = 30
export const AUDIO_SCENE_MAX_REFERENCE_BYTES = 10 * 1024 * 1024

export type AudioStudioMode = 'sound-scene' | 'voiceover'
export type AudioSceneSourceMode = 'text' | 'image'
export type AudioSceneStatus = 'queued' | 'generating' | 'completed' | 'failed' | 'indeterminate'
export type AudioSceneReferenceKind = 'stock-voice' | 'cloned-voice' | 'upload' | 'voiceover' | 'sound-scene'

export type AudioScenePromptPart =
  | { type: 'text'; text: string }
  | { type: 'reference'; referenceKey: string }
  | { type: 'timing'; milliseconds: number }

export interface AudioSceneReferenceSelection {
  referenceKey: string
  clipStartSeconds: number
  clipDurationSeconds: number
}

export interface AudioSceneOutputConfig {
  speechRate: number
  loudness: number
  pitch: number
  format: 'mp3'
  sampleRate: 44_100
}

export function calculateAudioSceneCredits(requestedDurationSeconds: number): number {
  if (!Number.isInteger(requestedDurationSeconds) || requestedDurationSeconds < 5 || requestedDurationSeconds > 120) {
    throw new RangeError('Requested duration must be between 5 and 120 seconds.')
  }
  return Math.max(1, Math.ceil(requestedDurationSeconds / 30))
}

export function parseAudioStudioMode(value: string | null, soundSceneEnabled: boolean): AudioStudioMode {
  if (value === 'voiceover') return 'voiceover'
  if (value === 'sound-scene' && soundSceneEnabled) return 'sound-scene'
  return soundSceneEnabled ? 'sound-scene' : 'voiceover'
}
```

The public generation interface must include only user-safe state, output URL, durations, charge/refund state, source mode, and safe error text. Keep `storage_path`, provider payloads, workflow IDs, and signed input URLs out of it.

- [ ] **Step 4: Implement a fail-closed cohort gate and capability subflags**

```ts
interface AudioSceneFeatureEnv {
  AUDIO_STUDIO_SOUND_SCENE_ENABLED?: string
  AUDIO_STUDIO_SOUND_SCENE_USERS?: string
  AUDIO_STUDIO_IMAGE_MODE_ENABLED?: string
  AUDIO_STUDIO_TIMING_ENABLED?: string
}

export function getAudioSceneFeature(userId: string, env: AudioSceneFeatureEnv = process.env) {
  const allowlist = new Set((env.AUDIO_STUDIO_SOUND_SCENE_USERS ?? '').split(',').map(value => value.trim()).filter(Boolean))
  const soundScene = env.AUDIO_STUDIO_SOUND_SCENE_ENABLED === 'true' && (allowlist.has('*') || allowlist.has(userId))
  return {
    soundScene,
    imageMode: soundScene && env.AUDIO_STUDIO_IMAGE_MODE_ENABLED === 'true',
    timing: soundScene && env.AUDIO_STUDIO_TIMING_ENABLED === 'true',
  }
}
```

Add the four flags and `BYTEPLUS_SEED_AUDIO_API_KEY` to `.env.example` with Sound Scene, image mode, and timing disabled by default. Do not reuse a ModelArk token.

- [ ] **Step 5: Run tests, type-check the focused files, and commit**

Run: `npm run test:run -- src/lib/ai/__tests__/audio-scene-model.test.ts src/lib/ai/__tests__/audio-scene-feature.test.ts`

Expected: PASS.

Commit: `git add .env.example src/lib/ai/audio-scene-model.ts src/lib/ai/audio-scene-feature.ts src/lib/ai/__tests__ && git commit -m "feat(audio): define sound scene contract"`

---

## Task 2: Add Private Persistence and Atomic Sound Scene Billing

**Files:**

- Create: `supabase/migrations/20260915_03_audio_scene_generations.sql`
- Create: `supabase/infrastructure/20260915_ensure_audio_scenes_bucket.sql`
- Create: `src/lib/ai/__tests__/audio-scene-migration.test.ts`
- Modify: `src/types/database.ts`

- [ ] **Step 1: Write a failing migration contract test**

The test reads the migration as text and asserts that it contains both tables, owner indexes, the widened media request kind, a generation-creation RPC, a generation-specific refund RPC, workflow bind/claim functions, select-only RLS, and no generic voice refund call.

```ts
expect(sql).toContain('create table public.audio_scene_assets')
expect(sql).toContain('create table public.audio_scene_generations')
expect(sql).toMatch(/audio_scene_generations_owner_created_idx/)
expect(sql).toMatch(/kind in \('image', 'video', 'audio_scene'\)/)
expect(sql).toContain('create or replace function public.create_audio_scene_generation')
expect(sql).toContain('create or replace function public.refund_audio_scene_credits')
expect(sql).toContain('create or replace function public.bind_audio_scene_workflow_run')
expect(sql).toContain('create or replace function public.claim_audio_scene_generation')
expect(sql).toContain('create or replace function public.resolve_indeterminate_audio_scene')
expect(sql).not.toContain('refund_voice_credits')
```

- [ ] **Step 2: Run the migration test and confirm the file is missing**

Run: `npm run test:run -- src/lib/ai/__tests__/audio-scene-migration.test.ts`

Expected: FAIL because the migration does not exist.

- [ ] **Step 3: Create the schema with explicit invariants**

`audio_scene_assets` must store owner, `audio` or `image` kind, display name, private path, verified MIME, byte size, optional duration, audio consent timestamp, creation time, and soft-deletion time. Enforce 10 MB per source. Do not store signed URLs.

`audio_scene_generations` must store owner, `media_request_id`, source mode, original prompt, structured prompt parts, requested duration, ordered safe reference manifest, output config, model, provider request ID, workflow run ID, status, output path/type/bytes, provider `duration` and `original_duration`, credits charged/refunded, safe error code/message, reconciliation resolution/evidence/operator/time, and timestamps. Use these constraints:

```sql
status text not null default 'queued'
  check (status in ('queued', 'generating', 'completed', 'failed', 'indeterminate')),
source_mode text not null check (source_mode in ('text', 'image')),
requested_duration_sec integer not null check (requested_duration_sec between 5 and 120),
credits_charged integer not null check (credits_charged between 1 and 4),
credits_refunded boolean not null default false,
provider_request_id uuid not null unique,
constraint audio_scene_generation_owner_pair unique (id, publisher_id),
constraint audio_scene_media_request_owner_fk
  foreign key (media_request_id, publisher_id)
  references public.media_generation_requests(id, publisher_id)
```

Replace the existing `media_generation_requests_kind_check` so `kind` permits `image`, `video`, and `audio_scene`. Add `(publisher_id, created_at desc)` and non-terminal status indexes.

- [ ] **Step 4: Implement atomic creation, workflow ownership, completion, failure, and refund functions**

`create_audio_scene_generation` is `SECURITY DEFINER`, locks the owner's credit row, validates that `p_credits = greatest(1, ceil(p_requested_duration_sec / 30.0))`, inserts the media request and generation, deducts credits, and records one `credit_transactions` deduction keyed by the generation UUID. A repeated call with the same UUID returns the existing matching generation without a second deduction; mismatched immutable input raises an idempotency conflict.

`bind_audio_scene_workflow_run` may replace the run ID only while the row remains `queued`; once the row is `generating`, only the owning run may bind again. `claim_audio_scene_generation` atomically changes one `queued` row to `generating` and fixes its owning workflow run. This compare-and-set is the final at-most-once provider-call guard when an original and recovery workflow race. Completion is allowed only from `generating`; failure is allowed only from `queued` or `generating`; `indeterminate` is allowed only from `generating`.

`refund_audio_scene_credits` must lock the generation row and require `status = 'failed'`, `credits_refunded = false`, and the original matching deduction before it restores credits and records the refund. A repeated refund returns false without changing balance.

`resolve_indeterminate_audio_scene` must be service-only and require a matching generation/provider-request pair plus a non-empty evidence reference. It accepts only `retry-confirmed-not-accepted` or `refund-confirmed-nondelivery`, records the operator and time, and performs the corresponding guarded transition described in Task 5.

Grant execution only to `service_role`. Enable RLS and grant authenticated users SELECT only for their own rows; all writes go through server code and service RPCs.

- [ ] **Step 5: Create the idempotent private bucket script**

Create an `audio-scenes` bucket with `public = false`, a 25 MB object limit, and these allowed content types:

```sql
array[
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/ogg',
  'audio/opus',
  'audio/L16',
  'image/jpeg',
  'image/png',
  'image/webp'
]::text[]
```

Use service-role access through server routes; do not add a public read policy.

- [ ] **Step 6: Regenerate or faithfully update the database types and run checks**

Add both table row/insert/update shapes and all new RPC signatures to `src/types/database.ts`. Update the `media_generation_requests.kind` union to include `audio_scene`.

Run: `npm run test:run -- src/lib/ai/__tests__/audio-scene-migration.test.ts`

Expected: PASS.

Run: `npm run docs:check`

Expected: PASS.

Commit: `git add supabase/migrations/20260915_03_audio_scene_generations.sql supabase/infrastructure/20260915_ensure_audio_scenes_bucket.sql src/types/database.ts src/lib/ai/__tests__/audio-scene-migration.test.ts && git commit -m "feat(audio): add sound scene persistence and billing"`

---

## Task 3: Build Safe Upload, Inspection, Clipping, and Reference Resolution

**Files:**

- Create: `src/lib/ai/audio-scene-media.ts`
- Create: `src/lib/ai/audio-scene-references.ts`
- Create: `src/lib/ai/__tests__/audio-scene-media.test.ts`
- Create: `src/lib/ai/__tests__/audio-scene-references.test.ts`
- Create: `src/app/api/audio-scenes/assets/route.ts`
- Create: `src/app/api/audio-scenes/assets/route.test.ts`
- Create: `src/app/api/audio-scenes/assets/[id]/route.ts`
- Create: `src/app/api/audio-scenes/references/route.ts`
- Create: `src/app/api/audio-scenes/references/route.test.ts`

- [ ] **Step 1: Write failing media boundary tests**

Cover magic-byte validation rather than trusting browser MIME, 10 MB rejection, JPEG/PNG/WebP detection, WAV/MP3/Ogg Opus detection, bounded ffmpeg execution, audio duration extraction, a maximum 30-second clip, invalid clip bounds, and cleanup of temporary files after success or failure.

Use an explicit raw PCM descriptor because headerless PCM cannot be safely inferred:

```ts
export interface RawPcmDescriptor {
  sampleRate: 8_000 | 16_000 | 24_000 | 32_000 | 44_100 | 48_000
  channels: 1 | 2
  bitsPerSample: 16
}
```

The upload route accepts `.pcm` only when those fields are supplied. The client will reveal them only after a PCM file is chosen; all other formats require no technical fields.

- [ ] **Step 2: Implement the media functions around an injectable runner**

```ts
export interface InspectedAudio {
  mimeType: 'audio/mpeg' | 'audio/wav' | 'audio/ogg' | 'audio/L16'
  durationSeconds: number
  byteSize: number
}

export interface NormalizedAudio {
  bytes: Buffer
  mimeType: 'audio/mpeg'
  durationSeconds: number
  extension: 'mp3'
}

export async function inspectAudioSource(
  bytes: Buffer,
  filename: string,
  pcm: RawPcmDescriptor | null,
): Promise<InspectedAudio>

export async function normalizeAudioReference(
  bytes: Buffer,
  options: { clipStartSeconds: number; clipDurationSeconds: number; pcm: RawPcmDescriptor | null },
): Promise<NormalizedAudio>

export function inspectImageSource(bytes: Buffer): {
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  extension: 'jpg' | 'png' | 'webp'
}
```

Use `ffmpeg-static` with argument arrays, a bounded child process, a temporary directory from `mkdtemp`, and cleanup in `finally`. Never interpolate a filename into a shell command. Normalize every provider-bound audio reference to MP3; this also makes the clip's duration and size deterministic.

- [ ] **Step 3: Write failing ownership and catalogue tests**

Cover stock voice samples, cloned voice retained samples, reusable uploads, completed `ai_voice_generations`, and completed `audio_scene_generations`. Assert that inaccessible samples, deleted assets, non-owned rows, failed rows, and arbitrary URLs never appear. Assert grouped search order and signed URL expiry.

Use this public reference shape:

```ts
export interface AudioSceneReferenceOption {
  referenceKey: string
  kind: AudioSceneReferenceKind
  group: 'My Voices' | 'Uploads' | 'Previous Creations'
  label: string
  durationSeconds: number | null
  previewUrl: string
  requiresClip: boolean
}
```

- [ ] **Step 4: Implement server-only reference resolution and immutable snapshots**

```ts
export interface ResolvedAudioSceneReference {
  referenceKey: string
  kind: AudioSceneReferenceKind
  sourceId: string
  label: string
  sourceBucket: string
  sourcePath: string
  durationSeconds: number
}

export async function listAudioSceneReferences(userId: string, query: string): Promise<AudioSceneReferenceOption[]>

export async function resolveAndSnapshotAudioSceneInputs(input: {
  userId: string
  generationId: string
  sourceMode: AudioSceneSourceMode
  references: AudioSceneReferenceSelection[]
  imageAssetId: string | null
}): Promise<{ safeManifest: unknown[]; snapshotPaths: string[] }>
```

Resolve stable keys formatted as `<kind>:<uuid-or-stock-key>` on the server. Ignore client labels. Order unique audio sources by first reference-token appearance, cap them at three, validate clip ranges, normalize/copy them under `<user>/generations/<generation>/inputs/<index>.mp3`, and store only safe source IDs, labels, kind, and clip boundaries in the generation manifest. Store images under the same generation input prefix. Clean snapshots if the generation is not atomically accepted.

- [ ] **Step 5: Implement upload, delete, and reference-list routes behind the server feature gate**

`POST /api/audio-scenes/assets` accepts one multipart `file`, `consentConfirmed=true` for audio, and raw PCM fields when required. It authenticates before reading the full body, caps bytes, inspects content, normalizes audio, writes to `<user>/assets/<asset>/source.<ext>`, then creates `audio_scene_assets`. If the database insert fails, remove the object.

`DELETE /api/audio-scenes/assets/:id` soft-deletes the owned row and removes its private object. It never removes generation snapshots.

`GET /api/audio-scenes/references?q=` returns grouped options and short-lived preview URLs. Cap the query length and result count.

- [ ] **Step 6: Run focused tests and commit**

Run: `npm run test:run -- src/lib/ai/__tests__/audio-scene-media.test.ts src/lib/ai/__tests__/audio-scene-references.test.ts src/app/api/audio-scenes/assets/route.test.ts src/app/api/audio-scenes/references/route.test.ts`

Expected: PASS.

Commit: `git add src/lib/ai/audio-scene-media.ts src/lib/ai/audio-scene-references.ts src/lib/ai/__tests__ src/app/api/audio-scenes/assets src/app/api/audio-scenes/references && git commit -m "feat(audio): add reusable sound scene references"`

---

## Task 4: Verify and Encapsulate the Seed Audio Provider Contract

**Files:**

- Create: `scripts/probe-seed-audio.ts`
- Create: `src/lib/ai/seed-audio-provider.ts`
- Create: `src/lib/ai/__tests__/seed-audio-provider.test.ts`
- Modify: `package.json`

- [ ] **Step 1: Write failing provider mapping and error tests**

Test exact endpoint, `X-Api-Key`, generation UUID as `X-Api-Request-Id`, model, text prompt, ordered `@AudioN` references, audio/image mutual exclusion, MP3/44.1 kHz output, speech rate/loudness/pitch ranges, implicit metadata watermark, no audible watermark, base64 decoding, both duration fields, the 120-second cap, and a response byte cap.

Classify errors with this contract:

```ts
export class SeedAudioError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly outcome: 'definite' | 'indeterminate',
    readonly retryableBeforeAcceptance: boolean,
  ) {
    super(message)
  }
}
```

HTTP validation/auth/quota rejection with a complete response is definite. DNS failure before a socket is opened is definite and retryable before acceptance. Timeout, connection reset, or truncated response after request transmission is indeterminate and not automatically retryable.

- [ ] **Step 2: Implement pure request serialization and the blocking client**

```ts
const SEED_AUDIO_ENDPOINT = 'https://voice.ap-southeast-1.bytepluses.com/api/v3/tts/create'

export interface SeedAudioReference {
  token: `@Audio${1 | 2 | 3}`
  kind: 'audio' | 'image'
  signedUrl: string
}

export interface SeedAudioRequestInput {
  requestId: string
  promptParts: AudioScenePromptPart[]
  targetDurationSeconds: number
  references: SeedAudioReference[]
  config: AudioSceneOutputConfig
  timingEnabled: boolean
}

export interface SeedAudioResult {
  audio: Buffer
  mimeType: 'audio/mpeg'
  durationSeconds: number
  originalDurationSeconds: number
}

export function buildSeedAudioRequest(input: SeedAudioRequestInput): Record<string, unknown>
export async function createSeedAudio(input: SeedAudioRequestInput): Promise<SeedAudioResult>
```

The body must use `model: 'seed-audio-1.0'`, `text_prompt`, optional `references`, and `audio_config`. Each audio reference uses exactly one `audio_url`; image mode uses one image URL and zero audio references. Append a short target-duration direction inside the adapter, not the stored user prompt. Convert reference nodes to `@Audio1` through `@Audio3` by first appearance.

Send:

```ts
audio_config: {
  format: 'mp3',
  sample_rate: 44100,
  speech_rate: input.config.speechRate,
  loudness_rate: input.config.loudness,
  pitch: input.config.pitch,
  enable_subtitle: false,
  aigc_watermark: false,
  watermark: { enable: true, producer: 'A47' },
}
```

Verify the exact field names against the live response before merging; keep all provider-specific names in this file. Decode `data.audio` and ignore the two-hour URL.

- [ ] **Step 3: Add an opt-in paid probe script without recording media or credentials**

Add `npm run probe:seed-audio`. The script requires `BYTEPLUS_SEED_AUDIO_API_KEY`, accepts owned local files through `SEED_AUDIO_PROBE_AUDIO` and `SEED_AUDIO_PROBE_IMAGE`, uses UUID request IDs, and writes only request name, status code, provider code, request ID, elapsed milliseconds, returned durations, output MIME, and byte count to stdout. It must never print the key, prompt, signed URL, base64, local path, or response body.

The script runs these named probes:

1. `text-15`, `text-30`, `text-60`, and `text-120`.
2. `audio-reference-1`, `audio-reference-2`, and `audio-reference-3` when an owned audio path is supplied.
3. `timing-18s` using the playground's captured timestamp notation.
4. `image-dialogue` and `image-no-speech` when an owned image path is supplied.
5. `duplicate-request-id` using one UUID twice to observe the provider's actual behavior without relying on it for A47 idempotency.

- [ ] **Step 4: Run the mocked tests, then run the paid probes in an authorized environment**

Run: `npm run test:run -- src/lib/ai/__tests__/seed-audio-provider.test.ts`

Expected: PASS.

Run after injecting the API key through the authorized secret manager: `SEED_AUDIO_PROBE_AUDIO="$SEED_AUDIO_OWNED_AUDIO_PATH" SEED_AUDIO_PROBE_IMAGE="$SEED_AUDIO_OWNED_IMAGE_PATH" npm run probe:seed-audio`

Expected: Every enabled probe produces one sanitized result line. Measure timing placement from the downloaded probe output locally, then delete probe outputs. If timing or image behavior is not reliable, leave its subflag disabled and narrow the UI copy as specified; do not emulate support.

- [ ] **Step 5: Commit the verified adapter**

Commit: `git add package.json scripts/probe-seed-audio.ts src/lib/ai/seed-audio-provider.ts src/lib/ai/__tests__/seed-audio-provider.test.ts && git commit -m "feat(audio): add verified Seed Audio adapter"`

---

## Task 5: Execute Sound Scenes Durably Without Double Calls or Unsafe Refunds

**Files:**

- Create: `src/lib/ai/process-audio-scene.ts`
- Create: `src/lib/ai/audio-scene-workflow-steps.ts`
- Create: `src/lib/ai/audio-scene-dispatch.ts`
- Create: `src/workflows/audio-scene-generation.ts`
- Create: `src/lib/ai/__tests__/process-audio-scene.test.ts`
- Create: `src/lib/ai/__tests__/audio-scene-dispatch.test.ts`
- Create: `src/workflows/audio-scene-generation.test.ts`
- Create: `scripts/reconcile-audio-scene.ts`
- Modify: `src/app/api/cron/reap-stranded-tasks/route.ts`
- Modify: `src/app/api/cron/reap-stranded-tasks/route.test.ts`

- [ ] **Step 1: Write failing state-machine tests**

Cover one workflow owning one queued generation, a duplicate workflow returning without a provider call, signed input URLs created immediately before the call, success stored before completion, definite provider failure refunded once, storage failure refunded once, ambiguous transport marked indeterminate with no retry/refund, and input cleanup only after a safely terminal state.

Also cover a crash after provider acceptance: the outer workflow catch marks the row indeterminate rather than failed.

- [ ] **Step 2: Implement the step-safe processor**

```ts
export type ProcessAudioSceneResult =
  | { status: 'completed'; generationId: string }
  | { status: 'failed'; generationId: string; refunded: boolean }
  | { status: 'indeterminate'; generationId: string }
  | { status: 'duplicate'; generationId: string }

export async function processAudioSceneGeneration(input: {
  generationId: string
  workflowRunId: string
}): Promise<ProcessAudioSceneResult>
```

Claim the generation atomically before creating a signed input URL. Use its UUID as the provider request ID. Call `createSeedAudio` once. Validate MP3 bytes, upload to `<owner>/generations/<generation>/output.mp3`, persist durations/bytes/path, and only then mark completed. On a definite error, mark failed before invoking `refund_audio_scene_credits`. On an indeterminate error, persist `indeterminate` and retain snapshots for manual evidence. Never retry `createSeedAudio` within this function.

- [ ] **Step 3: Implement Workflow DevKit wrappers and dispatch binding**

```ts
export async function processAudioSceneGenerationStep(input: {
  generationId: string
  workflowRunId: string
}) {
  'use step'
  return processAudioSceneGeneration(input)
}

processAudioSceneGenerationStep.maxRetries = 0

export async function audioSceneGenerationWorkflow(input: { generationId: string }) {
  'use workflow'
  const { workflowRunId } = getWorkflowMetadata()
  const binding = await bindAudioSceneWorkflowStep({ generationId: input.generationId, workflowRunId })
  if (!binding.owned) return { status: 'duplicate', generationId: input.generationId }
  try {
    return await processAudioSceneGenerationStep({ generationId: input.generationId, workflowRunId })
  } catch {
    return await markAudioSceneIndeterminateStep({ generationId: input.generationId, workflowRunId })
  }
}
```

Use `enqueueWorkflowRun` in `dispatchAudioSceneGeneration`. Bind both inside the workflow and after enqueue, following `seedream-layer-dispatch.ts`, so either race is safe.

- [ ] **Step 4: Extend the stranded-task reaper and add an explicit reconciliation command**

Add a bounded sweep for old `queued` Sound Scene rows whether their workflow is unbound or was bound but never claimed. Redispatch those rows using the same generation ID and no new charge; the atomic `queued` → `generating` claim lets only one racing workflow call BytePlus. Do not redispatch `generating` or `indeterminate` rows. Claim stale indeterminate alerts idempotently and emit only IDs, age, provider request ID, and safe status to logs; never emit prompts, references, storage paths, or signed URLs.

Add `scripts/reconcile-audio-scene.ts` for authorized operators. It requires a generation UUID, the matching provider request UUID, a non-empty provider evidence reference, and exactly one resolution:

- `retry-confirmed-not-accepted` moves `indeterminate` back to `queued`, clears workflow ownership, retains the existing charge, and dispatches the same generation ID.
- `refund-confirmed-nondelivery` changes `indeterminate` to `failed` and invokes the one-time Sound Scene refund.

Back both resolutions with a service-only RPC that locks the row and records resolution, evidence reference, operator, and timestamp. The command refuses any other current status and never guesses from elapsed time.

- [ ] **Step 5: Run focused workflow and reaper tests and commit**

Run: `npm run test:run -- src/lib/ai/__tests__/process-audio-scene.test.ts src/lib/ai/__tests__/audio-scene-dispatch.test.ts src/workflows/audio-scene-generation.test.ts src/app/api/cron/reap-stranded-tasks/route.test.ts`

Expected: PASS with provider call count exactly one in duplicate and ambiguous cases.

Commit: `git add src/lib/ai/process-audio-scene.ts src/lib/ai/audio-scene-workflow-steps.ts src/lib/ai/audio-scene-dispatch.ts src/lib/ai/__tests__ src/workflows/audio-scene-generation.ts src/workflows/audio-scene-generation.test.ts scripts/reconcile-audio-scene.ts src/app/api/cron/reap-stranded-tasks/route.ts src/app/api/cron/reap-stranded-tasks/route.test.ts && git commit -m "feat(audio): run sound scenes durably"`

---

## Task 6: Expose Authenticated Sound Scene APIs

**Files:**

- Create: `src/app/api/audio-scenes/route.ts`
- Create: `src/app/api/audio-scenes/route.test.ts`
- Create: `src/app/api/audio-scenes/[id]/route.ts`
- Create: `src/app/api/audio-scenes/[id]/route.test.ts`

- [ ] **Step 1: Write failing request and ownership tests**

Cover unauthenticated access, disabled cohort, malformed prompt parts, over-3,000-character rendered prompt, duration boundaries, settings boundaries, more than three unique references, invalid clip selections, source-mode exclusivity, non-owned asset IDs, insufficient credits, duplicate client generation IDs, immediate dispatch failure, public serialization, refresh, delete while active, completed deletion, and indeterminate deletion refusal.

Use this POST contract:

```ts
export interface CreateAudioSceneRequest {
  generationId: string
  sourceMode: 'text' | 'image'
  promptParts: AudioScenePromptPart[]
  references: AudioSceneReferenceSelection[]
  imageAssetId: string | null
  requestedDurationSeconds: number
  config: AudioSceneOutputConfig
}
```

- [ ] **Step 2: Implement POST as validate → snapshot → atomic charge → dispatch**

Authenticate with the normal server client and recheck the feature gate. Parse with Zod. Render prompt text from structured nodes and server-resolved reference labels. Reject timing nodes when timing is disabled, image source when image mode is disabled, mixed image/audio input, duplicate source keys, or a mismatch between reference nodes and selections.

After snapshotting, call `create_audio_scene_generation`; this is the only point that accepts the charge. If balance is insufficient, remove snapshots and return 402 with the current balance. Dispatch the durable workflow. If immediate dispatch fails, keep the row queued and return 202 because the reaper owns recovery. Return the public generation and updated balance.

- [ ] **Step 3: Implement list, refresh, and safe deletion**

`GET /api/audio-scenes` lists the newest 50 owned rows, signs completed outputs for 15 minutes, and returns no private fields.

`GET /api/audio-scenes/:id` returns one owned public row with a fresh signed output URL.

`DELETE /api/audio-scenes/:id` returns 409 for `queued`, `generating`, or `indeterminate`. For `completed` or refunded `failed`, it deletes only the generation prefix after ownership verification, deletes metadata, and removes the row. It never removes source assets.

- [ ] **Step 4: Run route tests and commit**

Run: `npm run test:run -- src/app/api/audio-scenes/route.test.ts 'src/app/api/audio-scenes/[id]/route.test.ts'`

Expected: PASS.

Commit: `git add src/app/api/audio-scenes/route.ts src/app/api/audio-scenes/route.test.ts 'src/app/api/audio-scenes/[id]' && git commit -m "feat(audio): expose sound scene APIs"`

---

## Task 7: Introduce Audio Studio Routing and the Light Mode Switcher

**Files:**

- Create: `src/app/dashboard/ai-audio/page.tsx`
- Create: `src/components/audio-studio/AudioStudio.tsx`
- Create: `src/components/audio-studio/AudioModeSwitcher.tsx`
- Create: `src/components/audio-studio/__tests__/AudioStudio.test.tsx`
- Create: `src/components/audio-studio/__tests__/AudioModeSwitcher.test.tsx`
- Modify: `src/app/dashboard/ai-voice/page.tsx`
- Modify: `src/components/ai-voice/VoiceStudio.tsx`
- Modify: `src/components/ai-voice/__tests__/VoiceStudio.test.tsx`

- [ ] **Step 1: Write failing route, default-mode, switcher, and draft-preservation tests**

Assert that an enabled user opening `/dashboard/ai-audio` sees Sound Scene, `?mode=voiceover` sees Voiceover, a disabled user sees only Voiceover, the switcher uses light A47 styling, selecting a mode updates the URL without leaving the route, and switching away and back preserves both drafts.

Add a server redirect test asserting exactly:

```ts
expect(redirect).toHaveBeenCalledWith('/dashboard/ai-audio?mode=voiceover')
```

- [ ] **Step 2: Make the legacy page a redirect and create the canonical server page**

Move the existing page's Voiceover data loading to `/dashboard/ai-audio/page.tsx`. Also load the latest 50 Sound Scene rows, sign ready outputs, and calculate feature capabilities for the authenticated user. Keep the same auth redirect and low-credit banner behavior. The old page becomes a server-only redirect.

- [ ] **Step 3: Implement the shell without unmounting either draft**

```tsx
export function AudioStudio(props: AudioStudioProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const mode = parseAudioStudioMode(searchParams.get('mode'), props.feature.soundScene)

  const selectMode = (next: AudioStudioMode) => {
    router.replace(`/dashboard/ai-audio?mode=${next}`, { scroll: false })
  }

  return (
    <>
      <section hidden={mode !== 'sound-scene'} aria-hidden={mode !== 'sound-scene'}>
        <SoundSceneStudio active={mode === 'sound-scene'} mode={mode} onModeChange={selectMode} {...props.soundScene} />
      </section>
      <section hidden={mode !== 'voiceover'} aria-hidden={mode !== 'voiceover'}>
        <VoiceStudio active={mode === 'voiceover'} modeSwitcher={<AudioModeSwitcher mode={mode} onChange={selectMode} />} {...props.voiceover} />
      </section>
    </>
  )
}
```

Keeping both components mounted preserves each unsent draft for the browser session. Add `active` to pause hidden-mode polling. Add `modeSwitcher` to `VoiceStudioProps` and render it where the current desktop and mobile “Create voiceover” labels live; do not change its submit payload, pricing, or `/api/ai-voice` calls.

- [ ] **Step 4: Implement the approved switcher accessibly**

Use the repository's existing dropdown/menu primitives. It is full-width in the composer header, white/light neutral, rounded, and shows icon, active label, and chevron. It contains only Sound Scene and Voiceover, uses menuitem radio semantics, returns focus to the trigger, and supports arrow/Enter/Escape keyboard behavior.

- [ ] **Step 5: Run shell and Voiceover regression tests and commit**

Run: `npm run test:run -- src/components/audio-studio/__tests__/AudioStudio.test.tsx src/components/audio-studio/__tests__/AudioModeSwitcher.test.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx`

Expected: PASS, including unchanged Voiceover endpoint and character-price assertions.

Commit: `git add src/app/dashboard/ai-audio src/app/dashboard/ai-voice/page.tsx src/components/audio-studio src/components/ai-voice/VoiceStudio.tsx src/components/ai-voice/__tests__/VoiceStudio.test.tsx && git commit -m "feat(audio): add Audio Studio mode shell"`

---

## Task 8: Build the Direct Sound Scene Composer and Result Experience

**Files:**

- Create: `src/components/audio-studio/SoundSceneStudio.tsx`
- Create: `src/components/audio-studio/SoundScenePromptEditor.tsx`
- Create: `src/components/audio-studio/AudioReferencePicker.tsx`
- Create: `src/components/audio-studio/AudioClipSelector.tsx`
- Create: `src/components/audio-studio/SoundSceneHistoryList.tsx`
- Create: `src/components/audio-studio/__tests__/SoundSceneStudio.test.tsx`
- Create: `src/components/audio-studio/__tests__/SoundScenePromptEditor.test.tsx`
- Create: `src/components/audio-studio/__tests__/AudioReferencePicker.test.tsx`
- Create: `src/components/audio-studio/__tests__/AudioClipSelector.test.tsx`
- Create: `src/components/audio-studio/__tests__/SoundSceneHistoryList.test.tsx`
- Modify: `package.json`
- Modify: `package-lock.json`

- [ ] **Step 1: Add the Tiptap mention dependencies at the current major/minor**

Run: `npm install @tiptap/extension-mention@3.29.0 @tiptap/suggestion@3.29.0`

Expected: `package.json` and `package-lock.json` update without changing existing Tiptap major versions.

- [ ] **Step 2: Write failing prompt-editor and reference-picker tests**

Assert that typing `@` opens grouped results, selecting a result inserts one atomic node carrying `referenceKey`, deleting the node removes the reference, repeated mentions map to one provider input, the fourth unique reference is blocked, `/` exposes only Insert timing, timing creates a structured millisecond node only when enabled, and text editing cannot mutate a reference key.

Assert search cancellation, loading/empty/error states, audio preview, consent on upload, and clip selection for sources over 30 seconds.

- [ ] **Step 3: Implement the editor as structured data, not a decorated textarea**

Use a Tiptap inline atomic mention node. Convert editor JSON into `AudioScenePromptPart[]`; never parse an asset identity back out of visible text. Timing nodes store integer milliseconds and render a readable timestamp. The `@` suggestion fetches `/api/audio-scenes/references?q=` with an abort controller. The slash suggestion contains exactly one enabled command.

The clip selector uses the browser audio element for preview and exposes start plus duration, capped at 30 seconds and the source end. For headerless PCM upload, show sample rate and mono/stereo fields before upload.

- [ ] **Step 4: Write failing form and history tests**

Cover source-mode draft isolation, image/audio mutual exclusion, 3,000-character limit, 5–120-second custom duration and presets, live 1–4 credit label, disabled insufficient-credit action, collapsed advanced settings, optimistic queued result, polling only while active, completed playback/download/delete, definite failure/refund messaging, and indeterminate “Checking generation” with no retry action.

- [ ] **Step 5: Implement Sound Scene form and result behavior**

Use direct user copy; do not add an AI Director or prompt rewrite step. The main action text is `Generate sound scene · N credits`. POST once with a client-generated UUID, insert the returned queued record, refresh the shared credit balance, and poll `/api/audio-scenes/:id` with bounded backoff while queued/generating/indeterminate. Stop automatic polling after a reasonable visible-session interval for indeterminate rows while retaining the persisted checking state.

Image mode uses an owned uploaded image asset ID and no reference nodes. Preserve text-mode and image-mode drafts independently when switching.

Reuse the current audio player/download patterns. Display Queued, Generating, Ready, Checking generation, and Failed. Do not expose provider payloads, multiple takes, transcript, stems, or timeline controls.

- [ ] **Step 6: Run component tests and commit**

Run: `npm run test:run -- src/components/audio-studio/__tests__`

Expected: PASS.

Commit: `git add package.json package-lock.json src/components/audio-studio && git commit -m "feat(audio): build sound scene composer"`

---

## Task 9: Integrate Audio Navigation, Media Library, Reuse, and Help

**Files:**

- Modify: `src/components/creation/CreationModeNav.tsx`
- Modify: `src/components/creation/__tests__/CreationModeNav.test.tsx`
- Modify: `src/lib/dashboard/routes.ts`
- Modify: `src/lib/dashboard/routes.test.ts`
- Modify: `src/components/dashboard/DashboardCreatorHome.tsx`
- Modify: `src/components/dashboard/DashboardCreatorHome.test.tsx`
- Modify: `src/components/onboarding/CreatorOnboarding.tsx`
- Modify: related mobile navigation tests
- Modify: `src/lib/media-library/types.ts`
- Modify: `src/lib/media-library/normalize.ts`
- Modify: `src/lib/media-library/normalize.test.ts`
- Modify: `src/app/api/media-library/route.ts`
- Modify: `src/app/api/media-library/route.test.ts`
- Modify: `src/app/api/media-library/[type]/[id]/metadata/route.ts`
- Modify: `src/app/api/media-library/[type]/[id]/metadata/route.test.ts`
- Modify: `src/components/media-library/MediaLibrary.tsx`
- Modify: `src/components/media-library/LibraryToolbar.tsx`
- Modify: `src/components/media-library/MediaDetailDialog.tsx`
- Create: `src/components/media-library/AudioDetailView.tsx`
- Modify: relevant Media Library component tests
- Modify: `src/lib/help/faq-entries.ts`
- Modify: `src/lib/help/knowledge-facts.ts`
- Modify: related help tests
- Modify: `src/app/manifest.ts`

- [ ] **Step 1: Write failing navigation and canonical-link tests**

Replace consumer-facing Voice labels with Audio and assert every creation destination points to `/dashboard/ai-audio`, which defaults to Sound Scene. Keep the retired routes untouched. Test desktop navigation, mobile tab/sheet, creator home, onboarding, dashboard route recognition, and manifest copy.

- [ ] **Step 2: Write failing Media Library normalization and API tests**

Keep the internal `MediaType` value `voice` so existing `media_asset_metadata.media_type` does not require a broad migration. Add an explicit discriminator:

```ts
export type AudioSourceKind = 'voiceover' | 'sound-scene' | 'story-voice' | 'reel-voice'

export interface MediaLibraryItem {
  key: string
  id: string
  type: MediaType
  audioSourceKind?: AudioSourceKind
}
```

The real interface retains its existing fields. Sound Scene keys are `voice:sound-scene:<id>` so they cannot collide with another audio table. `normalizeSoundScene` returns `type: 'voice'`, `audioSourceKind: 'sound-scene'`, provider `byteplus`, model label `Seed Audio 1.0`, prompt, durations, charge/refund state, and signed result URL.

- [ ] **Step 3: Aggregate scenes and route operations by source kind**

Extend the library API to query completed `audio_scene_generations` for the owner and sign `audio-scenes` output paths. Include source kind in metadata update requests so the server checks ownership in the correct table before upsert. Allow only a server-defined table map:

```ts
const AUDIO_OWNER_TABLE = {
  voiceover: 'ai_voice_generations',
  'sound-scene': 'audio_scene_generations',
  'story-voice': 'story_scenes',
  'reel-voice': 'ugc_reels',
} as const
```

Never accept a table name from the browser. Route deletion to `/api/audio-scenes/:id` for Sound Scene and keep `/api/ai-voice/:id` for Voiceover. Rename the filter label from Voice to Audio while preserving the internal query value.

- [ ] **Step 4: Add audio-aware details and reuse actions**

Replace the voice-only detail assumption with `AudioDetailView`. Voiceovers retain voice/model/script fields. Sound Scenes show Sound Scene, Seed Audio 1.0, scene brief, requested/actual duration, credits, and status.

`Create with` routes Voiceover to `/dashboard/ai-audio?mode=voiceover` and Sound Scene to `/dashboard/ai-audio?mode=sound-scene`. A Sound Scene can also be selected through the reference picker because Task 3 queries it as a previous creation.

- [ ] **Step 5: Update help and pricing language**

Explain that Audio Studio contains Sound Scene and Voiceover, Sound Scene opens by default, Voiceover keeps character billing, and Sound Scene costs one credit per started 30 seconds of requested duration. Do not state that timing or image soundscapes are generally available unless their subflags have passed Task 4's probes.

- [ ] **Step 6: Run navigation, library, and help tests and commit**

Run: `npm run test:run -- src/components/creation/__tests__/CreationModeNav.test.tsx src/lib/dashboard/routes.test.ts src/components/dashboard/DashboardCreatorHome.test.tsx src/app/api/media-library/route.test.ts 'src/app/api/media-library/[type]/[id]/metadata/route.test.ts' src/lib/media-library/normalize.test.ts src/lib/help`

Expected: PASS.

Commit: `git add src/components/creation src/lib/dashboard/routes.ts src/lib/dashboard/routes.test.ts src/components/dashboard src/components/onboarding src/lib/media-library src/app/api/media-library src/components/media-library src/lib/help src/app/manifest.ts && git commit -m "feat(audio): integrate Audio Studio across consumer surfaces"`

---

## Task 10: Verify the Complete Flow and Prepare a Flagged Rollout

**Files:**

- Create: `src/components/audio-studio/__tests__/AudioStudio.integration.test.tsx`
- Modify: `__tests__/config/next-config.test.ts`
- Modify: `README.md` only if its consumer route inventory contains the old route/name
- Modify: `docs/engineering/architecture/overview.md` only if it inventories consumer media generation domains

- [ ] **Step 1: Add an end-to-end integration test around the user story**

The test starts on canonical Audio Studio with Sound Scene selected, types a brief, inserts one owned audio reference, selects 30 seconds, sees one credit, submits, observes queued then ready, plays the signed private output, sees it in Media Library, reopens it as a reference, and deletes only the output. Add a second case for `?mode=voiceover` proving its existing payload and character charge are unchanged.

- [ ] **Step 2: Add configuration regression checks**

Assert `next.config.js` continues to allow `https://*.bytepluses.com` in `connect-src` and `media-src`, and that workflow/API tracing includes `ffmpeg-static`. The current wildcard already covers `voice.ap-southeast-1.bytepluses.com`; do not widen CSP further. Confirm no route or client bundle references `BYTEPLUS_SEED_AUDIO_API_KEY`.

- [ ] **Step 3: Run focused acceptance checks**

Run: `npm run test:run -- src/components/audio-studio src/app/api/audio-scenes src/lib/ai/__tests__/audio-scene-model.test.ts src/lib/ai/__tests__/audio-scene-media.test.ts src/lib/ai/__tests__/audio-scene-references.test.ts src/lib/ai/__tests__/seed-audio-provider.test.ts src/lib/ai/__tests__/process-audio-scene.test.ts src/app/api/media-library __tests__/config/next-config.test.ts`

Expected: PASS.

- [ ] **Step 4: Run repository-wide verification**

Run: `npm run test:run`

Expected: PASS with no new failure names.

Run: `npm run build`

Expected: PASS.

Run: `npm run docs:check`

Expected: PASS.

Run: `git diff --check`

Expected: no output.

- [ ] **Step 5: Perform the manual browser and paid-provider acceptance pass**

With Sound Scene enabled only for an internal user, verify desktop and mobile light UI, default mode, explicit Voiceover deep link, independent drafts, reference search/preview, long-reference clip selection, credit deduction, page-close durability, playback, download, Media Library reuse, deletion, definite-failure refund, and indeterminate no-refund/no-retry behavior.

Run the Task 4 paid probes again against the production endpoint. Set `AUDIO_STUDIO_IMAGE_MODE_ENABLED=true` and `AUDIO_STUDIO_TIMING_ENABLED=true` only for capabilities that passed. Keep `AUDIO_STUDIO_SOUND_SCENE_USERS` as an internal allowlist until latency, failure, cost, and refund telemetry meet the rollout thresholds in the spec.

- [ ] **Step 6: Request review and commit final verification changes**

Review specifically for authorization on every source/result lookup, media billing invariants, provider acceptance ambiguity, signed URL leakage, workflow duplicate calls, and Voiceover regression risk.

Commit: `git add __tests__/config/next-config.test.ts src/components/audio-studio/__tests__/AudioStudio.integration.test.tsx README.md docs/engineering/architecture/overview.md && git commit -m "test(audio): verify Audio Studio end to end"`

## Completion Checklist

- [ ] Sound Scene is the default Audio Studio mode for enabled users.
- [ ] The legacy AI Voice route opens Voiceover explicitly.
- [ ] Voiceover still posts to `/api/ai-voice` and uses character billing.
- [ ] Sound Scene charges 1–4 credits from requested duration through its own atomic billing identity.
- [ ] Provider calls are durable, at-most-once per claimed generation, and ambiguity-safe.
- [ ] All references are owned, snapshotted, consented where required, private, and limited to three clips of at most 30 seconds.
- [ ] Finished scenes are privately playable, downloadable, deletable, reusable, and visible under Audio in Media Library.
- [ ] Image and timing capabilities remain gated until their paid probes pass.
- [ ] Full tests, build, docs check, and diff check pass.
- [ ] `next-env.d.ts` remains untouched by this feature's commits.
- [ ] Temporary `docs/superpowers/**` planning artifacts are removed before the implementation PR is marked ready, after durable decisions have been reflected in code, tests, Linear, or `docs/engineering/**` as appropriate.
