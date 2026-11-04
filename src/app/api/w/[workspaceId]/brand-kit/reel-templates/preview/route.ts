import { NextRequest, NextResponse } from 'next/server'

import { loadReelBranding } from '@/lib/clip-reel/reel-brand'
import { authoriseReelTemplates } from '@/lib/clip-reel/reel-template-access'
import { PREVIEW_STOCK_CLIP_PATH, appSiteUrl, templatePreviewUrl } from '@/lib/clip-reel/reel-template-preview'
import { getGalleryTemplate } from '@/lib/clip-reel/reel-template-store'

/**
 * ENG-1854 — GET ?ref=template:… → { url }: a gallery card's moving preview in this brand's look,
 * rendered once and kept (about six seconds of the template over a stock clip).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const access = await authoriseReelTemplates((await params).workspaceId)
  if (!access.ok) return access.response
  const ref = req.nextUrl.searchParams.get('ref') ?? ''
  const template = await getGalleryTemplate(access.client, ref).catch(() => null)
  if (!template) return NextResponse.json({ error: 'That template is not in the gallery.' }, { status: 404 })
  try {
    const [branding, workspace] = await Promise.all([
      loadReelBranding(access.client, access.workspaceId),
      access.client.from('client_workspaces').select('name').eq('id', access.workspaceId).maybeSingle(),
    ])
    const brandName = (workspace.data as { name?: string } | null)?.name ?? ''
    const url = await templatePreviewUrl({
      service: access.client, workspaceId: access.workspaceId, kit: template.kit, branding, brandName, handle: null,
      // The configured address, not the request's host (review: a protected preview host answers 401).
      stockClipUrl: `${appSiteUrl()}${PREVIEW_STOCK_CLIP_PATH}`,
    })
    return NextResponse.json({ url })
  } catch (error) {
    console.error('[reel-templates] preview failed', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'The preview could not be made. Try again.' }, { status: 503 })
  }
}
