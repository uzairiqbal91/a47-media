import { NextRequest, NextResponse, after } from 'next/server'
import { z } from 'zod'
import sharp from 'sharp'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { PICTURE_MAX_PIXELS, formatOfPicture, groundColourOf, kitFromPicture } from '@/lib/clip-reel/video-kit-learn'
import { VIDEO_CANVAS } from '@/lib/clip-reel/video-kit'
import { saveLearnedVideoKit, startLearningVideoKit } from '@/lib/clip-reel/video-kit-store'
import { VIDEO_STYLE_EXAMPLES_MAX, VIDEO_STYLE_EXAMPLES_MIN, VIDEO_STYLE_LEARN_OPERATION, failReelLearning, learnVideoKitFromLinks } from '@/lib/clip-reel/video-kit-learn-links'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { classifyReelSourceUrl, isResolvableSocialPost } from '@/lib/ingest/social-post-media'
import { analyseReferenceSlide } from '@/lib/content/eval/carousel-reference-analysis'
import { createClient } from '@/lib/supabase/server'
import { enqueueWorkflowRun } from '@/lib/workflow/enqueue'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { learnReelLookWorkflow } from '@/workflows/learn-reel-look'

/**
 * ENG-1274 (V10) — learn a video style from a template picture (multipart `file`, optional `name`).
 * A 4:5 picture makes a carousel style, a 9:16 one a reel style. The style is saved waiting for a
 * person's check (status ready): the card shows its picture drawn in this brand, with the video box
 * shown, for them to confirm (video-styles POST confirm) or discard (delete).
 * The workspace's owner or staff, never an external reviewer; a few a hour per person.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

/** Under Vercel's 4.5 MB request cap, so a too-big picture is told so here, not dropped by the platform. */
const MAX_BYTES = 4 * 1024 * 1024
const LEARN_PER_HOUR = 10
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

type Params = { params: Promise<{ workspaceId: string }> }

const linksSchema = z.object({
  format: z.enum(['carousel', 'reel']),
  links: z.array(z.string().trim().url().max(2_048)).max(20),
  name: z.string().max(200).optional(),
})

/**
 * A link's identity for de-duplication. An Instagram post is its shortcode (case matters), however it
 * was linked (/p/, /reel/, under a username); anything else is host and path, without tracking.
 */
function linkKey(url: string): string {
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '')
    const ig = host.endsWith('instagram.com') ? /\/(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/.exec(u.pathname) : null
    return ig ? `instagram:${ig[1]}` : `${host}${u.pathname.replace(/\/+$/, '')}`
  } catch { return url }
}

const REEL_PLATFORMS = new Set(['instagram', 'tiktok', 'x'])

/**
 * ENG-1274 part 2 — JSON { format, links, name? }: learn from example posts in the background.
 * Carousels: 2 to 6 Instagram carousel posts, which agree on the look. Reels (ENG-2018): ONE
 * Instagram, TikTok or X reel, read across the whole video in a durable job, so the look is that
 * reel's and never a blend of several.
 */
