import { NextRequest, NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { enhancePrompt, type EnhanceInput } from '@/lib/studio/enhance'
import { checkInputAssets, inputAssetFromRow, parseStudioInputs, promptForPeople, resolveRequestedModel, type RequestedModel } from '@/lib/studio/inputs'
import { normalizeOptions } from '@/lib/studio/models'
import { signPaths } from '@/lib/studio/storage'

export const maxDuration = 60

/** The vision model fetches each picture once, within seconds; a long-lived link would only leak. */
const VISION_LINK_SECONDS = 300

/** What a picture taken from a pasted link carries into Enhance: its site and the page's facts. */
function linkOf(row: { source: string; link_meta: unknown }): Pick<EnhanceInput, 'link'> {
  if (row.source !== 'link' || !row.link_meta || typeof row.link_meta !== 'object') return {}
  const meta = row.link_meta as { site?: unknown; title?: unknown; details?: unknown }
  return {
    link: {
      site: typeof meta.site === 'string' ? meta.site : 'the web',
      title: typeof meta.title === 'string' ? meta.title : null,
      details: Array.isArray(meta.details) ? meta.details.filter((d): d is string => typeof d === 'string').slice(0, 6) : [],
    },
  }
}

export async function POST(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  let body: RequestedModel & { prompt?: unknown; options?: unknown; inputs?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }

  // The same model Generate would use, so a catalogue model keeps its real start-picture support.
  const model = resolveRequestedModel(body)
  if (!model) return NextResponse.json({ error: 'Pick a model first.' }, { status: 400 })

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (prompt.length < 3) return NextResponse.json({ error: 'Write a few words first, then Enhance.' }, { status: 400 })
  if (prompt.length > 4000) return NextResponse.json({ error: 'That is too long to enhance. Trim it first.' }, { status: 400 })

  // The same checks Generate applies, so Enhance never writes for pictures or settings it would refuse.
  const parsed = parseStudioInputs(body.inputs, model)
  if (parsed.error) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const normalized = normalizeOptions(model, body.options)
  if (normalized.error) return NextResponse.json({ error: normalized.error }, { status: 400 })

  // Order within each role is the order the model endpoint receives them, which is what the
  // prompt's picture references count against.
  let inputs: EnhanceInput[] = []
  if (parsed.inputs.length > 0) {
    const { data: rows, error: readError } = await actor.service
      .from('studio_assets')
      .select('id, kind, storage_path, thumbnail_path, source, link_meta, duration_seconds')
      .in('id', parsed.inputs.map((i) => i.assetId))
    if (readError) return NextResponse.json({ error: 'Could not open your pictures just now. Try again in a moment.' }, { status: 502 })
    const byId = new Map((rows ?? []).map((r) => [r.id, r]))
    if (parsed.inputs.some((i) => !byId.has(i.assetId))) {
      return NextResponse.json({ error: 'One of the attached pictures could not be found. Remove it and try again.' }, { status: 400 })
    }
    const assetError = checkInputAssets(parsed.inputs, model, new Map([...byId].map(([id, row]) => [id, inputAssetFromRow(row)])))
    if (assetError) return NextResponse.json({ error: assetError }, { status: 400 })
    // The vision model sees pictures: a video clip by its first-second frame, a sound clip not at all.
    const seen = (row: NonNullable<ReturnType<typeof byId.get>>) => (row.kind === 'video' ? row.thumbnail_path : row.kind === 'audio' ? null : row.storage_path)
    const signed = await signPaths(actor.service, [...byId.values()].map(seen).filter((p): p is string => !!p), VISION_LINK_SECONDS)
    inputs = parsed.inputs.map((i) => {
      const row = byId.get(i.assetId)!
      const asset = inputAssetFromRow(row)
      const path = seen(row)
      return { role: i.role, kind: asset.kind, durationSeconds: asset.durationSeconds, url: path ? signed.get(path) ?? '' : '', ...linkOf(row) }
    })
    // What should be shown: every picture, and every video clip that has a frame. A sound clip, or a
    // clip without a frame, is named in words instead.
    const meantToShow = parsed.inputs.filter((i) => !!seen(byId.get(i.assetId)!)).length
    const shown = inputs.filter((i) => i.url).length
    const unsigned = inputs.filter((i) => i.kind === 'image' && !i.url).length
    // Nothing signed is storage having a moment; one missing picture is a picture that is gone.
    if (meantToShow > 0 && shown === 0) {
      return NextResponse.json({ error: 'Could not open your pictures just now. Try again in a moment.' }, { status: 502 })
    }
    if (unsigned > 0) {
      return NextResponse.json({ error: 'One of the attached pictures could not be found. Remove it and try again.' }, { status: 400 })
    }
  }

  try {
    const enhanced = await enhancePrompt({ model, prompt, options: normalized.options, inputs })
    // The rewrite goes into the idea box: Grok's picture tags read as the chips name them.
    return NextResponse.json({ ...enhanced, prompt: promptForPeople(enhanced.prompt, model) })
  } catch (err) {
    console.error('[studio] enhance failed', err)
    return NextResponse.json({ error: 'Enhance did not work this time. Try again in a moment.' }, { status: 502 })
  }
}
