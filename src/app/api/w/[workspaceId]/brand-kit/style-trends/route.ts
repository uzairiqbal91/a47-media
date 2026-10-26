import { NextRequest, NextResponse } from 'next/server'

import { authoriseStyleGeneration } from '@/lib/brand/style-generation-access'
import { styleRoundErrorResponse } from '@/lib/brand/style-generation-http'
import { carouselPaintSize } from '@/lib/brand/style-generation-plan'
import { STYLE_TREND_FORMATS, trendWireframeSvg } from '@/lib/brand/style-trend-library'
import { suggestTrendFormatsForBrand } from '@/lib/brand/style-trend-suggest'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string }> }

/**
 * ENG-1550 — the trend library and five formats suggested for this brand. Staff only, like the
 * generator. Wireframes are small SVG data URLs drawn from each slide's parts.
 */
export async function GET(_request: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authoriseStyleGeneration(workspaceId)
  if (!auth.ok) return auth.response
  try {
    const size = carouselPaintSize()
    const formats = STYLE_TREND_FORMATS.map((format) => ({
      id: format.id,
      name: format.name,
      description: format.description,
      kind: format.kind,
      suggestedTags: format.suggestedTags,
      slides: format.slides,
      wireframeUrls: format.slides.map((slide) => `data:image/svg+xml;base64,${Buffer.from(trendWireframeSvg(slide, size)).toString('base64')}`),
    }))
    const suggested = await suggestTrendFormatsForBrand(auth.client, auth.workspaceId)
    return NextResponse.json({ formats, suggested })
  } catch (error) {
    return styleRoundErrorResponse(error)
  }
}
