import { NextRequest, NextResponse } from 'next/server'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { currentVariation } from '@/lib/brand/style-generation-contract'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { assertLetter } from '@/lib/brand/style-generation-run'
import { listStyleVariations, readStyleGeneration } from '@/lib/brand/style-generation-store'
import { brandStyleSpecSchema } from '@/lib/brand/style-generations'
import { previewVideoCover } from '@/lib/brand/style-set-video-cover'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string; generationId: string; letter: string }> }

/** ENG-1549 — the matching video cover of one set in a round (its version on screen). Staff only. */
export async function GET(_request: NextRequest, { params }: Params) {
  const { workspaceId, generationId, letter: rawLetter } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  try {
    const letter = assertLetter(rawLetter.toUpperCase())
    const round = await readStyleGeneration(auth.client, auth.workspaceId, generationId)
    if (!round) return NextResponse.json({ error: 'The round was not found' }, { status: 404 })
    const row = currentVariation(await listStyleVariations(auth.client, round.id), letter)
    const spec = brandStyleSpecSchema.safeParse(row?.spec)
    if (!spec.success) return NextResponse.json({ error: 'That set was not found' }, { status: 404 })
    const slides = (row?.paint_state as { slides?: Array<{ path?: unknown; role?: unknown }> } | null)?.slides ?? []
    const coverPath = (slides.find((slide) => slide.role === 'cover') ?? slides[0])?.path
    return NextResponse.json({ cover: await previewVideoCover(auth.client, auth.workspaceId, { ...spec.data, coverPath: typeof coverPath === 'string' ? coverPath : null, headingFont: round.inputs.brand?.headingFont ?? null }) })
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
