/**
 * Studio jobs (ENG-721): list the gallery/queue, or press Generate.
 *
 * POST only inserts a `waiting` row and then runs one drain pass, so the first slot goes out
 * immediately instead of on the next cron minute. The drain is awaited: a fire-and-forget
 * promise is not guaranteed to finish once the response has gone out.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { catalogueModel, findFeaturedModel, normalizeOptions, previewUsd, type StudioModel } from '@/lib/studio/models'
import { drainQueue, loadSettings, spentTodayUsd } from '@/lib/studio/queue'
import { isHiggsfieldConfigured } from '@/lib/studio/higgsfield-client'
import { getJob, listJobs } from '@/lib/studio/views'
import type { StudioInput, StudioKind } from '@/lib/studio/types'
import type { Json } from '@/types/database'

export const maxDuration = 60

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

interface CreateBody {
  modelId?: unknown
  catalogue?: { slug?: unknown; title?: unknown; kind?: unknown; operationTypes?: unknown }
  prompt?: unknown
  promptOriginal?: unknown
  options?: unknown
  inputs?: unknown
}

function resolveRequestedModel(body: CreateBody): StudioModel | null {
  if (typeof body.modelId === 'string') {
    const featured = findFeaturedModel(body.modelId)
    if (featured) return featured
  }
  const c = body.catalogue
  if (c && typeof c.slug === 'string' && /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)+$/i.test(c.slug)) {
    const kind: StudioKind = c.kind === 'image' ? 'image' : 'video'
    const ops = Array.isArray(c.operationTypes) ? c.operationTypes.map(String) : []
    return catalogueModel(c.slug, typeof c.title === 'string' ? c.title : c.slug, kind, ops)
  }
  return null
}

function parseInputs(raw: unknown, model: StudioModel): { inputs: StudioInput[]; error: string | null } {
  if (raw === undefined || raw === null) return { inputs: [], error: null }
  if (!Array.isArray(raw)) return { inputs: [], error: 'Attached pictures are malformed.' }
  const inputs: StudioInput[] = []
  for (const item of raw) {
    const o = item as { assetId?: unknown; role?: unknown }
    if (!o || typeof o.assetId !== 'string' || !/^[0-9a-f-]{36}$/i.test(o.assetId)) {
      return { inputs: [], error: 'Attached pictures are malformed.' }
    }
    const role = o.role === 'start' || o.role === 'end' || o.role === 'reference' ? o.role : null
    if (!role) return { inputs: [], error: 'Attached pictures are malformed.' }
    inputs.push({ assetId: o.assetId, role })
  }
  const starts = inputs.filter((i) => i.role === 'start').length
  const ends = inputs.filter((i) => i.role === 'end').length
  const refs = inputs.filter((i) => i.role === 'reference').length
  if (starts > 1 || ends > 1) return { inputs: [], error: 'Only one start and one end picture.' }
  if (starts > 0 && !model.supports.startFrame) return { inputs: [], error: `${model.title} does not take a start picture.` }
  if (ends > 0 && !model.supports.endFrame) return { inputs: [], error: `${model.title} does not take an end picture.` }
  if (ends > 0 && starts === 0) return { inputs: [], error: 'An end picture needs a start picture.' }
  if (refs > model.supports.references) {
    return { inputs: [], error: model.supports.references === 0 ? `${model.title} does not take reference pictures.` : `${model.title} takes up to ${model.supports.references} reference pictures.` }
  }
  if (model.id === 'kling-3.0' && refs > 0 && starts > 0) {
    return { inputs: [], error: 'Kling takes either a start picture or reference pictures, not both.' }
  }
  return { inputs, error: null }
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

  const model = resolveRequestedModel(body)
  if (!model) return NextResponse.json({ error: 'Pick a model first.' }, { status: 400 })

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!prompt) return NextResponse.json({ error: 'Write what you want to see first.' }, { status: 400 })
  if (prompt.length > model.promptMaxChars) {
    return NextResponse.json({ error: `Keep the prompt under ${model.promptMaxChars} characters for ${model.title}.` }, { status: 400 })
  }

  const normalized = normalizeOptions(model, body.options)
  if (normalized.error) return NextResponse.json({ error: normalized.error }, { status: 400 })

  const parsedInputs = parseInputs(body.inputs, model)
  if (parsedInputs.error) return NextResponse.json({ error: parsedInputs.error }, { status: 400 })

  if (parsedInputs.inputs.length > 0) {
    const { data: found } = await actor.service
      .from('studio_assets')
      .select('id, kind')
      .in('id', parsedInputs.inputs.map((i) => i.assetId))
    const ok = new Set((found ?? []).filter((a) => a.kind === 'image').map((a) => a.id))
    if (parsedInputs.inputs.some((i) => !ok.has(i.assetId))) {
      return NextResponse.json({ error: 'One of the attached pictures could not be found.' }, { status: 400 })
    }
  }

  const estimate = previewUsd(model, normalized.options, parsedInputs.inputs)
  const [settings, spent] = await Promise.all([loadSettings(actor.service), spentTodayUsd(actor.service)])
  if (spent + estimate > settings.dailyCapUsd) {
    return NextResponse.json(
      { error: `Today's team budget of $${settings.dailyCapUsd.toFixed(0)} is used up. It resets at 08:00 Kuala Lumpur time.` },
      { status: 409 },
    )
  }

  const { data: inserted, error: insertError } = await actor.service
    .from('studio_generations')
    .insert({
      created_by: actor.user.id,
      kind: model.kind,
      model_id: model.id,
      endpoint: model.id.startsWith('catalogue:') ? model.id.slice('catalogue:'.length) : model.id,
      prompt,
      prompt_original: typeof body.promptOriginal === 'string' && body.promptOriginal.trim() && body.promptOriginal.trim() !== prompt ? body.promptOriginal.trim() : null,
      options: normalized.options as Json,
      inputs: parsedInputs.inputs as unknown as Json,
      cost_estimate_usd: estimate,
    })
    .select('id')
    .single()
  if (insertError || !inserted) {
    console.error('[studio] insert failed', insertError)
    return NextResponse.json({ error: 'Could not queue the job.' }, { status: 500 })
  }

  try {
    await drainQueue(actor.service)
  } catch (err) {
    console.error('[studio] drain after insert failed', err)
  }

  const job = await getJob(actor.service, inserted.id)
  return NextResponse.json({ job }, { status: 201 })
}
