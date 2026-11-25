import { z } from 'zod'
import { createServiceClient } from '@/lib/supabase/server'
import { dispatchMusicGeneration } from '@/lib/ai/music-dispatch'
import { musicActor, musicError, musicResponse, MusicRequestError, publicMusic, type MusicRow } from '@/lib/ai/music-api'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { readUsageLeftCents } from '@/lib/usage/usage-left'

export const runtime = 'nodejs'

const requestSchema = z.object({
  generationId: z.string().uuid().transform(value => value.toLowerCase()),
  trackType: z.enum(['song', 'background']),
  length: z.enum(['clip', 'full']),
  brief: z.string().trim().min(1).max(2000),
  lyricMode: z.enum(['generated', 'provided']).nullable(),
  providedLyrics: z.string().trim().min(1).max(5000).nullable(),
}).strict().superRefine((value, ctx) => {
  if (value.trackType === 'background') {
    if (value.lyricMode !== null || value.providedLyrics !== null) {
      ctx.addIssue({ code: 'custom', message: 'Background music is instrumental' })
    }
  } else if ((value.lyricMode === 'generated' && value.providedLyrics !== null)
    || (value.lyricMode === 'provided' && value.providedLyrics === null)
    || value.lyricMode === null) {
    ctx.addIssue({ code: 'custom', message: 'Invalid song lyrics choice' })
  }
})

async function balance(service: Awaited<ReturnType<typeof createServiceClient>>, userId: string) {
  // ENG-1142: usage left in cents (this week's allowance + extra usage), not the extra balance alone.
  return readUsageLeftCents(service, userId)
}

function sameSubmission(row: MusicRow, input: z.infer<typeof requestSchema>) {
  return row.track_type === input.trackType && row.length === input.length
    && row.brief === input.brief && row.lyric_mode === input.lyricMode
    && row.provided_lyrics === input.providedLyrics
}

export async function POST(request: Request) {
  try { // rpc-trycatch-ok: this outer handler maps validation, dispatch, and transport errors; the RPC result is checked below.
    const user = await musicActor(true)
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial
    const parsed = requestSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) throw new MusicRequestError('Invalid Music request.', 400)
    const input = parsed.data
    const service = await createServiceClient()
    const { data: existing, error: lookupError } = await service.from('music_generations')
      .select('*').eq('id', input.generationId).eq('publisher_id', user.id).maybeSingle()
    if (lookupError) throw new Error('Music lookup failed')
    if (existing) {
      if (!sameSubmission(existing, input)) throw new MusicRequestError('That generation ID is already in use.', 409)
      return musicResponse({ generation: await publicMusic(service, user.id, existing),
        balance: await balance(service, user.id) })
    }

    let accepted: { data: unknown; error: { message?: string; code?: string } | null }
    try { // rpc-trycatch-ok: a transport throw is uncertain; PostgREST errors are checked via accepted.error.
      accepted = await service.rpc('create_music_generation', {
        p_generation_id: input.generationId, p_publisher_id: user.id,
        p_track_type: input.trackType, p_length: input.length, p_brief: input.brief,
        p_lyric_mode: input.lyricMode, p_provided_lyrics: input.providedLyrics,
      })
    } catch {
      throw new MusicRequestError('Submission is being checked. Refresh before trying again.', 503)
    }
    if (accepted.error?.message === 'Insufficient credits') {
      return musicResponse({ error: 'Not enough usage left', balance: await balance(service, user.id) }, 402)
    }
    if (accepted.error?.message === 'Music idempotency conflict') {
      throw new MusicRequestError('That generation ID is already in use.', 409)
    }
    if (accepted.error || !accepted.data) {
      throw new MusicRequestError('Submission is being checked. Refresh before trying again.', 503)
    }
    const row = (Array.isArray(accepted.data) ? accepted.data[0] : accepted.data) as MusicRow
    try { await dispatchMusicGeneration(service, row.id) } catch { /* queued recovery owns dispatch */ }
    return musicResponse({ generation: await publicMusic(service, user.id, row),
      balance: await balance(service, user.id) }, 202)
  } catch (error) { return musicError(error) }
}

export async function GET() {
  try {
    const user = await musicActor()
    const service = await createServiceClient()
    const { data, error } = await service.from('music_generations').select('*')
      .eq('publisher_id', user.id).order('created_at', { ascending: false }).limit(50)
    if (error) throw new Error('Music lookup failed')
    const generations = await Promise.all((data ?? []).map(row => publicMusic(service, user.id, row)))
    return musicResponse({ generations })
  } catch (error) { return musicError(error) }
}