async function learnFromLinks(req: NextRequest, workspaceId: string, userId: string, client: Parameters<typeof startLearningVideoKit>[0]) {
  const body = linksSchema.safeParse(await req.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'Paste the links, one per line.' }, { status: 400 })
  const seen = new Set<string>()
  const links = body.data.links.filter((l) => !seen.has(linkKey(l)) && Boolean(seen.add(linkKey(l))))
  const wrong = links.filter((l) => (body.data.format === 'carousel'
    ? !(isResolvableSocialPost(l) && /instagram\.com\/p\//i.test(l))
    : (() => { const t = classifyReelSourceUrl(l); return !t.ok || !REEL_PLATFORMS.has(t.platform) })()))
  if (wrong.length) {
    return NextResponse.json({ error: body.data.format === 'carousel'
      ? `These are not Instagram carousel posts: ${wrong.join(', ')}`
      : `These are not Instagram, TikTok or X video posts: ${wrong.join(', ')}` }, { status: 422 })
  }
  if (body.data.format === 'reel' && links.length !== 1) {
    return NextResponse.json({ error: 'Paste one reel. The look is copied from that reel, so it comes out just like it.' }, { status: 422 })
  }
  if (body.data.format === 'carousel' && (links.length < VIDEO_STYLE_EXAMPLES_MIN || links.length > VIDEO_STYLE_EXAMPLES_MAX)) {
    return NextResponse.json({ error: `Use ${VIDEO_STYLE_EXAMPLES_MIN} to ${VIDEO_STYLE_EXAMPLES_MAX} different examples (3 or more works best).` }, { status: 422 })
  }
  const limit = checkRateLimit(`video-style-learn:${userId}`, LEARN_PER_HOUR, 3_600_000)
  if (!limit.allowed) return NextResponse.json({ error: 'Too many styles learned this hour. Try again later.' }, { status: 429 })
  const name = body.data.name?.trim() || (body.data.format === 'reel' ? 'Reel from your example' : 'Carousel from your examples')
  const started = await startLearningVideoKit(client, workspaceId, { name, format: body.data.format, links })
  if (!started.ok) return NextResponse.json({ error: started.error }, { status: started.status })
  if (body.data.format === 'reel') {
    const run = await enqueueWorkflowRun(learnReelLookWorkflow, { styleId: started.styleId!, workspaceId, actorUserId: userId }, {
      label: '[learn-reel-look]',
      context: { styleId: started.styleId, workspaceId },
    })
    if (!run.started) {
      await failReelLearning(client, started.styleId!, 'The job did not start. Try again.')
      return NextResponse.json({ error: 'The job did not start. Try again.' }, { status: 503 })
    }
    return NextResponse.json({ styleId: started.styleId, format: body.data.format, name }, { status: 202 })
  }
  // In the background: the card shows "Learning…" and picks up the result.
  after(() => learnVideoKitFromLinks(client, started.styleId!, userId).then(() => undefined, () => undefined))
  return NextResponse.json({ styleId: started.styleId, format: body.data.format, name }, { status: 202 })
}

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const denial = await forbidIfExternal(actor.client, user.id)
  if (denial) return denial
  if (req.headers.get('content-type')?.includes('application/json')) return learnFromLinks(req, workspaceId, user.id, actor.client)
  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: 'Add a picture of the look you want.' }, { status: 400 })
  if (!IMAGE_TYPES.has(file.type)) return NextResponse.json({ error: 'Use a PNG, JPEG or WebP picture.' }, { status: 415 })
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'The picture is over 4 MB. Save it smaller and try again.' }, { status: 413 })
  const buffer = Buffer.from(await file.arrayBuffer())
  // What the file IS, not what the browser called it; and never a picture too big to decode safely.
  const meta = await sharp(buffer, { limitInputPixels: PICTURE_MAX_PIXELS }).metadata().catch(() => null)
  if (!meta?.width || !meta.height || !['png', 'jpeg', 'webp'].includes(meta.format ?? '')) {
    return NextResponse.json({ error: 'That picture could not be opened. Use a PNG, JPEG or WebP picture.' }, { status: 422 })
  }
  if (meta.width * meta.height > PICTURE_MAX_PIXELS) return NextResponse.json({ error: 'That picture is too large. Use one under 40 megapixels.' }, { status: 413 })
  const format = formatOfPicture(meta.width, meta.height)
  if (!format) return NextResponse.json({ error: 'Use an upright picture: 4:5 for a video carousel page, 9:16 for a reel.' }, { status: 422 })
  // Only a picture that will be read counts against the hour's limit.
  const limit = checkRateLimit(`video-style-learn:${user.id}`, LEARN_PER_HOUR, 3_600_000)
  if (!limit.allowed) return NextResponse.json({ error: 'Too many styles learned this hour. Try again later.' }, { status: 429 })

  const [analysis, ground] = await Promise.all([
    analyseReferenceSlide({
      buffer, position: 1, canvas: VIDEO_CANVAS[format], visionTimeoutMs: 60_000, visionMaxRetries: 1,
      // ENG-1281 — recorded in the cost ledger, never charged (learning a style is free).
      onCompletion: async (completion) => { await recordOpenRouterCost(actor.client, { workspaceId, actorUserId: user.id, operation: VIDEO_STYLE_LEARN_OPERATION, completion }).catch(() => undefined) },
    }).catch(() => null),
    groundColourOf(buffer).catch(() => null),
  ])
  if (!ground) return NextResponse.json({ error: 'That picture could not be opened.' }, { status: 422 })
  // The model could not be reached (not a bad picture): say to try again.
  if (!analysis || analysis.warnings.some((w) => /^vision_(unavailable|failed)/.test(w))) {
    return NextResponse.json({ error: 'The picture could not be read just now. Try again in a minute.' }, { status: 503 })
  }
  const learned = kitFromPicture(analysis, format, ground)
  if (!learned.ok) return NextResponse.json({ error: learned.reason }, { status: 422 })

  const name = String(form?.get('name') ?? '').trim() || (format === 'reel' ? 'Reel from your picture' : 'Carousel from your picture')
  const saved = await saveLearnedVideoKit(actor.client, workspaceId, { name, kit: learned.kit, origin: 'template_image', description: learned.notes.join(' ') })
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: saved.status })
  // The card reads it back with its picture (video-styles GET), drawn in the brand.
  return NextResponse.json({ styleId: saved.styleId, format, name, notes: learned.notes }, { status: 201 })
}
