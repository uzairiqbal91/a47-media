/**
 * Studio jobs (ENG-721): list the gallery/queue, or press Generate.
 *
 * POST only inserts a `waiting` row and then runs one drain pass, so the first slot goes out
 * immediately instead of on the next cron minute. The drain is awaited: a fire-and-forget
 * promise is not guaranteed to finish once the response has gone out.
 */

import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requireStudioStaff } from '@/lib/studio/auth'
import { motionClipRefusal, nearestSeedanceAspect, normalizeOptions, previewUsd, videoReferenceRules, withTaskOpening } from '@/lib/studio/models'
import {
  checkInputAssets,
  inputAssetFromRow,
  jobMedia,
  missingInputs,
  parseStudioInputs,
  pointLinksAtPictures,
  promptForModel,
  resolveRequestedModel,
  sourceClip,
  type InputAsset,
  type RequestedModel,
} from '@/lib/studio/inputs'
import { drainQueue } from '@/lib/studio/queue'
import { isHiggsfieldConfigured } from '@/lib/studio/higgsfield-client'
import { getJob, listJobs } from '@/lib/studio/views'
import type { StudioKind } from '@/lib/studio/types'
import type { Database, Json } from '@/types/database'

// Room for a started paid submit to finish and record its request id; new rows stop at 20 s.
export const maxDuration = 300

export async function GET(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  const params = req.nextUrl.searchParams
  const scope = params.get('scope') === 'mine' ? 'mine' : params.get('scope') === 'active' ? 'active' : 'all'
  const kindParam = params.get('kind')
  const kind: StudioKind | null = kindParam === 'image' || kindParam === 'video' ? kindParam : null
  const limit = Math.min(120, Math.max(1, Number(params.get('limit') ?? 60) || 60))

  try {
    const jobs = await listJobs(actor.service, { viewerId: actor.user.id, scope, kind, limit, before: params.get('before') })
    return NextResponse.json({ jobs })
  } catch (err) {
    console.error('[studio] list failed', err)
    return NextResponse.json({ error: 'Could not load the gallery.' }, { status: 500 })
  }
}

interface CreateBody extends RequestedModel {
  prompt?: unknown
  promptOriginal?: unknown
  options?: unknown
  inputs?: unknown
  /** The composer's id for this Generate press; a repeat of it returns the job it already made. */
  clientRequestId?: unknown
}

type StudioService = SupabaseClient<Database>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The job one press already made, if its request arrived before (and its answer was lost). */
async function jobForPress(service: StudioService, userId: string, clientRequestId: string) {
  const { data, error } = await service.from('studio_generations').select('id').eq('created_by', userId).eq('client_request_id', clientRequestId).maybeSingle()
  if (error) console.error('[studio] press look-up failed', error)
  return data ? getJob(service, data.id) : null
}


