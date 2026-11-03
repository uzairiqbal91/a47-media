/**
 * ENG-1183 (B2) — a ROUNDUP reel from chat: several stories back to back ("if it's a bunch of news,
 * compile them together", Andre 9 Oct). An opening card ("Today: 3 stories"), then each story's clip
 * with its OWN headline card in the brand's reel style, at most 60 s (so at most 4 stories). Each clip
 * was found, brand-fit checked and clutter-planned in the find step (B1); every creator is credited.
 * One piece, charged once (when the operator asked), refunded if it is not made.
 */
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'

import { claimChatReelForMake, refundChatReel, settleChatReelCharge, tellChatVideoFailed } from './chat-reel-store'
import { extractClipFrame, ffmpegBinaryPath, probeMedia } from './compose-seventy-thirty'
import { createClipReelContentOutput } from './create-reel-output'
import { blurGroundSteps } from './blur-ground'
import { patchSteps, type ClutterPatch } from './clean-copy'
import { MONTAGE_MAX_SECONDS, montageKeepClear, placeOnCanvas, planMontageCuts, type MontageCanvas } from './montage'
import type { KeepClearBand } from './brand-reel-layout'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { fetchKeptSource, recordComposeCost } from './prepare-reel'
import { loadReelBranding } from './reel-brand'
import { reelCaption, type ReelPlatform } from './reel-copy'
import { pickCoverFrame } from './reel-cover'
import { buildSubtitleTrack, ownSubtitleSpans, transcribeReelWindow, wordsOutside } from './reel-subtitles'
import type { ReelCostRef } from './reel-watch'
import { opaqueBounds, type ReelBrandColors } from './render-brand-reel-overlay'
import { costRefRows, updateReel, type ReelCreditPlatform } from './reel-store'
import { plannerTemplateFor, type ReelStyleRecipe } from './reel-style-recipe'
import { resolveReelStyle } from './reel-style-store'
import { withRenderSlot } from './render-gate'
import { captionLayer } from './slideshow'
import { deleteStoredReel, storeClipReel } from './store-reel'

const execFileAsync = promisify(execFile)

export const ROUNDUP_MAX_STORIES = 4
export const OPENING_SECONDS = 2
const HEADLINE_MAX = 90
const CANVAS: MontageCanvas = { width: 1080, height: 1920 }
/** The render starts only with this much left (render + store + record); the store keeps this after it. */
const RENDER_NEEDS_MS = 90_000
/** ENG-1200 — the cover: the opening card, once its words are on screen. */
const COVER_TITLE_SECONDS = 1
/** ENG-1199 — transcribe the finished roundup, draw the cues, and the overlay pass. */
const SUBTITLE_PASS_NEEDS_MS = 75_000
/** The overlay pass's least time (a 60 s roundup re-encodes in well under this). */
const OVERLAY_PASS_MIN_MS = 20_000
const AFTER_RENDER_MS = 40_000

/** One story's clip, as the find step kept it. */
export interface RoundupClip {
  story: string
  postUrl: string
  account: string
  /** ENG-1617 — whom it credits: a clean copy's original creator may be on YouTube. */
  platform: ReelCreditPlatform
  source_storage_path: string
  source_storage_provider: string
  source_video_url: string
  width: number
  height: number
  window: { startSeconds: number; endSeconds: number }
  sentenceEnds: number[]
  crop: { top: number; bottom: number } | null
  /** ENG-1322 — clutter blurred where it sits (fractions of the frame, seconds of the source). */
  patches?: ClutterPatch[]
  /** Faces and burned-in text in the clip (its own frame), kept clear by its headline card. */
  keepClear?: KeepClearBand[]
  /** ENG-1294 — the clip shows its own subtitles: ours are left off over it. */
  ownSubtitles?: boolean
}

/** Every story clip's kept file, freed (the roundup has no edit that needs them). Best effort. */
export async function freeRoundupClips(service: SupabaseClient, clips: readonly Pick<RoundupClip, 'source_storage_path' | 'source_storage_provider'>[]): Promise<void> {
  const { deleteVideoFromStorage } = await import('@/lib/storage/upload-video')
  for (const clip of clips) {
    if (clip.source_storage_path && clip.source_storage_provider) {
      await deleteVideoFromStorage(clip.source_storage_path, clip.source_storage_provider as never, service).catch(() => undefined)
    }
  }
}

/** A story's headline card text: its first sentence, short enough for the card. PURE. */
export function storyHeadline(story: string): string {
  const first = story.trim().split(/(?<=[.!?])\s+/)[0] ?? story
  return first.length <= HEADLINE_MAX ? first.replace(/[.]$/, '') : `${first.slice(0, HEADLINE_MAX - 1).trimEnd()}…`
}

