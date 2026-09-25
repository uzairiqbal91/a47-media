/**
 * Studio jobs (ENG-721): list the gallery/queue, or press Generate.
 *
 * POST only inserts a `waiting` row and then runs one drain pass, so the first slot goes out
 * immediately instead of on the next cron minute. The drain is awaited: a fire-and-forget
 * promise is not guaranteed to finish once the response has gone out.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { normalizeOptions, previewUsd } from '@/lib/studio/models'
import { parseStudioInputs, resolveRequestedModel, type RequestedModel } from '@/lib/studio/inputs'
import { drainQueue } from '@/lib/studio/queue'
import { isHiggsfieldConfigured } from '@/lib/studio/higgsfield-client'
import { getJob, listJobs } from '@/lib/studio/views'
import type { StudioKind } from '@/lib/studio/types'
import type { Json } from '@/types/database'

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

  const parsedInputs = parseStudioInputs(body.inputs, model)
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
    await drainQueue(actor.service, { claimBudgetMs: 20_000 })
  } catch (err) {
    console.error('[studio] drain after insert failed', err)
  }

  const job = await getJob(actor.service, inserted.id)
  return NextResponse.json({ job }, { status: 201 })
}
