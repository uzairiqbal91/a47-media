import { NextRequest, NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { enhancePrompt } from '@/lib/studio/enhance'
import { catalogueModel, findFeaturedModel, normalizeOptions } from '@/lib/studio/models'

export const maxDuration = 60

export async function POST(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  let body: { modelId?: unknown; catalogueSlug?: unknown; kind?: unknown; prompt?: unknown; options?: unknown; hasReference?: unknown; hasStartFrame?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }

  const model =
    (typeof body.modelId === 'string' ? findFeaturedModel(body.modelId) : null) ??
    (typeof body.catalogueSlug === 'string' ? catalogueModel(body.catalogueSlug, body.catalogueSlug, body.kind === 'image' ? 'image' : 'video', []) : null)
  if (!model) return NextResponse.json({ error: 'Pick a model first.' }, { status: 400 })

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (prompt.length < 3) return NextResponse.json({ error: 'Write a few words first, then Enhance.' }, { status: 400 })
  if (prompt.length > 4000) return NextResponse.json({ error: 'That is too long to enhance. Trim it first.' }, { status: 400 })

  const { options } = normalizeOptions(model, body.options)
  try {
    const enhanced = await enhancePrompt({
      model,
      prompt,
      options,
      hasReference: body.hasReference === true,
      hasStartFrame: body.hasStartFrame === true,
    })
    return NextResponse.json({ prompt: enhanced })
  } catch (err) {
    console.error('[studio] enhance failed', err)
    return NextResponse.json({ error: 'Enhance did not work this time. Try again in a moment.' }, { status: 502 })
  }
}