/** The opening card's words. PURE. */
export function openingTitle(count: number): string {
  return `Today: ${count} stories`
}

/** The ffmpeg graph: the opening card, then each clip with its own headline card, joined with sound. PURE. */
export function roundupFilter(clips: ReadonlyArray<Pick<RoundupClip, 'width' | 'height' | 'crop' | 'patches'>>, groundHex: string, cutStarts: readonly number[] = []): string {
  const { width: W, height: H } = CANVAS
  // Inputs: 0 = ground colour, 1 = opening title, 2 = silence; then per clip: video, its headline layer.
  const parts = [
    `[0:v][1:v]overlay=0:0:shortest=1,setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS[v0]`,
    `[2:a]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS[a0]`,
  ]
  clips.forEach((clip, k) => {
    const video = 3 + k * 2
    const layer = video + 1
    const crop = clip.crop ? `crop=iw:trunc(ih*${(1 - clip.crop.top - clip.crop.bottom).toFixed(4)}/2)*2:0:trunc(ih*${clip.crop.top.toFixed(4)}/2)*2,` : ''
    // ENG-1322 — blurred pieces first, on the cut's own clock (each input starts at its cut).
    const blurred = patchSteps(`[${video}:v]`, clip.patches ?? [], cutStarts[k] ?? 0, `r${k}p`)
    parts.push(...blurred.steps)
    if (placeOnCanvas(clip, CANVAS).fill) {
      parts.push(`${blurred.out}${crop}scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS[c${k + 1}]`)
    } else {
      // ENG-1322 — a clip that would not fill the frame sits whole on a blurred copy of itself (was the brand's ground).
      parts.push(`${blurred.out}${crop}null[rc${k}]`, ...blurGroundSteps(`[rc${k}]`, W, H, `rg${k}`, `[ro${k}]`), `[ro${k}]setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS[c${k + 1}]`)
    }
    parts.push(`[c${k + 1}][${layer}:v]overlay=0:0:shortest=1,format=yuv420p[v${k + 1}]`)
    parts.push(`[${video}:a]aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS[a${k + 1}]`)
  })
  const n = clips.length + 1
  const pairs = Array.from({ length: n }, (_, i) => `[v${i}][a${i}]`).join('')
  parts.push(`${pairs}concat=n=${n}:v=1:a=1[v][a]`)
  return parts.join(';')
}

function binaryAvailable(): boolean {
  return Boolean(ffmpegBinaryPath())
}

export type RoundupOutcome = { status: 'ready'; contentOutputId: string } | { status: 'failed'; reason: string } | { status: 'not_claimed' }

/**
 * The roundup's make step (its own server slot). Claims the chat reel, joins its stories, stores the
 * piece in the conversation and settles the charge — or fails with the reason and refunds it.
 */
