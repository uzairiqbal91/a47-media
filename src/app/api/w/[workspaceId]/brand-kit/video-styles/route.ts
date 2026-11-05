import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { loadReelBranding } from '@/lib/clip-reel/reel-brand'
import { videoKitSchema, type VideoFormat } from '@/lib/clip-reel/video-kit'
import { reelHasNoPhotoLook, renderVideoKitPreview } from '@/lib/clip-reel/video-kit-preview'
import { DEFAULT_VIDEO_PRESET, VIDEO_PRESET_IDS, VIDEO_PRESET_NAMES, presetRef, videoPreset } from '@/lib/clip-reel/video-kit-presets'
import {
  clearVideoKitDefault,
  confirmVideoKit,
  deleteVideoKit,
  listVideoKits,
  renameVideoKit,
  setVideoKitDefault,
  setVideoKitSubtitles,
} from '@/lib/clip-reel/video-kit-store'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

/**
 * ENG-1273 (V9) — a brand's video styles for style-matched videos (ENG-1264), on Brand setup's Look.
 *
 *   GET   the ready-made looks and the brand's saved styles, each drawn in this brand's colours, logo
 *         and font, and which one new carousels and new reels use
 *   POST  { action: 'use_preset', presetId }          a ready-made look becomes the default for its format
 *         { action: 'make_default', styleId }         a saved style becomes the default for its format
 *         { action: 'clear_default', format }         back to the house default for that format
 *         { action: 'rename', styleId, name }
 *         { action: 'subtitles', styleId | presetId, show }   that look's videos with or without subtitles
 *         { action: 'delete', styleId }
 *         { action: 'confirm', styleId }              a learned style a person checked can be used (ENG-1274)
 *
 * The workspace's owner or staff; an external reviewer may look, never change. The morning reel
 * styles (reel-styles) are separate and unchanged.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

async function authorize(workspaceId: string, mutating: boolean) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { response: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { response: workspaceActorErrorResponse(actor) }
  if (mutating) {
    const denial = await forbidIfExternal(actor.client, user.id)
    if (denial) return { response: denial }
  }
  return { actor, userId: user.id }
}

/**
 * Previews drawn in this instance, by kit and branding: a page load or a click does not redraw
 * every card (each draw holds the one satori lock that video pages also need).
 */
const PREVIEW_CACHE = new Map<string, string | null>()
const PREVIEW_CACHE_MAX = 200

