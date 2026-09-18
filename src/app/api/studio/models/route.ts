import { NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { isHiggsfieldConfigured, listCatalogue } from '@/lib/studio/higgsfield-client'
import { FEATURED_MODELS } from '@/lib/studio/models'

const FEATURED_SLUG_PREFIXES = ['bytedance/seedance-2.5/', 'kling-video/v3.0/', 'kling-video/o3/image-reference', 'xai/grok-imagine-image-2.0']

/** The three headline models plus everything else the key can reach, read live from Higgsfield. */
export async function GET() {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  let catalogue: Awaited<ReturnType<typeof listCatalogue>> = []
  if (isHiggsfieldConfigured()) {
    try {
      catalogue = (await listCatalogue()).filter((m) => !FEATURED_SLUG_PREFIXES.some((p) => m.slug.startsWith(p)))
    } catch (err) {
      console.error('[studio] catalogue failed', err)
    }
  }
  return NextResponse.json({ featured: FEATURED_MODELS, catalogue })
}
