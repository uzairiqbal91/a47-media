import { z } from 'zod'
import { createServiceClient } from '@/lib/supabase/server'
import { musicActor, musicError, musicResponse, MusicRequestError, publicMusic } from '@/lib/ai/music-api'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'

type Context = { params: Promise<{ id: string }> }

async function ownedGeneration(context: Context) {
  const user = await musicActor()
  const parsed = z.string().uuid().safeParse((await context.params).id)
  if (!parsed.success) throw new MusicRequestError('Invalid generation ID.', 400)
  const id = parsed.data.toLowerCase()
  const service = await createServiceClient()
  const { data: row, error } = await service.from('music_generations').select('*')
    .eq('id', id).eq('publisher_id', user.id).maybeSingle()
  if (error) throw new Error('Music lookup failed')
  if (!row || row.publisher_id !== user.id) throw new MusicRequestError('Not found', 404)
  return { user, service, row }
}

export async function GET(_request: Request, context: Context) {
  try {
    const { user, service, row } = await ownedGeneration(context)
    return musicResponse({ generation: await publicMusic(service, user.id, row) })
  } catch (error) { return musicError(error) }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const { user, service, row } = await ownedGeneration(context)
    const externalDenial = await forbidIfExternal(service, user.id, 'own_account')
    if (externalDenial) return externalDenial
    if (row.status !== 'completed' && !(row.status === 'failed' && row.credits_refunded)) {
      throw new MusicRequestError('This track must finish being checked before it can be deleted.', 409)
    }
    const expectedPath = `${user.id}/music/${row.id}/output.mp3`
    if (row.output_path && row.output_path !== expectedPath) throw new Error('Music output path mismatch')
    if (row.status === 'completed') {
      if (row.output_path !== expectedPath) throw new Error('Music output is unavailable')
      const { error } = await service.storage.from('audio-scenes').remove([expectedPath])
      if (error) throw new Error('Music storage cleanup failed')
    }
    const { error: metadataError } = await service.from('media_generation_requests')
      .update({ prompt: '', negative_prompt: null, settings: {} })
      .eq('id', row.media_request_id).eq('publisher_id', user.id).eq('kind', 'music')
    if (metadataError) throw new Error('Music metadata cleanup failed')
    const { data: deleted, error } = await service.from('music_generations').delete()
      .eq('id', row.id).eq('publisher_id', user.id).eq('status', row.status)
      .eq('credits_refunded', row.credits_refunded).select('id').maybeSingle()
    if (error || !deleted) throw new Error('Music cleanup failed')
    return musicResponse({ success: true })
  } catch (error) { return musicError(error) }
}