export async function makeChatRoundup(
  service: SupabaseClient,
  reelId: string,
  now = new Date(),
  deps: { run?: (args: string[], timeoutMs: number) => Promise<unknown>; deadlineMs?: number } = {},
): Promise<RoundupOutcome> {
  const deadline = deps.deadlineMs ?? Date.now() + 280_000
  const timeLeft = () => deadline - Date.now()
  const reel = await claimChatReelForMake(service, reelId, now)
  if (!reel) return { status: 'not_claimed' }
  const clips = ((reel.chat_request as { roundup_clips?: unknown } | null)?.roundup_clips ?? []) as RoundupClip[]
  /** The piece exists (the chat offers it): from here nothing refunds, and a failure is escalated. */
  let pieceId: string | null = null
  let stored: Awaited<ReturnType<typeof storeClipReel>> | null = null
  const fail = async (reason: string): Promise<RoundupOutcome> => {
    if (pieceId) {
      console.error('[roundup] a step after the piece was made failed; the piece stands', { reelId, reason })
      // One more try at the record: a row left 'making' with no piece is what the stale sweep refunds.
      await settleChatReelCharge(service, reel.id, pieceId).catch(() => undefined)
      await updateReel(service, reel.id, { status: 'ready', error: null }).catch(() => undefined)
      await reportOpsAlert(service, { kind: 'chat_reel_after_piece', dedupeKey: `roundup:${reelId}`, message: 'A roundup reel was made but its record could not be finished. Check the reel row.', context: { reelId, pieceId, reason } }).catch(() => undefined)
      return { status: 'ready', contentOutputId: pieceId }
    }
    if (stored) await deleteStoredReel(service, stored).catch(() => undefined)
    await updateReel(service, reel.id, { status: 'failed', error: reason }).catch(() => undefined)
    await refundChatReel(service, reel as never, reason)
    await tellChatVideoFailed(service, reel as never, reason)
    await freeRoundupClips(service, clips)
    return { status: 'failed', reason }
  }
  if (clips.length < 2 || !reel.requested_by) return fail('A roundup needs at least two stories with a usable video.')
  if (!binaryAvailable()) return fail('The video tools are not available.')
  const workDir = await mkdtemp(join(tmpdir(), `roundup-${reel.id.slice(0, 8)}-`))
  const startedAt = Date.now()
  try {
    // ── The clips, kept by the find step ──
    // All at once (a slow read never eats the slot); a clip that cannot be read is left out.
    const read = await Promise.all(clips.map((clip, i) => fetchKeptSource(service, clip as never, join(workDir, `clip-${i}.mp4`)).catch(() => null)))
    const local: Array<RoundupClip & { path: string }> = []
    read.forEach((file, i) => { if (file) local.push({ ...clips[i], path: file.path }) })
    if (local.length < 2) return fail('The stories\' clips could not be read back.')

    // ── The brand: its default reel style, its colours ──
    const [branding, { data: ws }] = await Promise.all([
      loadReelBranding(service, reel.client_workspace_id),
      service.from('client_workspaces').select('brand_kit_id').eq('id', reel.client_workspace_id).maybeSingle(),
    ])
    const style = await resolveReelStyle(service, reel.client_workspace_id, (ws as { brand_kit_id?: string | null } | null)?.brand_kit_id ?? null, null)
    const template = style.recipe ? plannerTemplateFor(style.recipe) : style.template
    const cuts = planMontageCuts(local.map((c) => ({ window: c.window, sentenceEnds: c.sentenceEnds })), MONTAGE_MAX_SECONDS - OPENING_SECONDS)

    const layers: string[] = []
    const opening = await captionLayer(openingTitle(local.length), branding, style.recipe, template)
    if (!opening) return fail('The opening card could not be drawn.')
    await writeFile(join(workDir, 'opening.png'), opening)
    for (const [i, clip] of local.entries()) {
      const png = await captionLayer(storyHeadline(clip.story), branding, style.recipe, template, montageKeepClear([{ width: clip.width, height: clip.height, crop: clip.crop, keepClear: clip.keepClear ?? [] }], CANVAS))
      if (!png) return fail(`The headline for "${storyHeadline(clip.story)}" could not be drawn.`)
      const path = join(workDir, `headline-${i}.png`)
      await writeFile(path, png)
      layers.push(path)
    }

    // ── One ffmpeg pass ──
    const binary = ffmpegBinaryPath() as string
    const out = join(workDir, 'roundup.mp4')
    const inputs = [
      '-f', 'lavfi', '-t', String(OPENING_SECONDS), '-i', `color=c=${branding.colors.groundHex.replace('#', '0x')}:s=${CANVAS.width}x${CANVAS.height}:r=30`,
      '-loop', '1', '-framerate', '30', '-t', String(OPENING_SECONDS), '-i', join(workDir, 'opening.png'),
      '-f', 'lavfi', '-t', String(OPENING_SECONDS), '-i', 'anullsrc=r=48000:cl=stereo',
    ]
    local.forEach((clip, i) => {
      const seconds = (cuts[i].end - cuts[i].start).toFixed(3)
      inputs.push('-ss', cuts[i].start.toFixed(3), '-t', seconds, '-i', clip.path)
      inputs.push('-loop', '1', '-framerate', '30', '-t', seconds, '-i', layers[i])
    })
    // Only with room to render AND store after it; the render's ceiling is what is left.
    if (timeLeft() < RENDER_NEEDS_MS) return fail('There was no time left to make the roundup.')
    const args = [
      '-hide_banner', '-nostdin', '-y', ...inputs,
      '-filter_complex', roundupFilter(local, branding.colors.groundHex, cuts.map((cut) => cut.start)),
      '-map', '[v]', '-map', '[a]',
      // Said out loud: the concat filter drops the frame rate on ffmpeg 7 (Linux ffmpeg-static, i.e. production), which then encodes at its 25 fps default (ENG-1861).
      '-r', '30',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', out,
    ]
    await withRenderSlot(Math.max(0, timeLeft() - RENDER_NEEDS_MS), () => {
      const ceiling = Math.max(10_000, Math.min(150_000, timeLeft() - AFTER_RENDER_MS))
      return deps.run ? deps.run(args, ceiling) : execFileAsync(binary, args, { timeout: ceiling, maxBuffer: 8 * 1024 * 1024 })
    })
    let probed = await probeMedia(out)

    // ── ENG-1199 — subtitles, when the brand's style shows them: the finished roundup transcribed in
    //    one call, then laid over in a second pass, clear of every story's headline and faces. They
    //    are an extra: anything failing here posts the roundup without them. ──
    let video = out
    let subtitleSpansOn: Array<{ from: number; to: number }> = []
    const subtitleCosts: ReelCostRef[] = []
    const subtitleStyle = style.recipe?.subtitles
    if (subtitleStyle?.show && probed.durationSeconds && timeLeft() > SUBTITLE_PASS_NEEDS_MS + AFTER_RENDER_MS) {
      const subtitled = await subtitleRoundup({
        service, reel: { id: reel.id, client_workspace_id: reel.client_workspace_id, requested_by: reel.requested_by as string }, video: out, seconds: probed.durationSeconds, workDir, recipe: subtitleStyle, colors: branding.colors,
        headlinePaths: layers, clips: local, timeLeft, costs: subtitleCosts, run: deps.run,
        ownSpans: ownSubtitleSpans(local.map((clip, i) => ({ seconds: cuts[i].end - cuts[i].start, ownSubtitles: Boolean(clip.ownSubtitles) })), OPENING_SECONDS),
      }).catch((error: unknown) => {
        console.warn('[roundup] subtitles left out', { reelId, error: (error as Error).message })
        return null
      })
      if (subtitled) {
        // A subtitled file that cannot be read back is not used: the plain roundup is.
        const reprobed = await probeMedia(subtitled.path).catch(() => null)
        if (reprobed?.durationSeconds) {
          video = subtitled.path
          subtitleSpansOn = subtitled.spans
          probed = reprobed
        }
      }
    }

    // ── Stored, captioned with every creator, offered in the conversation ──
    // ENG-1200 — the cover is the opening card ("Today: 3 stories" in the brand's style): the brand's
    // own picture, with no other outlet's text or logo to clean off. The best clip frame if it cannot be read.
    const titleCard = await extractClipFrame(video, join(workDir, 'cover-title.png'), COVER_TITLE_SECONDS).catch(() => null)
    const cover = titleCard
      ? { seconds: COVER_TITLE_SECONDS, png: titleCard, sharpness: 0 }
      : await pickCoverFrame(video, Math.min(probed.durationSeconds ?? 8, OPENING_SECONDS + 4), workDir, null, subtitleSpansOn)
    stored = await storeClipReel({ serviceClient: service, ownerUserId: reel.requested_by, reelId: randomUUID(), videoPath: video, stillBytes: cover?.png ?? null })
    const [lead, ...others] = local
    const summary = `${openingTitle(local.length)}\n\n${local.map((c) => `• ${storyHeadline(c.story)}`).join('\n')}`
    const caption = reelCaption(summary, lead.account, lead.platform as ReelPlatform, others.map((c) => ({ account: c.account, platform: c.platform as ReelPlatform })))
    const created = await createClipReelContentOutput(service, {
      workspaceId: reel.client_workspace_id,
      ownerUserId: reel.requested_by,
      headline: openingTitle(local.length),
      caption,
      sources: [],
      videoUrl: stored.videoUrl,
      thumbnailUrl: stored.thumbnailUrl,
      durationSeconds: probed.durationSeconds ?? 0,
      credit: '',
      footage: { source_post_url: lead.postUrl, owner_handle: lead.account, licence_note: null },
      ...(cover ? { coverSeconds: cover.seconds } : {}),
      // The title card is sent to Instagram as the cover image itself (the flag the publisher reads).
      ...(titleCard ? { coverCleaned: true } : {}),
      conversationId: reel.conversation_id,
      platform: lead.platform,
      language: 'en',
    })
    if (!created.ok) return fail('The roundup could not be saved.')
    pieceId = created.contentOutputId
    await settleChatReelCharge(service, reel.id, created.contentOutputId)
    // The stories' clips live on only in the roundup.
    await freeRoundupClips(service, clips)
    const compute = await recordComposeCost(service, {
      workspaceId: reel.client_workspace_id,
      ownerUserId: reel.requested_by,
      externalId: `${reel.id}:roundup-compose`,
      seconds: (Date.now() - startedAt) / 1000,
      planItemId: null,
      runId: created.runId,
      operation: 'roundup_compose',
    })
    await updateReel(service, reel.id, {
      status: 'ready',
      error: null,
      video_url: stored.videoUrl,
      cover_url: stored.thumbnailUrl,
      montage_clips: local.map((c, i) => ({ account: c.account, platform: c.platform, post_url: c.postUrl, start: cuts[i].start, end: cuts[i].end })),
      cost_refs: costRefRows([...((reel.cost_refs ?? []).map((r) => ({ provider: r.provider as never, externalId: r.external_id, costUsd: r.cost_usd, recorded: r.recorded }))), compute, ...subtitleCosts]),
      made_at: new Date().toISOString(),
    })
    return { status: 'ready', contentOutputId: created.contentOutputId }
  } catch (error) {
    console.error('[roundup] failed', { reelId, error: (error as Error).message })
    return fail('The roundup could not be made.')
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * ENG-1199 — the finished roundup with subtitles laid over it, or null when there is nothing to say
 * or no clear band. Placed clear of every story's headline (drawn once each; their boxes read back
 * from the images) and of every clip's faces and text on the canvas.
 */
async function subtitleRoundup(params: {
  service: SupabaseClient
  reel: { id: string; client_workspace_id: string; requested_by: string }
  video: string
  seconds: number
  workDir: string
  recipe: ReelStyleRecipe['subtitles']
  colors: ReelBrandColors
  headlinePaths: readonly string[]
  clips: ReadonlyArray<Pick<RoundupClip, 'width' | 'height' | 'crop' | 'keepClear'>>
  /** ENG-1294 — where a story's clip shows its own subtitles, on the roundup's timeline. */
  ownSpans: ReadonlyArray<{ from: number; to: number }>
  timeLeft: () => number
  costs: ReelCostRef[]
  run?: (args: string[], timeoutMs: number) => Promise<unknown>
}): Promise<{ path: string; spans: Array<{ from: number; to: number }> } | null> {
  const heard = await transcribeReelWindow(params.service, {
    clipPath: params.video,
    startSeconds: 0,
    durationSeconds: params.seconds,
    workDir: params.workDir,
    workspaceId: params.reel.client_workspace_id,
    ownerUserId: params.reel.requested_by,
    planItemId: null,
    externalId: `${params.reel.id}:roundup-subtitles`,
    language: null,
    forSubtitles: true,
    budgetMs: Math.min(90_000, params.timeLeft() - SUBTITLE_PASS_NEEDS_MS / 2 - AFTER_RENDER_MS),
  })
  params.costs.push(...heard.costs)
  const words = heard.ok ? wordsOutside(heard.words, params.ownSpans) : []
  if (words.length === 0) return null
  const boxes = (await Promise.all(params.headlinePaths.map(async (path) => opaqueBounds(await readFile(path))))).filter((box): box is NonNullable<typeof box> => Boolean(box))
  const bands = montageKeepClear(params.clips.map((c) => ({ width: c.width, height: c.height, crop: c.crop, keepClear: c.keepClear ?? [] })), CANVAS)
    .map((band) => ({ top: band.top * CANVAS.height, bottom: band.bottom * CANVAS.height }))
  const track = await buildSubtitleTrack({ words, recipe: params.recipe, colors: params.colors, avoid: { boxes, bands }, durationSeconds: params.seconds, workDir: params.workDir })
  if (!('spans' in track)) return null
  // The overlay pass only with room for itself AND the store after it (review, 9 Oct).
  if (params.timeLeft() < AFTER_RENDER_MS + OVERLAY_PASS_MIN_MS) return null
  const out = join(params.workDir, 'roundup-subtitled.mp4')
  const args = [
    '-hide_banner', '-nostdin', '-y', '-i', params.video, '-f', 'concat', '-safe', '0', '-i', track.listPath,
    '-filter_complex', `[1:v]format=rgba,setpts=PTS-STARTPTS[subs];[0:v][subs]overlay=0:${Math.round(track.y)}:eof_action=pass:format=auto,format=yuv420p[v]`,
    '-map', '[v]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-c:a', 'copy', '-movflags', '+faststart', out,
  ]
  const binary = ffmpegBinaryPath() as string
  // The wait for the slot leaves the pass its minimum; inside, the limit is whatever is left before the store.
  const ran = await withRenderSlot(Math.max(0, params.timeLeft() - AFTER_RENDER_MS - OVERLAY_PASS_MIN_MS), async () => {
    const ceiling = Math.min(90_000, params.timeLeft() - AFTER_RENDER_MS)
    if (ceiling < OVERLAY_PASS_MIN_MS) return false
    await (params.run ? params.run(args, ceiling) : execFileAsync(binary, args, { timeout: ceiling, maxBuffer: 8 * 1024 * 1024 }))
    return true
  })
  return ran ? { path: out, spans: track.spans } : null
}
