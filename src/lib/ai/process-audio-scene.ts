import 'server-only'
import { createServiceClient } from '@/lib/supabase/service'
import type { AudioSceneOutputConfig, AudioScenePromptPart } from './audio-scene-model'
import { createSeedAudio, SeedAudioError, type SeedAudioReference } from './seed-audio-provider'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'
import { SOUND_SCENE_PER_SECOND, withTax } from '@/lib/costs/vendor-rates'

type Client = Awaited<ReturnType<typeof createServiceClient>>
type Input = { generationId: string; workflowRunId: string }
type Generation = {
  id: string; publisher_id: string; provider_request_id: string; status: string; workflow_run_id: string | null
  source_mode: 'text' | 'image'; prompt_parts: AudioScenePromptPart[]; requested_duration_sec: number
  reference_manifest: { referenceKey?: string; kind: string; extension?: string }[]
  output_config: AudioSceneOutputConfig; credits_refunded: boolean
}
export type ProcessAudioSceneResult =
  | { status: 'completed'; generationId: string }
  | { status: 'failed'; generationId: string; refunded: boolean }
  | { status: 'indeterminate'; generationId: string }
  | { status: 'duplicate'; generationId: string }
const BUCKET = 'audio-scenes'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function generation(client: Client, id: string): Promise<Generation> {
  if (!UUID.test(id)) throw new Error('Invalid Sound Scene generation')
  const { data, error } = await client.from('audio_scene_generations').select(
    'id,publisher_id,provider_request_id,status,workflow_run_id,source_mode,prompt_parts,requested_duration_sec,reference_manifest,output_config,credits_refunded',
  ).eq('id', id).maybeSingle()
  if (error || !data || data.id !== id || !UUID.test(data.publisher_id)) throw new Error('Sound Scene generation is unavailable')
  return data as Generation
}
async function authorize(client: Client, owner: string) {
  const { data, error } = await client.auth.admin.getUserById(owner)
  const user = data?.user as (typeof data.user & { banned_until?: string }) | null
  if (error || user?.id !== owner || (user.banned_until && Date.parse(user.banned_until) > Date.now())) {
    throw new Error('Sound Scene owner is unavailable')
  }
}
async function transition(client: Client, name: string, input: Input, extra = {}): Promise<boolean> {
  const { data, error } = await client.rpc(name, { p_generation_id: input.generationId, p_workflow_run_id: input.workflowRunId, ...extra })
  if (error) throw new Error('Sound Scene state could not be saved')
  return data === true || (Array.isArray(data) && data[0] === true)
}
export async function settleFailedAudioSceneGeneration(generationId: string): Promise<ProcessAudioSceneResult> {
  const client = await createServiceClient()
  const row = await generation(client, generationId)
  if (row.status !== 'failed') return { status: 'duplicate', generationId }
  if (row.credits_refunded) return { status: 'failed', generationId, refunded: true }
  // Compensation uses the persisted owner and matching original debit, even if the owner can no longer generate.
  // The RPC locks the failed row and ledger; this path never claims or calls the provider.
  try { // rpc-trycatch-ok: { error } checked below; any failure becomes a retryable settlement error
    const { data, error } = await client.rpc('refund_audio_scene_credits', { p_generation_id: generationId, p_publisher_id: row.publisher_id })
    if (error) throw new Error('refund')
    if (data === true) return { status: 'failed', generationId, refunded: true }
    const current = await generation(client, generationId)
    if (current.status === 'failed' && current.credits_refunded) return { status: 'failed', generationId, refunded: true }
  } catch { throw new Error('Sound Scene refund settlement requires retry') }
  throw new Error('Sound Scene refund settlement requires retry')
}
export async function markAudioSceneIndeterminate(input: Input): Promise<ProcessAudioSceneResult> {
  const client = await createServiceClient()
  if (await transition(client, 'mark_audio_scene_indeterminate', input)) return { status: 'indeterminate', generationId: input.generationId }
  // A lost completion response must not relabel a successfully persisted output.
  const row = await generation(client, input.generationId)
  if (row.status === 'completed') return { status: 'completed', generationId: input.generationId }
  if (row.status === 'failed') return settleFailedAudioSceneGeneration(input.generationId)
  return { status: row.status === 'indeterminate' ? 'indeterminate' : 'duplicate', generationId: input.generationId }
}
function inputPaths(row: Generation): string[] {
  if (!Array.isArray(row.reference_manifest) || row.reference_manifest.length > 3) throw new Error('Invalid Sound Scene inputs')
  const prefix = `${row.publisher_id}/generations/${row.id}/inputs/`
  if (row.source_mode === 'image') {
    const image = row.reference_manifest[0]
    if (row.reference_manifest.length !== 1 || image.kind !== 'image' || !/^(jpg|png|webp)$/.test(image.extension ?? '')) throw new Error('Invalid Sound Scene inputs')
    return [`${prefix}image.${image.extension}`]
  }
  const keys = [...new Set(row.prompt_parts.filter(part => part.type === 'reference').map(part => part.referenceKey))]
  if (keys.length !== row.reference_manifest.length || keys.some((key, index) => row.reference_manifest[index].referenceKey !== key)) throw new Error('Invalid Sound Scene inputs')
  return row.reference_manifest.map((_, index) => `${prefix}${index}.mp3`)
}
async function cleanup(client: Client, row: Generation, paths: string[]) {
  try {
    const current = await generation(client, row.id)
    if (!['completed', 'failed'].includes(current.status) || current.publisher_id !== row.publisher_id || !paths.length) return
    await authorize(client, row.publisher_id)
    const { error } = await client.storage.from(BUCKET).remove(paths)
    if (error) throw new Error('cleanup')
  } catch { console.error('[audio-scene] input cleanup deferred', { generationId: row.id }) }
}
export async function processAudioSceneGeneration(input: Input): Promise<ProcessAudioSceneResult> {
  const client = await createServiceClient()
  const row = await generation(client, input.generationId)
  if (row.status === 'failed') return settleFailedAudioSceneGeneration(input.generationId)
  if (row.status === 'cancelled') return { status: 'duplicate', generationId: input.generationId }
  await authorize(client, row.publisher_id)
  if (!await transition(client, 'claim_audio_scene_generation', input)) return { status: 'duplicate', generationId: input.generationId }
  let phase: 'inputs' | 'provider' | 'storage' | 'persist' = 'inputs'
  let paths: string[] = []
  try {
    if (row.provider_request_id !== row.id) throw new Error('Invalid Sound Scene request identity')
    paths = inputPaths(row)
    await authorize(client, row.publisher_id)
    const references: SeedAudioReference[] = []
    for (const [index, path] of paths.entries()) {
      const { data, error } = await client.storage.from(BUCKET).createSignedUrl(path, 300)
      if (error || !data?.signedUrl) throw new Error('Sound Scene input is unavailable')
      references.push({ token: `@Audio${index + 1}` as SeedAudioReference['token'], kind: row.source_mode === 'image' ? 'image' : 'audio', signedUrl: data.signedUrl })
    }
    phase = 'provider'
    const result = await createSeedAudio({ requestId: row.id, promptParts: row.prompt_parts, targetDurationSeconds: row.requested_duration_sec,
      references, config: row.output_config, timingEnabled: row.prompt_parts.some(part => part.type === 'timing') })
    // ENG-1141 — BytePlus bills the seconds it generated; keyed on the generation.
    recordVendorCost({
      provider: 'byteplus',
      operation: 'sound_scene',
      costUsd: withTax('byteplus', SOUND_SCENE_PER_SECOND * (Number.isFinite(result.originalDurationSeconds) ? result.originalDurationSeconds : row.requested_duration_sec)),
      basis: 'rate_table',
      externalId: `sound_scene:${row.id}`,
      units: { seconds: result.originalDurationSeconds },
      attribution: { publisherId: row.publisher_id },
    })
    const bytes = result.audio
    const mp3 = Buffer.isBuffer(bytes) && bytes.length > 3 && bytes.length <= 25 * 1024 * 1024
      && (bytes.subarray(0, 3).toString('ascii') === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0))
    if (!mp3 || result.mimeType !== 'audio/mpeg' || !Number.isFinite(result.durationSeconds) || result.durationSeconds <= 0
      || !Number.isFinite(result.originalDurationSeconds) || result.originalDurationSeconds <= 0) throw new Error('Invalid Sound Scene output')
    await authorize(client, row.publisher_id)
    phase = 'storage'
    const outputPath = `${row.publisher_id}/generations/${row.id}/output.mp3`
    const { error } = await client.storage.from(BUCKET).upload(outputPath, bytes, { contentType: 'audio/mpeg', upsert: false })
    if (error) throw new Error('Sound Scene output could not be stored')
    phase = 'persist'
    const completed = await transition(client, 'complete_audio_scene_generation', input, {
      p_output_path: outputPath, p_output_mime_type: 'audio/mpeg', p_output_byte_size: bytes.length,
      p_output_duration_sec: result.durationSeconds, p_original_duration_sec: result.originalDurationSeconds,
    })
    if (!completed) return markAudioSceneIndeterminate(input)
    await cleanup(client, row, paths)
    return { status: 'completed', generationId: row.id }
  } catch (error) {
    const definite = phase === 'inputs' || phase === 'storage' || (phase === 'provider' && error instanceof SeedAudioError && error.outcome === 'definite')
    if (!definite) return markAudioSceneIndeterminate(input)
    const failed = await transition(client, 'fail_audio_scene_generation', input, {
      p_error_code: phase === 'storage' ? 'storage_failed' : error instanceof SeedAudioError ? error.code : 'invalid_request',
    })
    if (!failed) return markAudioSceneIndeterminate(input)
    const settled = await settleFailedAudioSceneGeneration(row.id)
    await cleanup(client, row, paths)
    return settled
  }
}
