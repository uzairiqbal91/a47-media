import { NextRequest, NextResponse } from 'next/server'
import sharp from 'sharp'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { PICTURE_MAX_PIXELS, formatOfPicture, groundColourOf, kitFromPicture } from '@/lib/clip-reel/video-kit-learn'
import { VIDEO_CANVAS } from '@/lib/clip-reel/video-kit'
import { saveLearnedVideoKit } from '@/lib/clip-reel/video-kit-store'
import { analyseReferenceSlide } from '@/lib/content/eval/carousel-reference-analysis'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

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

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const denial = await forbidIfExternal(actor.client, user.id)
  if (denial) return denial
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
    analyseReferenceSlide({ buffer, position: 1, canvas: VIDEO_CANVAS[format], visionTimeoutMs: 60_000, visionMaxRetries: 1 }).catch(() => null),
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
