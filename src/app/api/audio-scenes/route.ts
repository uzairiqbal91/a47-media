import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { createServiceClient } from '@/lib/supabase/server'
import { AUDIO_SCENE_MODEL, AUDIO_SCENE_MAX_PROMPT_CHARS, calculateAudioSceneCredits } from '@/lib/ai/audio-scene-model'
import { AudioSceneReferenceError, resolveAndSnapshotAudioSceneInputs, cleanupAudioSceneInputSnapshots } from '@/lib/ai/audio-scene-references'
import { dispatchAudioSceneGeneration } from '@/lib/ai/audio-scene-dispatch'
import { getAudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { audioSceneActor, audioSceneResponse, audioSceneError, AudioSceneRequestError, publicAudioScene, type AudioSceneRow } from '@/lib/ai/audio-scene-api'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { readUsageLeftCents } from '@/lib/usage/usage-left'

export const runtime = 'nodejs'
export const maxDuration = 120

const id = z.string().uuid().transform(value => value.toLowerCase())
const referenceKey = z.string().max(255).regex(/^(?:stock-voice:[a-zA-Z0-9-]+|(?:cloned-voice|upload|voiceover|sound-scene):[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/).transform(value => value.toLowerCase())
const selection = z.object({ referenceKey, clipStartSeconds: z.number().finite().min(0), clipDurationSeconds: z.number().finite().gt(0).max(30) }).strict()
const requestSchema = z.object({
  generationId: id,
  sourceMode: z.enum(['text', 'image']),
  promptParts: z.array(z.discriminatedUnion('type', [
    z.object({ type: z.literal('text'), text: z.string().max(AUDIO_SCENE_MAX_PROMPT_CHARS) }).strict(),
    z.object({ type: z.literal('reference'), referenceKey }).strict(),
    z.object({ type: z.literal('timing'), startMilliseconds: z.number().int().min(0).max(120_000), endMilliseconds: z.number().int().min(0).max(120_000) }).strict(),
  ])).min(1).max(AUDIO_SCENE_MAX_PROMPT_CHARS),
  references: z.array(selection).max(3),
  imageAssetId: id.nullable(),
  requestedDurationSeconds: z.number().int().min(5).max(120),
  config: z.object({ speechRate: z.number().int().min(-50).max(100), loudness: z.number().int().min(-50).max(100), pitch: z.number().int().min(-12).max(12), format: z.literal('mp3'), sampleRate: z.literal(44100) }).strict(),
}).strict()
export type CreateAudioSceneRequest = z.infer<typeof requestSchema>

function invalidRequest(): never { throw new AudioSceneRequestError('Invalid audio scene request.', 400) }
function orderedReferences(input: CreateAudioSceneRequest, imageModeEnabled: boolean, timingEnabled: boolean) {
  if (input.promptParts.some(part => part.type === 'timing' && (!timingEnabled || part.startMilliseconds >= part.endMilliseconds || part.startMilliseconds % 100 !== 0 || part.endMilliseconds % 100 !== 0 || part.endMilliseconds > input.requestedDurationSeconds * 1000))) invalidRequest()
  const keys = [...new Set(input.promptParts.flatMap(part => part.type === 'reference' ? [part.referenceKey] : []))]
  if (input.sourceMode === 'image' ? !imageModeEnabled || !input.imageAssetId || keys.length > 0 || input.references.length > 0 : input.imageAssetId !== null) invalidRequest()
  const selections = new Map(input.references.map(item => [item.referenceKey, item]))
  if (selections.size !== input.references.length || keys.length !== selections.size || keys.some(key => !selections.has(key))) invalidRequest()
  const literalText = input.promptParts.map(part => part.type === 'text' ? part.text : ' ').join('')
  if (/@Audio\d/i.test(literalText)) invalidRequest()
  const providerPrompt = input.promptParts.map(part => part.type === 'text' ? part.text : part.type === 'reference' ? `@Audio${keys.indexOf(part.referenceKey) + 1}` : `[${(part.startMilliseconds / 1000).toFixed(1)}s:${(part.endMilliseconds / 1000).toFixed(1)}s]`).join('')
  if (!providerPrompt.trim() || `${providerPrompt}\nTarget duration: ${input.requestedDurationSeconds} seconds.`.length > AUDIO_SCENE_MAX_PROMPT_CHARS) invalidRequest()
  return keys.map(key => selections.get(key)!)
}
function sameSubmission(row: AudioSceneRow, input: CreateAudioSceneRequest, references: CreateAudioSceneRequest['references']) {
  if (row.source_mode !== input.sourceMode || row.requested_duration_sec !== input.requestedDurationSeconds
    || !isDeepStrictEqual(row.prompt_parts, input.promptParts) || !isDeepStrictEqual(row.output_config, input.config)) return false
  if (!Array.isArray(row.reference_manifest)) return false
  if (input.sourceMode === 'image') {
    const manifest = z.array(z.object({ kind: z.literal('image'), sourceId: id })).safeParse(row.reference_manifest)
    return manifest.success && manifest.data.length === 1 && manifest.data[0].sourceId === input.imageAssetId
  }
  const manifest = z.array(selection.strip()).safeParse(row.reference_manifest)
  return manifest.success && isDeepStrictEqual(manifest.data, references)
}
async function balance(service: Awaited<ReturnType<typeof createServiceClient>>, userId: string): Promise<number | null> {
  // ENG-1142: usage left in cents (this week's allowance + extra usage), not the extra balance alone.
  return readUsageLeftCents(service, userId)
}
/** Cookie route. The publisher id is the signed-in person, and that person is charged. */
export async function POST(request: Request) {
  try {
    const { user } = await audioSceneActor()
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial
    return await runPublisherAudioScenePost(request, user.id)
  } catch (error) {
    return audioSceneError(error)
  }
}

/** Shared by the cookie route and MCP. `publisherId` is the human who is charged. */
export async function runPublisherAudioScenePost(
  request: Request,
  publisherId: string,
  options?: { actorAlreadyAuthorized?: boolean },
) {
  try {
    const feature = getAudioSceneFeature()
    if (!feature.soundScene) throw new AudioSceneRequestError('Not found', 404)
    const parsed = requestSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) invalidRequest()
    const input = parsed.data
    const references = orderedReferences(input, feature.imageMode, feature.timing)
    const service = await createServiceClient()
    const { data: existing, error: lookupError } = await service.from('audio_scene_generations').select('*').eq('id', input.generationId).eq('publisher_id', publisherId).maybeSingle()
    if (lookupError) throw new Error('Lookup failed')
    if (existing) {
      if (existing.publisher_id !== publisherId || !sameSubmission(existing as AudioSceneRow, input, references)) throw new AudioSceneRequestError('That generation ID is already in use.', 409)
      return audioSceneResponse({
        generation: await publicAudioScene(service, publisherId, existing as AudioSceneRow),
        balance: await balance(service, publisherId),
        replayed: true,
      })
    }
    const snapshots = await resolveAndSnapshotAudioSceneInputs({ userId: publisherId, generationId: input.generationId, sourceMode: input.sourceMode, references, imageAssetId: input.imageAssetId, actorAlreadyAuthorized: options?.actorAlreadyAuthorized === true })
    const labels = z.array(z.object({ referenceKey: z.string().optional(), label: z.string().max(255) })).safeParse(snapshots.safeManifest)
    const rendered = labels.success ? input.promptParts.map(part => part.type === 'text' ? part.text : part.type === 'reference'
      ? `@${labels.data.find(item => item.referenceKey === part.referenceKey)?.label ?? ''}` : '').join('') : ''
    if (!rendered.trim() || rendered.length > AUDIO_SCENE_MAX_PROMPT_CHARS
      || !labels.success || references.some(reference => !labels.data.some(item => item.referenceKey === reference.referenceKey))) {
      await cleanupAudioSceneInputSnapshots(publisherId, input.generationId, snapshots.snapshotPaths)
      invalidRequest()
    }
    let accepted: { data: unknown; error: { message?: string; code?: string } | null }
    try { // rpc-trycatch-ok: { error } checked below; the try maps a network throw to 503 (outcome unknown)
      accepted = await service.rpc('create_audio_scene_generation', {
        p_generation_id: input.generationId, p_publisher_id: publisherId, p_media_request_id: input.generationId,
        p_source_mode: input.sourceMode, p_prompt: rendered, p_prompt_parts: input.promptParts,
        p_requested_duration_sec: input.requestedDurationSeconds, p_reference_manifest: snapshots.safeManifest,
        p_output_config: input.config, p_model: AUDIO_SCENE_MODEL, p_provider_request_id: input.generationId,
        p_credits: calculateAudioSceneCredits(input.requestedDurationSeconds),
      })
    } catch { throw new AudioSceneRequestError('Submission is being checked. Refresh before trying again.', 503) }
    if (accepted.error?.code === 'P0001' && accepted.error.message === 'Insufficient credits') {
      await cleanupAudioSceneInputSnapshots(publisherId, input.generationId, snapshots.snapshotPaths)
      return audioSceneResponse({ error: 'Not enough usage left', balance: await balance(service, publisherId) }, 402)
    }
    if (accepted.error?.message === 'Sound Scene idempotency conflict') throw new AudioSceneRequestError('That generation ID is already in use.', 409)
    // An uncertain acceptance must retain its snapshots; the row may already exist.
    if (accepted.error || !accepted.data) throw new AudioSceneRequestError('Submission is being checked. Refresh before trying again.', 503)
    const row = (Array.isArray(accepted.data) ? accepted.data[0] : accepted.data) as AudioSceneRow
    try { await dispatchAudioSceneGeneration(service, row.id) } catch { /* The queued-row reaper owns recovery. */ }
    return audioSceneResponse({ generation: await publicAudioScene(service, publisherId, row), balance: await balance(service, publisherId) }, 202)
  } catch (error) {
    if (error instanceof AudioSceneReferenceError) return audioSceneResponse({ error: 'That reference is unavailable.' }, 400)
    return audioSceneError(error)
  }
}
export async function GET() {
  try {
    const { user } = await audioSceneActor()
    const service = await createServiceClient()
    const { data, error } = await service.from('audio_scene_generations').select('*').eq('publisher_id', user.id).order('created_at', { ascending: false }).limit(50)
    if (error) throw new Error('Lookup failed')
    const generations = await Promise.all((data ?? []).map(row => publicAudioScene(service, user.id, row as AudioSceneRow)))
    return audioSceneResponse({ generations })
  } catch (error) { return audioSceneError(error) }
}