export async function POST(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error
  if (!isHiggsfieldConfigured()) {
    return NextResponse.json({ error: 'Studio is not connected to Higgsfield yet (missing API key pair).' }, { status: 503 })
  }

  let body: CreateBody
  try {
    body = (await req.json()) as CreateBody
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }

  // A press no job confirmed yet is sent again with the same id: the unique index turns the repeat
  // into the job it already made, never a second paid one.
  const clientRequestId = typeof body.clientRequestId === 'string' && UUID.test(body.clientRequestId) ? body.clientRequestId : null

  const model = resolveRequestedModel(body)
  if (!model) return NextResponse.json({ error: 'Pick a model first.' }, { status: 400 })

  const typed = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!typed) return NextResponse.json({ error: 'Write what you want to see first.' }, { status: 400 })
  if (typed.length > model.promptMaxChars) {
    return NextResponse.json({ error: `Keep the prompt under ${model.promptMaxChars} characters for ${model.title}.` }, { status: 400 })
  }

  const normalized = normalizeOptions(model, body.options)
  if (normalized.error) return NextResponse.json({ error: normalized.error }, { status: 400 })

  const parsedInputs = parseStudioInputs(body.inputs, model)
  if (parsedInputs.error) return NextResponse.json({ error: parsedInputs.error }, { status: 400 })
  // Checked on every request, attachments or none (ENG-834).
  const missing = missingInputs(model, parsedInputs.inputs)
  if (missing) return NextResponse.json({ error: missing }, { status: 400 })

  const linkByAsset = new Map<string, { url: string; title: string | null }>()
  // Kinds and lengths come from the rows, never the request: they decide what is sent and priced.
  const assets = new Map<string, InputAsset>()
  if (parsedInputs.inputs.length > 0) {
    const { data: found, error: readError } = await actor.service
      .from('studio_assets')
      .select('id, kind, source, provider_url, link_meta, duration_seconds, width, height')
      .in('id', parsedInputs.inputs.map((i) => i.assetId))
    if (readError) return NextResponse.json({ error: 'Studio couldn’t open your pictures and clips just now. Try again in a moment.' }, { status: 502 })
    for (const asset of found ?? []) {
      assets.set(asset.id, inputAssetFromRow(asset))
      if (asset.source !== 'link' || !asset.provider_url) continue
      const title = asset.link_meta && typeof asset.link_meta === 'object' ? (asset.link_meta as { title?: unknown }).title : null
      linkByAsset.set(asset.id, { url: asset.provider_url, title: typeof title === 'string' ? title : null })
    }
    const assetError = checkInputAssets(parsedInputs.inputs, model, assets)
    if (assetError) return NextResponse.json({ error: assetError }, { status: 400 })
  }

  // Grok's pictures are shown by name ("Picture 1") and sent by tag (<IMAGE_0>).
  const pictures = parsedInputs.inputs.filter((i) => i.role === 'reference' && (assets.get(i.assetId)?.kind ?? 'image') === 'image').length
  const named = promptForModel(typed, model, pictures)
  // A model cannot open a web address: every pasted link must already be a reference picture.
  const pointed = pointLinksAtPictures(named, model, parsedInputs.inputs, linkByAsset, (id) => assets.get(id)?.kind ?? 'image')
  if (pointed.error !== null) return NextResponse.json({ error: pointed.error }, { status: 400 })
  // An edit or extension opens with its task, and is stored with the video's own shape (and, for an
  // edit, length), so the length check, the gallery and the price all see what is sent (ENG-832).
  const source = sourceClip(parsedInputs.inputs, assets)
  const prompt = source ? withTaskOpening(pointed.prompt, source.task) : pointed.prompt
  if (prompt.length > model.promptMaxChars) {
    return NextResponse.json({ error: `With "${source?.task === 'edit' ? 'Edit' : 'Extend'} @Video 1:" at its start, the prompt is ${prompt.length - model.promptMaxChars} characters over ${model.title}'s limit. Shorten it a little.` }, { status: 400 })
  }
  if (source) {
    normalized.options.aspect_ratio = nearestSeedanceAspect(source.width, source.height)
    if (source.task === 'edit') normalized.options.duration = Math.round(source.seconds)
  }
  // Beside a reference video, Kling makes up to 10 s (ENG-833). Its sound setting is stored as chosen:
  // the request sent WITH a clip carries no sound field (Kling makes no new sound there and keeps the
  // clip's own), and Sound off makes the saved result silent (ENG-838).
  const withVideo = videoReferenceRules(model, parsedInputs.inputs.map((i) => ({ role: i.role, kind: assets.get(i.assetId)?.kind })))
  if (withVideo && Number(normalized.options.duration) > withVideo.maxDuration) {
    return NextResponse.json({ error: `With a video clip, ${model.title} makes up to ${withVideo.maxDuration} s. Set Length to ${withVideo.maxDuration} s or less.` }, { status: 400 })
  }
  // Facing like the picture, Motion Control takes up to 10 s of the video (ENG-834).
  const media = jobMedia(parsedInputs.inputs, assets)
  const tooLong = motionClipRefusal(model, normalized.options, media.referenceVideoSeconds ?? 0)
  if (tooLong) return NextResponse.json({ error: tooLong }, { status: 400 })

  // Seedance bills reference video, and the video an edit or extension works on, as input seconds
  // measured when the clip was saved; a clip puts Kling on its video-reference rate.
  const estimate = previewUsd(model, normalized.options, parsedInputs.inputs, media)
  const { data: inserted, error: insertError } = await actor.service
    .from('studio_generations')
    .insert({
      created_by: actor.user.id,
      kind: model.kind,
      model_id: model.id,
      endpoint: model.id.startsWith('catalogue:') ? model.id.slice('catalogue:'.length) : model.id,
      prompt,
      // The person's own words: what Enhance rewrote, or the links Generate turned into pointers (so
      // a Remix knows the stored prompt refers to its pictures by position).
      prompt_original:
        typeof body.promptOriginal === 'string' && body.promptOriginal.trim() && body.promptOriginal.trim() !== prompt
          ? body.promptOriginal.trim()
          : named !== prompt
            ? typed
            : null,
      options: normalized.options as Json,
      inputs: parsedInputs.inputs as unknown as Json,
      cost_estimate_usd: estimate,
      client_request_id: clientRequestId,
    })
    .select('id')
    .single()
  if (insertError && clientRequestId) {
    // The same press again (23505), or an insert whose answer was lost after it committed.
    const sent = await jobForPress(actor.service, actor.user.id, clientRequestId)
    if (sent) return NextResponse.json({ job: sent, replayed: true })
  }
  if (insertError || !inserted) {
    console.error('[studio] insert failed', insertError)
    return NextResponse.json({ error: 'Could not queue the job.' }, { status: 500 })
  }

  try {
    await drainQueue(actor.service, { claimBudgetMs: 20_000 })
  } catch (err) {
    console.error('[studio] drain after insert failed', err)
  }

  const job = await getJob(actor.service, inserted.id)
  if (!job) {
    // Made, and perhaps already sent: the composer keeps the press id, so pressing again returns it.
    return NextResponse.json({ error: 'Studio started the job but couldn’t read it back. It will show in Your recent; pressing Generate again won’t start it twice.' }, { status: 500 })
  }
  return NextResponse.json({ job }, { status: 201 })
}
