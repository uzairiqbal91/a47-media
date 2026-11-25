import { z } from 'zod'
import { createServiceClient } from '@/lib/supabase/server'
import { AUDIO_SCENE_BUCKET } from '@/lib/ai/audio-scene-references'
import { audioSceneActor, audioSceneResponse, audioSceneError, AudioSceneRequestError, publicAudioScene, type AudioSceneRow } from '@/lib/ai/audio-scene-api'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

type Context = { params: Promise<{ id: string }> }
async function ownedGeneration(context: Context) {
  const { user } = await audioSceneActor()
  const parsed = z.string().uuid().safeParse((await context.params).id)
  if (!parsed.success) throw new AudioSceneRequestError('Invalid generation ID.', 400)
  const id = parsed.data.toLowerCase()
  const service = await createServiceClient()
  const { data, error } = await service.from('audio_scene_generations').select('*').eq('id', id).eq('publisher_id', user.id).maybeSingle()
  if (error) throw new Error('Lookup failed')
  if (!data || data.publisher_id !== user.id) throw new AudioSceneRequestError('Not found', 404)
  return { service, user, row: data as AudioSceneRow }
}
export async function GET(_request: Request, context: Context) {
  try {
    const { service, user, row } = await ownedGeneration(context)
    return audioSceneResponse({ generation: await publicAudioScene(service, user.id, row) })
  } catch (error) { return audioSceneError(error) }
}
export async function DELETE(_request: Request, context: Context) {
  try {
    const { service, user, row } = await ownedGeneration(context)
    const externalDenial = await forbidIfExternal(service, user.id, 'own_account')
    if (externalDenial) return externalDenial
    if (row.status !== 'completed' && !(row.status === 'failed' && row.credits_refunded)) throw new AudioSceneRequestError('This audio scene must finish being checked before it can be deleted.', 409)
    const prefix = `${user.id}/generations/${row.id}`
    const bucket = service.storage.from(AUDIO_SCENE_BUCKET)
    const paths: string[] = []
    // Generation objects have one bounded inputs directory; never follow source coordinates.
    for (const folder of [prefix, `${prefix}/inputs`]) {
      for (let offset = 0; ; offset += 100) {
        const { data, error } = await bucket.list(folder, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } })
        if (error || !data) throw new Error('Storage lookup failed')
        for (const entry of data) {
          if (!entry.id) {
            if (folder !== prefix || entry.name !== 'inputs') throw new Error('Unexpected generation directory')
            continue
          }
          if (!entry.name || /[\\/%?#\x00-\x1f]/.test(entry.name) || entry.name === '.' || entry.name === '..') throw new Error('Invalid object name')
          paths.push(`${folder}/${entry.name}`)
        }
        if (data.length < 100) break
      }
    }
    if (paths.length) {
      const { error } = await bucket.remove(paths)
      if (error) throw new Error('Storage cleanup failed')
    }
    // Preserve the request identity referenced by the immutable credit ledger.
    const { error: metadataError } = await service.from('media_generation_requests').update({ prompt: '', negative_prompt: null, settings: {} })
      .eq('id', row.media_request_id).eq('publisher_id', user.id).eq('kind', 'audio_scene')
    if (metadataError) throw new Error('Metadata cleanup failed')
    const { data: deleted, error } = await service.from('audio_scene_generations').delete()
      .eq('id', row.id).eq('publisher_id', user.id).eq('status', row.status).eq('credits_refunded', row.credits_refunded).select('id').maybeSingle()
    if (error || !deleted) throw new Error('Generation cleanup failed')
    return audioSceneResponse({ success: true })
  } catch (error) { return audioSceneError(error) }
}