function cacheKey(...parts: unknown[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

export async function GET(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  // After a change the card list is read again without pictures (the client keeps the ones it has).
  const withPreviews = req.nextUrl.searchParams.get('previews') !== '0'
  const auth = await authorize(workspaceId, false)
  if ('response' in auth) return auth.response
  const client = auth.actor.client
  const [rows, branding, workspace] = await Promise.all([
    listVideoKits(client, workspaceId),
    loadReelBranding(client, workspaceId),
    client.from('client_workspaces').select('name').eq('id', workspaceId).maybeSingle(),
  ])
  const brandName = (workspace.data as { name?: string } | null)?.name ?? ''
  const brandLook = { colors: branding.colors, font: branding.fontFamily, logo: branding.logo ? createHash('sha256').update(branding.logo.png).digest('hex') : null, brandName }
  const preview = async (kit: Parameters<typeof renderVideoKitPreview>[0], role?: Parameters<typeof renderVideoKitPreview>[3]): Promise<string | null> => {
    if (!withPreviews) return null
    const key = cacheKey(kit, brandLook, role ?? 'inside')
    if (PREVIEW_CACHE.has(key)) return PREVIEW_CACHE.get(key) ?? null
    const drawn = await renderVideoKitPreview(kit, branding, brandName, role).catch(() => null)
    if (PREVIEW_CACHE.size >= PREVIEW_CACHE_MAX) PREVIEW_CACHE.delete(PREVIEW_CACHE.keys().next().value as string)
    PREVIEW_CACHE.set(key, drawn)
    return drawn
  }

  // ENG-1274 — learned styles still learning, waiting for a person's check, or failed are listed too.
  // One that has been learning for 6 minutes died with its function: it is failed, never left spinning.
  const staleBefore = Date.now() - 6 * 60_000
  for (const r of rows) {
    if (r.status === 'learning' && Date.parse(r.updated_at ?? r.created_at) < staleBefore) {
      await client.from('brand_reel_styles').update({ status: 'failed', error: 'Learning took too long. Try again with fewer examples.' }).eq('id', r.id).eq('status', 'learning')
      r.status = 'failed'
      r.error = 'Learning took too long. Try again with fewer examples.'
    }
  }
  const saved = rows.filter((r) => r.status === 'confirmed' || (r.origin !== 'preset' && ['ready', 'learning', 'failed'].includes(r.status)))
  const savedOut = await Promise.all(saved.map(async (row) => {
    const kit = videoKitSchema.safeParse(row.kit)
    const drawable = kit.success && row.origin !== 'preset' && row.status !== 'learning' && row.status !== 'failed'
    // ENG-1906 — how a reel with no story photo (a morning clip reel) draws this style, drawn beside it.
    const [main, noPhoto] = drawable
      ? await Promise.all([preview(kit.data), reelHasNoPhotoLook(kit.data) ? preview(kit.data, 'reel_no_photo') : Promise.resolve(null)])
      : [null, null]
    return {
      id: row.id,
      name: row.name,
      format: row.format,
      origin: row.origin,
      // A ready-made look the brand picked is listed with the looks, not as its own style.
      presetRef: row.origin === 'preset' ? row.description : null,
      isDefault: row.is_kit_default,
      waiting: row.status === 'ready',
      learning: row.status === 'learning',
      failed: row.status === 'failed' ? [row.error, ...(row.examples ?? []).filter((e) => e.error).map((e) => `${e.url}: ${e.error}`)].filter(Boolean).join(' ') : null,
      note: row.status === 'ready' ? row.description : null,
      // Examples it could not read, named even when the others were enough to learn from.
      skipped: row.status === 'ready' ? (row.examples ?? []).filter((e) => e.error).map((e) => `${e.url}: ${e.error}`).join(' ') || null : null,
      subtitles: kit.success ? kit.data.subtitles.show : true,
      preview: main,
      noPhotoPreview: noPhoto,
    }
  }))
  const presets = await Promise.all(VIDEO_PRESET_IDS.map(async (id) => {
    const kit = videoPreset(id)
    const row = savedOut.find((s) => s.presetRef === presetRef(id))
    return { id, name: VIDEO_PRESET_NAMES[id], format: kit.format, styleId: row?.id ?? null, isDefault: row?.isDefault ?? false, subtitles: row?.subtitles ?? kit.subtitles.show, ...await Promise.all([preview(kit), reelHasNoPhotoLook(kit) ? preview(kit, 'reel_no_photo') : Promise.resolve(null)]).then(([main, noPhoto]) => ({ preview: main, noPhotoPreview: noPhoto })) }
  }))
  const defaultFor = (format: VideoFormat) => {
    const row = savedOut.find((s) => s.format === format && s.isDefault)
    return row ? { name: row.name, styleId: row.id, house: false } : { name: VIDEO_PRESET_NAMES[DEFAULT_VIDEO_PRESET[format]], styleId: null, house: true }
  }
  return NextResponse.json({
    presets,
    saved: savedOut.filter((s) => !s.presetRef),
    defaults: { carousel: defaultFor('carousel'), reel: defaultFor('reel') },
  })
}

const styleId = z.string().uuid()
const bodySchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('use_preset'), presetId: z.enum(VIDEO_PRESET_IDS) }),
  z.object({ action: z.literal('make_default'), styleId }),
  z.object({ action: z.literal('clear_default'), format: z.enum(['reel', 'carousel']) }),
  z.object({ action: z.literal('rename'), styleId, name: z.string().max(200) }),
  z.object({ action: z.literal('subtitles'), styleId: styleId.optional(), presetId: z.enum(VIDEO_PRESET_IDS).optional(), show: z.boolean() }),
  z.object({ action: z.literal('delete'), styleId }),
  z.object({ action: z.literal('confirm'), styleId }),
])

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const body = bodySchema.safeParse(await req.json().catch(() => null))
  if (!body.success) return NextResponse.json({ error: 'That change could not be read.' }, { status: 400 })
  const auth = await authorize(workspaceId, true)
  if ('response' in auth) return auth.response
  const client = auth.actor.client
  const b = body.data
  const done = b.action === 'use_preset'
    ? await setVideoKitDefault(client, workspaceId, { presetId: b.presetId })
    : b.action === 'make_default'
      ? await setVideoKitDefault(client, workspaceId, { styleId: b.styleId })
      : b.action === 'clear_default'
        ? await clearVideoKitDefault(client, workspaceId, b.format)
        : b.action === 'rename'
          ? await renameVideoKit(client, workspaceId, b.styleId, b.name)
          : b.action === 'subtitles'
            ? (b.styleId ? await setVideoKitSubtitles(client, workspaceId, { styleId: b.styleId }, b.show)
              : b.presetId ? await setVideoKitSubtitles(client, workspaceId, { presetId: b.presetId }, b.show)
                : { ok: false as const, status: 400, error: 'Say which style.' })
            : b.action === 'confirm'
              ? await confirmVideoKit(client, workspaceId, b.styleId)
              : await deleteVideoKit(client, workspaceId, b.styleId)
  if (!done.ok) return NextResponse.json({ error: done.error }, { status: done.status })
  return NextResponse.json({ ok: true, ...(done.styleId ? { styleId: done.styleId } : {}) })
}
