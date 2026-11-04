/**
 * ENG-1854 — a template gallery card's moving preview: about six seconds of the template drawn in one
 * brand's colours, fonts and logo over a neutral stock clip (the title, the main page with sample
 * subtitles, the end card). Rendered on our own servers, once per template and look: the file is kept
 * in storage under a hash of both, so a page load never redraws a card.
 */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'

import { probeMedia } from './compose-seventy-thirty'
import { renderKitReelSequence } from './kit-reel-sequence'
import type { ReelBranding } from './reel-brand'
import type { VideoKit } from './video-kit'
import { ensureVideoKitFonts } from './video-kit-fonts'

/** The kept clips' private bucket, read through signed links. */
const PREVIEW_BUCKET = 'ai_videos'
const SIGNED_SECONDS = 60 * 60
/** The stock clip, served from the app's own public folder (an upright market scene, no words in it). */
export const PREVIEW_STOCK_CLIP_PATH = '/landing/spicesouk.mp4'
const PREVIEW_FOOTAGE_SECONDS = 4.5
/** Bumped when the preview's recipe changes, so old files are not reused. */
const PREVIEW_VERSION = 1

const SAMPLE_WORDS = 'This is how spoken words show up in this template'.split(' ')

/** The preview's version of the template: a short title, no name card, a short end card. PURE. */
export function previewKit(kit: VideoKit): VideoKit {
  if (!kit.sequence) return kit
  return {
    ...kit,
    sequence: { ...kit.sequence, titleSeconds: Math.min(kit.sequence.titleSeconds, 1.8), nameCardSeconds: 0, endCardSeconds: Math.min(kit.sequence.endCardSeconds, 1.5) },
  }
}

/** Where a preview of this template in this look is kept. PURE. */
export function previewPath(workspaceId: string, kit: VideoKit, look: { colors: ReelBranding['colors']; font?: string; logoHash: string | null; brandName: string }): string {
  const hash = createHash('sha256').update(JSON.stringify({ v: PREVIEW_VERSION, kit, look })).digest('hex').slice(0, 32)
  return `reel-template-previews/${workspaceId}/${hash}.mp4`
}

/** The app's own address (stg.a47media.com, a47media.com): the stock clip is fetched from it, never from the request's host. */
export function appSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'http://localhost:3000')).replace(/\/+$/, '')
}

/** How long one preview may take in all, inside the route's 60 s. */
const PREVIEW_BUDGET_MS = 45_000

/**
 * A signed link to the preview, rendering it first when it is not kept yet. `stockClipUrl` is the
 * app's own `/landing/spicesouk.mp4`. Throws when it cannot be made.
 */
export async function templatePreviewUrl(params: {
  service: SupabaseClient
  workspaceId: string
  kit: VideoKit
  branding: ReelBranding
  brandName: string
  handle: string | null
  stockClipUrl: string
}): Promise<string> {
  const logoHash = params.branding.logo ? createHash('sha256').update(params.branding.logo.png).digest('hex') : null
  const path = previewPath(params.workspaceId, params.kit, { colors: params.branding.colors, font: params.branding.fontFamily, logoHash, brandName: params.brandName })
  const bucket = params.service.storage.from(PREVIEW_BUCKET)
  const kept = await bucket.createSignedUrl(path, SIGNED_SECONDS)
  if (kept.data?.signedUrl) return kept.data.signedUrl

  const dir = await mkdtemp(join(tmpdir(), 'tpl-preview-'))
  try {
    const clipPath = join(dir, 'stock.mp4')
    const deadline = Date.now() + PREVIEW_BUDGET_MS
    const fetched = await fetch(params.stockClipUrl, { signal: AbortSignal.timeout(15_000) })
    if (!fetched.ok) throw new Error(`the stock clip could not be read (${fetched.status})`)
    await writeFile(clipPath, Buffer.from(await fetched.arrayBuffer()))
    const probe = await probeMedia(clipPath)
    const width = probe.width ?? 540
    const height = probe.height ?? 960
    const seconds = Math.min(PREVIEW_FOOTAGE_SECONDS, probe.durationSeconds ?? PREVIEW_FOOTAGE_SECONDS)
    ensureVideoKitFonts()
    const kit = previewKit(params.kit)
    const titleEnd = kit.sequence?.titleSeconds ?? 0
    const words = SAMPLE_WORDS.map((text, i) => ({ text, start: titleEnd + 0.15 + i * 0.28, end: titleEnd + 0.15 + i * 0.28 + 0.25 })).filter((w) => w.end < seconds)
    const colours = { accent: params.branding.colors.accentHex, ground: params.branding.colors.groundHex, ink: params.branding.colors.inkHex }
    const outPath = join(dir, 'preview.mp4')
    await renderKitReelSequence({
      kit, format: 'reel', colours,
      text: { headline: 'Your story\'s headline sits here', speakerName: 'Speaker Name', speakerRole: 'Their role', handle: params.handle ?? undefined, brandName: params.brandName, sourceCredit: 'Video: Source' },
      logo: params.branding.logo?.png ?? null,
      brandHeadingFont: params.branding.fontFamily ?? null,
      still: null,
      clips: [{ path: clipPath, startSeconds: 0, endSeconds: seconds, clean: { x: 0, y: 0, width, height }, focus: { x: width / 2, y: height * 0.4 }, hasAudio: false }],
      clipShape: { width, height },
      words,
      subtitleColours: params.branding.colors,
      // A preview never spends a subject look: the stock clip is upright.
      trackSubject: async () => null,
      // Time LEFT, not a constant (review): each pass is given what remains of the budget.
      outPath, workDir: join(dir, 'work'), timeoutMs: () => Math.max(5_000, deadline - Date.now()),
    })
    const upload = await bucket.upload(path, await readFile(outPath), { contentType: 'video/mp4', upsert: true })
    if (upload.error) throw new Error(`the preview could not be kept: ${upload.error.message}`)
    const signed = await bucket.createSignedUrl(path, SIGNED_SECONDS)
    if (!signed.data?.signedUrl) throw new Error('the preview could not be linked')
    return signed.data.signedUrl
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
