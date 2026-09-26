import { NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { isHiggsfieldConfigured, listCatalogue } from '@/lib/studio/higgsfield-client'
import { FEATURED_MODELS } from '@/lib/studio/models'

// Slugs the featured cards already send to, kept out of "More models" so they never appear twice.
const FEATURED_SLUG_PREFIXES = [
  'bytedance/seedance-2.5/',
  'kling-video/v3.0/',
  'kling-video/o3/image-reference',
  'kling-video/o3/video-reference',
  'kling-video/v3/motion-control/',
  'xai/grok-imagine-image-2.0',
  'xai/grok-imagine-video/v1.5/reference-to-video',
]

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
