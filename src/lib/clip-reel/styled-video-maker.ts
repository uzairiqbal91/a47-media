/**
 * ENG-1270 (V6) — MAKE a style-matched video (ENG-1264) once a person approved its plan (V5).
 *
 *  approve / reject — a signed-in person only (the route checks them; the agent has no way here).
 *                     Approving hands the row to the make step; rejecting fails it and refunds the hold.
 *  make             — page by page, in the approved kit: the page is drawn (`renderKitPage`), a video
 *                     page's kept clip is cropped to its clean area and put in the box with subtitles
 *                     (`composeKitVideo`), a photo or text page becomes a JPEG (`composeKitStill`).
 *                     Each finished page is stored and recorded on the row, so a slot that runs out of
 *                     time hands the rest to the next slot.
 *  finish           — the draft piece becomes the video: its pages (or the reel's video), the caption
 *                     ("Sources: …", "Video: …"), the stories' own sources, back to pending review. The
 *                     charge is settled (the piece exists, so nothing refunds it from here), then the
 *                     hold comes down to the video pages made, once.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

import { loadApprovedEditorialGuideline, loadBrandIdentity } from '@/lib/brand/brand-identity'
import { GUIDELINE_SLOT_MAX_CHARS, clampToBoundary } from '@/lib/brand/brand-brief'
import { fitCaptionStory, writeCarouselCaption } from '@/lib/content/carousel-caption'
import { STYLED_VIDEO_KIND } from '@/lib/content/agent-media-kinds'
import { derivePipelineContentClass, hasNonSocialSource, type ContentClass } from '@/lib/content/content-class'
import { pastedVideoFlagLine, withPastedVideoFlag } from '@/lib/content/pasted-video-source'
import type { StyledVideoContent, StyledVideoCredit } from '@/lib/content/styled-video'
import { downloadImageAsBase64 } from '@/lib/net/safe-fetch'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { deleteVideoFromStorage, uploadVideoToStorage } from '@/lib/storage/upload-video'
import { STYLED_VIDEO_PAGE_CENTS } from '@/lib/usage/prices'

import { refundChatReel, settleChatReelCharge } from './chat-reel-store'
import { composeKitStill } from './compose-kit-page'
import { TRAILER, trailerCutsSeconds } from './highlight-reel'
import { trailerMusic, trailerMusicBrief } from './trailer-sound'
import { ffmpegBinaryPath } from './compose-seventy-thirty'
import { renderKitVideoPage, type KitVideoClip } from './kit-video-page'
import { reelContextLine } from './reel-limits'
import { fetchKeptSource } from './prepare-reel'
import { morningReelCarouselClass } from './morning-reel-carousel-class'
import { loadReelBranding } from './reel-brand'
import { costRefRows, reelLedgerLink } from './reel-store'
import { addCostAttribution, withCostAttribution } from '@/lib/ai/cost-attribution-context'
import { subtitleCues, subtitleSpans, transcribeReelWindow, type SpokenWord } from './reel-subtitles'
import type { ReelCostRef } from './reel-watch'
import { pickCoverFrame, type ChooseActionFrame } from './reel-cover'
import { pickActionFrame } from './cover-look'
import { COVER_CLEAN_LEDGER_OPERATION } from './reel-cover-clean'
import { recordOpenRouterCost } from '@/lib/ai/openrouter-cost-ledger'
import { fitPageWords } from './kit-text-fit'
import { renderKitPage, type KitPageText } from './render-kit-page'
import { pageReviewNotes, splitEvidenceHedges } from './reel-review-notes'
import { readStyledRequest, videoPagesOf, type StyledClip, type StyledMadePage, type StyledPage, type StyledRequest } from './styled-request'
import { closeDraftPiece, freePlanClips, pastedVideoIsTheSource, setDraftContent } from './styled-video-planner'
import { renderKitReelSequence } from './kit-reel-sequence'
import { VIDEO_CANVAS, isTemplateKit, kitPageFor, reelPageForClip, type KitPage, type VideoKit } from './video-kit'
import { ensureVideoKitFonts } from './video-kit-fonts'
import { resolveVideoKit } from './video-kit-store'

const execFileAsync = promisify(execFile)
/**
 * ENG-1344 — the make step runs right after its own dispatch, in a function allowed 450 s: it keeps
 * 75 s back for the request before the claim, the hand-on and the row writes. A 40 s page cut at
 * production's ~0.3× speed needs ~130 s of ffmpeg alone; 270 s with a 120 s cap could not make one.
 */
const STEP_BUDGET_MS = 375_000
/** What a page still does after its cut (upload, poster, saving the row) inside the slot. */
const AFTER_CUT_MS = 45_000
/**
 * What a video page needs, all in (download, subtitles, ffmpeg, poster, upload); an image page far
 * less. Inside a page each step is held to what is left, so a page started with this much never runs
 * past the slot.
 */
const VIDEO_PAGE_NEEDS_MS = 150_000
/** A long page needs room for its cut too: ~4 s of slot per second of video on top of the fetches. */
const VIDEO_PAGE_MS_PER_SECOND = 4_000
const VIDEO_PAGE_FIXED_MS = 60_000
export function videoPageNeedsMs(pageSeconds: number): number {
  return Math.max(VIDEO_PAGE_NEEDS_MS, VIDEO_PAGE_FIXED_MS + Math.ceil(pageSeconds * VIDEO_PAGE_MS_PER_SECOND))
}
const IMAGE_PAGE_NEEDS_MS = 20_000
/**
 * The cover shows a story page's clip: a few seconds of it, not the whole clip again, ending on a
 * clean break when one is within reach (ENG-1317).
 */
const BORROWED_COVER_SECONDS = { aim: 6, most: 10 } as const
/** Instagram plays at most this much of a carousel video (STYLED_CAROUSEL_VIDEO_MAX_SECONDS). */
const CAROUSEL_PAGE_MAX_SECONDS = 60
/** A reel's longest (the watch's 15–60 s): the story sets its length, never the style (ENG-1317). */
const REEL_MAX_SECONDS = 60
const STILL_BUCKET = 'ai_videos'

const ROW_COLUMNS = 'id, client_workspace_id, requested_by, conversation_id, status, chat_stage, chat_charge, cost_refs, styled, content_output_id, updated_at, chat_request'

interface MakeRow {
  id: string
  client_workspace_id: string
  requested_by: string
  conversation_id: string | null
  chat_request: object | null
  status: string
  chat_stage: string | null
  chat_charge: unknown
  cost_refs: Array<{ provider: string; external_id: string | null; cost_usd: number | null; recorded: boolean }> | null
  styled: unknown
  content_output_id: string | null
  /** The plan's version: a decision or an edit writes only over the plan it read. */
  updated_at?: string
}

type Deps = {
  dispatchMake?: (reelId: string) => Promise<unknown>
  /** Tests inject these. */
  makePage?: typeof makePage
  now?: Date
}

/** A rectangle given as fractions of the frame, in its pixels. PURE. */
const pixels = (r: { x: number; y: number; width: number; height: number }, width: number, height: number) => ({ x: r.x * width, y: r.y * height, width: r.width * width, height: r.height * height })

export type PlanDecision = { ok: true; message: string } | { ok: false; status: number; error: string }

// ── Approve / reject (a person) ────────────────────────────────────────────────────────────────

/** The plan behind a draft piece, while it waits for a person, in this workspace. */
export async function waitingPlan(service: SupabaseClient, pieceId: string, workspaceId: string): Promise<{ row: MakeRow; request: StyledRequest } | PlanDecision> {
  const { data: piece } = await service.from('content_outputs').select('id, client_workspace_id, content').eq('id', pieceId).maybeSingle()
  const content = (piece as { client_workspace_id?: string | null; content?: { kind?: unknown; styled_reel_id?: unknown } } | null)
  if (!content || content.client_workspace_id !== workspaceId || content.content?.kind !== STYLED_VIDEO_KIND || typeof content.content.styled_reel_id !== 'string') {
    return { ok: false, status: 404, error: 'This is not a video plan.' }
  }
  const { data } = await service.from('editorial_reels').select(ROW_COLUMNS).eq('id', content.content.styled_reel_id).maybeSingle()
  const row = data as MakeRow | null
  const request = row ? readStyledRequest(row.styled) : null
  // The row is found through the piece, and must agree with it: same workspace, this piece its draft.
  if (!row || !request || row.client_workspace_id !== workspaceId || request.draftPieceId !== pieceId) {
    return { ok: false, status: 404, error: 'This is not a video plan.' }
  }
  if (row.status !== 'queued' || row.chat_stage !== 'plan_ready') {
    return { ok: false, status: 409, error: request.plan.status === 'expired' ? 'This plan expired. Ask for the video again.' : 'This plan has already been decided.' }
  }
  return { row, request }
}

async function setPieceContent(service: SupabaseClient, pieceId: string, patch: Record<string, unknown>): Promise<void> {
  return setDraftContent(service, pieceId, patch)
}

/** A person approves the plan: the row goes to the make step. The caller has checked the person. */
export async function approveStyledPlan(
  service: SupabaseClient,
  input: { pieceId: string; workspaceId: string; actorUserId: string; dispatchMake: (reelId: string) => Promise<{ started: string[] }> },
): Promise<PlanDecision> {
  const found = await waitingPlan(service, input.pieceId, input.workspaceId)
  if ('ok' in found) return found
  const { row, request } = found
  const approved: StyledRequest = { ...request, plan: { ...request.plan, status: 'approved' }, approvedBy: input.actorUserId, approvedAt: new Date().toISOString() }
  const { data: moved } = await service.from('editorial_reels')
    .update({ chat_stage: 'making', styled: approved, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('status', 'queued').eq('chat_stage', 'plan_ready').eq('updated_at', row.updated_at ?? '')
    .select('id').maybeSingle()
  if (!moved) return { ok: false, status: 409, error: 'The plan changed or was decided meanwhile. Look again, then decide.' }
  await setPieceContent(service, input.pieceId, { plan_status: 'approved' })
  // A lost hand-off is the minute sweep's: the row is queued at the making stage.
  await input.dispatchMake(row.id).catch(() => undefined)
  return { ok: true, message: 'Approved. The video is being made; it appears here in a few minutes for a last look before it can post.' }
}

/** A person turns the plan down: nothing is made, the kept clips go and the hold is refunded once. */
export async function rejectStyledPlan(service: SupabaseClient, input: { pieceId: string; workspaceId: string }): Promise<PlanDecision> {
  const found = await waitingPlan(service, input.pieceId, input.workspaceId)
  if ('ok' in found) return found
  const { row, request } = found
  const { data: moved } = await service.from('editorial_reels')
    .update({ status: 'failed', error: 'The plan was turned down. Nothing was made; the charge was given back.', styled: { ...request, plan: { ...request.plan, status: 'rejected' } }, updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('status', 'queued').eq('chat_stage', 'plan_ready').eq('updated_at', row.updated_at ?? '')
    .select('id').maybeSingle()
  if (!moved) return { ok: false, status: 409, error: 'The plan changed or was decided meanwhile. Look again, then decide.' }
  await freePlanClips(service, request)
  await closeDraftPiece(service, input.pieceId, 'rejected', 'The plan was turned down.')
  await refundChatReel(service, row, 'plan turned down')
  return { ok: true, message: 'Turned down. Nothing was made and the charge was given back.' }
}

// ── Pure pieces ─────────────────────────────────────────────────────────────────────────────────

const PLATFORM_NAMES: Record<string, string> = { instagram: 'Instagram', tiktok: 'TikTok', x: 'X', youtube: 'YouTube', facebook: 'Facebook' }

/** The clips a page shows, in order: its own (and a reel's joined ones), or the page it borrows from. PURE. */
export function clipsOfPage(pages: readonly StyledPage[], index: number): StyledClip[] {
  const page = pages[index]
  if (!page || page.kind !== 'video') return []
  const owner = page.useClipOfPage ? pages[page.useClipOfPage - 1] : page
  if (!owner?.clip) return []
  return page.role === 'reel' ? [owner.clip, ...owner.moreClips] : [owner.clip]
}

/** A video page's length: what its clip windows add up to. */
function videoPageSeconds(ctx: MakeContext, index: number): number {
  const pages = ctx.request.plan.pages
  const page = pages[index]
  return clipWindows(clipsOfPage(pages, index), page.role, ctx.kit, Boolean(page.useClipOfPage), cutsSecondsOf(ctx.request))
    .reduce((sum, w) => sum + Math.max(0, w.endSeconds - w.startSeconds), 0)
}

/**
 * The part of each clip used, with its clip. ENG-1317 (Andre, 14 Oct): a carousel page (the cover too)
 * is as long as its clip's moment, up to Instagram's 60 s; the style's length no longer cuts it, nor a
 * reel's (60 s). A cover showing another page's clip (`borrowed`) plays a few seconds of it, to a clean
 * break. A reel's clips share its 60 s: a clip that does not fit ends at its last clean break inside the
 * time left (a sentence end or a scene change), or is left out; only a reel's first clip is ever cut blind.
 * ENG-1341 — a highlight reel's clips share the operator's own limit (`reelSeconds`, 60 s at most). PURE.
 */
export function clipWindows(clips: readonly StyledClip[], role: StyledPage['role'], kit: VideoKit, borrowed = false, reelSeconds?: number): Array<{ clip: StyledClip; startSeconds: number; endSeconds: number }> {
  if (role === 'cover' && borrowed && clips[0]) {
    const clip = clips[0]
    const { startSeconds, endSeconds } = clip.window
    const ends = (clip.cleanEnds ?? []).filter((t) => t > startSeconds + 2 && t <= Math.min(endSeconds, startSeconds + BORROWED_COVER_SECONDS.most))
    const end = ends.filter((t) => t <= startSeconds + BORROWED_COVER_SECONDS.aim).at(-1) ?? ends[0] ?? Math.min(endSeconds, startSeconds + BORROWED_COVER_SECONDS.aim)
    return [{ clip, startSeconds, endSeconds: end }]
  }
  const most = role === 'reel' ? Math.min(REEL_MAX_SECONDS, reelSeconds ?? REEL_MAX_SECONDS) : CAROUSEL_PAGE_MAX_SECONDS
  let left = most
  const windows: Array<{ clip: StyledClip; startSeconds: number; endSeconds: number }> = []
  for (const clip of clips) {
    if (left < 1) break
    const { startSeconds, endSeconds } = clip.window
    let end = Math.min(endSeconds, startSeconds + left)
    if (end < endSeconds - 0.05) {
      const clean = (clip.cleanEnds ?? []).filter((t) => t > startSeconds + 1 && t <= end + 0.001).at(-1)
      if (clean != null) end = clean
      else if (windows.length > 0) break
    }
    if (end - startSeconds < 1) continue
    windows.push({ clip, startSeconds, endSeconds: end })
    left -= end - startSeconds
  }
  return windows
}

/** The kit page a plan page is drawn on: a photo page uses the kit's photo page when it has one. PURE. */
export function kitPageOf(kit: VideoKit, page: StyledPage, hasPhoto: boolean): KitPage {
  const role = page.role === 'reel' ? 'reel' : page.role === 'cover' ? 'cover' : page.role === 'end' ? 'end' : page.kind === 'photo' && kit.pages.photo ? 'photo' : 'inside'
  // ENG-1548 — a reel of wide footage (its first clip's shape) takes the style's wide page when it has one.
  const drawn = role === 'reel' && page.kind === 'video' ? reelPageForClip(kit, page.clip) : kitPageFor(kit, role)
  // A photo page with no picture, or a text page, has no empty box to show.
  if (page.kind === 'text' || (page.kind === 'photo' && !hasPhoto)) return { ...drawn, media: undefined, still: undefined }
  return drawn
}

export function pageText(page: StyledPage, index: number, total: number, brandName: string, opts: { highlightReel?: boolean } = {}): KitPageText {
  const base = { brandName, page: { index: index + 1, total }, highlight: page.highlight, kicker: page.kicker }
  if (page.role === 'end') return { ...base, cta_title: page.headline, cta_body: page.body }
  // ENG-1625 — a reel shows its body's first sentence under the headline, where the style has room. Not a
  // highlight reel: its words say only what the video shows (review: a description of the picture).
  const context = page.role === 'reel' && !opts.highlightReel ? reelContextLine(page.body) : null
  return { ...base, headline: page.headline, body: page.body, dek: page.dek, stat: page.stat, ...(context ? { context } : {}) }
}

/**
 * ENG-1664 — the plan's pages with each made page's headline as drawn (shortened to fit its style).
 * A shortened body stays the plan's in full: the caption tells the whole of it. PURE.
 */
export function withDrawnWords(pages: readonly StyledPage[], made: readonly Pick<StyledMadePage, 'index' | 'words'>[]): StyledPage[] {
  return pages.map((page, i) => {
    const headline = made.find((m) => m.index === i)?.words?.headline
    return headline !== undefined ? { ...page, headline } : page
  })
}

/** "Sources: a.com, CNN." from the stories' own sources, by name, once each. PURE. */
export function sourcesLine(pages: readonly StyledPage[]): string | null {
  const names: string[] = []
  for (const page of pages) {
    for (const source of page.sources) {
      const name = (source.source_name || hostOf(source.url)).trim()
      if (name && !names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name)
    }
  }
  return names.length ? `Sources: ${names.join(', ')}.` : null
}

/**
 * ENG-1279 — "Photos: reuters.com." for the checked photos that came from outside a story's own
 * sources (the photo desk searches the web and free libraries), once each. PURE.
 */
export function photosLine(pages: readonly StyledPage[]): string | null {
  const names: string[] = []
  const own = new Set(pages.flatMap((p) => p.sources.map((s) => hostOf(s.url))))
  for (const page of pages) {
    // A reel's top picture is a photo too.
    if (!page.photo || (page.kind !== 'photo' && page.role !== 'reel')) continue
    const host = hostOf(page.photo.sourceUrl)
    if (!host || own.has(host)) continue
    // A library photo's credit is its author and licence (the CC terms); a web photo's, its outlet.
    const name = (page.photo.sourceName || host).trim()
    if (name && !names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name)
  }
  return names.length ? `Photos: ${names.join(', ')}.` : null
}

/** The clips' makers, once each, as the caption credits them ("FORMULA 1 on YouTube"). PURE. */
export function videoCredits(pages: readonly StyledPage[]): StyledVideoCredit[] {
  const credits: StyledVideoCredit[] = []
  for (const [index] of pages.entries()) {
    for (const clip of clipsOfPage(pages, index)) {
      const name = clip.account.trim()
      if (!name || credits.some((c) => c.name.toLowerCase() === name.toLowerCase() && c.platform === clip.platform)) continue
      credits.push({ name, platform: clip.platform, url: clip.postUrl })
    }
  }
  return credits
}

/**
 * The caption: the story, then the sources by name, then who made the video. A carousel's story is
 * the one caption written for it (ENG-1303: a hook and the whole story, never one line per slide);
 * without one, the cover's headline and the first story's words, held to the same limit. PURE.
 */
export function styledCaption(format: StyledRequest['format'], pages: readonly StyledPage[], story?: string | null): string {
  const lead = format === 'reel'
    ? [pages[0]?.headline, pages[0]?.body].filter(Boolean).join('\n\n')
    : story || fitCaptionStory([pages[0]?.headline, pages.find((p) => p.role === 'inside')?.body].filter(Boolean).join('\n\n'))
  const credits = videoCredits(pages)
  const video = credits.length ? `Video: ${credits.map((c) => `${c.name} on ${PLATFORM_NAMES[c.platform] ?? c.platform}`).join(', ')}.` : null
  return [lead, sourcesLine(pages), video, photosLine(pages)].filter(Boolean).join('\n\n')
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}

// ── Make ────────────────────────────────────────────────────────────────────────────────────────

interface MakeContext {
  service: SupabaseClient
  row: MakeRow
  request: StyledRequest
  kit: VideoKit
  colours: { accent: string; ground: string; ink: string }
  branding: Awaited<ReturnType<typeof loadReelBranding>>
  brandName: string
  costRefs: ReelCostRef[]
  workDir: string
  timeLeft: () => number
  /** The approved style could not be used: said on the piece for the person reviewing it. */
  styleNote?: string | null
  /** V7 — the piece now shows the changed video: from here a failure never puts the old one back. */
  progress?: { pieceSaved: boolean }
}

/** Claim the row for one make slot (queued + making + approved → making). */
async function claimForMake(service: SupabaseClient, reelId: string): Promise<{ row: MakeRow; request: StyledRequest } | null> {
  const { data } = await service.from('editorial_reels')
    .update({ status: 'making', claimed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', reelId).eq('origin', 'chat').eq('status', 'queued').eq('chat_stage', 'making').not('styled', 'is', null)
    .select(ROW_COLUMNS).maybeSingle()
  const row = data as MakeRow | null
  if (!row) return null
  const request = readStyledRequest(row.styled)
  if (!request || request.plan.status !== 'approved' || !request.draftPieceId) {
    await failMake(service, row, request, 'The approved plan could not be read.', [])
    return null
  }
  return { row, request }
}

/** Fail the make with a plain reason: made pages and kept clips go, the draft says so, the hold is refunded once. */
async function failMake(service: SupabaseClient, row: MakeRow, request: StyledRequest | null, reason: string, costRefs: ReelCostRef[]): Promise<void> {
  const { data: failed } = await service.from('editorial_reels')
    .update({ status: 'failed', error: reason, cost_refs: costRefRows(costRefs.length ? costRefs : existingCosts(row)), updated_at: new Date().toISOString() })
    .eq('id', row.id).eq('status', 'making').is('content_output_id', null)
    .select('id').maybeSingle()
  if (!failed) return
  if (request) await abandonStyledVideo(service, request, reason)
  await refundChatReel(service, row, reason)
}

/**
 * A styled video that will not be finished: its made pages and kept clips go, and the draft piece
 * says why and holds nothing that could post (no pages, no finished video). Best effort.
 */
export async function abandonStyledVideo(service: SupabaseClient, request: StyledRequest, reason: string): Promise<void> {
  await freeMadePages(service, request.made)
  await freePlanClips(service, request)
  if (!request.draftPieceId) return
  await setPieceContent(service, request.draftPieceId, { pages: [] }).catch(() => undefined)
  await closeDraftPiece(service, request.draftPieceId, 'failed', reason).catch(() => undefined)
  await service.from('content_outputs').update({ video_url: null, video_status: 'failed' }).eq('id', request.draftPieceId).then(() => undefined, () => undefined)
}

export async function freeMadePages(service: SupabaseClient, made: readonly StyledMadePage[]): Promise<void> {
  for (const page of made) {
    if (page.kind === 'video') {
      await deleteVideoFromStorage(page.storagePath, page.storageProvider as never, service).catch(() => undefined)
      if (page.posterUrl) await service.storage.from(STILL_BUCKET).remove([page.storagePath.replace(/\.mp4$/, '-poster.jpg')]).then(() => undefined, () => undefined)
    } else await service.storage.from(STILL_BUCKET).remove([page.storagePath]).then(() => undefined, () => undefined)
  }
}

function existingCosts(row: MakeRow): ReelCostRef[] {
  return (row.cost_refs ?? []).map((r) => ({ provider: r.provider as ReelCostRef['provider'], externalId: r.external_id, costUsd: r.cost_usd, recorded: r.recorded }))
}

// ENG-1609 — every vendor call making this styled video's pages is recorded against its workspace, user
// and chat task once the row is claimed.
export async function makeStyledVideo(
  ...args: Parameters<typeof makeStyledVideoInScope>
): ReturnType<typeof makeStyledVideoInScope> {
  return withCostAttribution(null, () => makeStyledVideoInScope(...args), args[1])
}

async function makeStyledVideoInScope(service: SupabaseClient, reelId: string, deps: Deps = {}): Promise<void> {
  const claimed = await claimForMake(service, reelId)
  if (!claimed) return
  const { row } = claimed
  addCostAttribution(reelId, { workspaceId: row.client_workspace_id, publisherId: row.requested_by, taskId: reelLedgerLink(row).taskId })
  let request = claimed.request
  const deadline = Date.now() + STEP_BUDGET_MS
  const costRefs = existingCosts(row)
  const workDir = await mkdtemp(join(tmpdir(), `styled-make-${reelId.slice(0, 8)}-`))
  const progress = { pieceSaved: false }
  try {
    const resolved = await resolveVideoKit(service, row.client_workspace_id, request.format, request.styleRef ?? null)
      .catch(() => resolveVideoKit(service, row.client_workspace_id, request.format, null).then((k) => ({ ...k, wantedMissing: true })))
    const [branding, identity] = await Promise.all([
      loadReelBranding(service, row.client_workspace_id),
      loadBrandIdentity(row.client_workspace_id, service, { withImageBranding: false, suppressGuidelineApprovalAlert: true }).catch(() => null),
    ])
    await ensureVideoKitFonts()
    const ctx: MakeContext = {
      service, row, request, kit: resolved.kit, branding, costRefs, workDir,
      colours: { accent: branding.colors.accentHex, ground: branding.colors.groundHex, ink: branding.colors.inkHex },
      brandName: identity?.name || '',
      timeLeft: () => deadline - Date.now(),
      progress,
      styleNote: resolved.wantedMissing ? `The approved style was not available, so the video was made in ${resolved.name}.` : null,
    }
    const pages = request.plan.pages
    const make = deps.makePage ?? makePage
    for (const [index, page] of pages.entries()) {
      if (request.made.some((m) => m.index === index)) continue
      // The slot's first page always gets the floor: a slow start never fails a video a later slot could make.
      const firstOfSlot = request.made.length === claimed.request.made.length
      const needs = page.kind !== 'video' ? IMAGE_PAGE_NEEDS_MS : firstOfSlot ? VIDEO_PAGE_NEEDS_MS : videoPageNeedsMs(videoPageSeconds(ctx, index))
      if (ctx.timeLeft() < needs) break
      const made = await make(ctx, index)
      request = { ...request, made: [...request.made, made] }
      ctx.request = request
      // Saved page by page: a slot that dies keeps what it made (the sweep fails it and frees them).
      await service.from('editorial_reels').update({ styled: request, cost_refs: costRefRows(costRefs), updated_at: new Date().toISOString() }).eq('id', reelId).eq('status', 'making')
    }
    if (request.made.length < pages.length) {
      // A slot that made nothing would hand on for ever: something is wrong, so it stops (refunded).
      if (request.made.length === claimed.request.made.length) throw new Error('no page could be started in the time a slot has')
      const { data: handed } = await service.from('editorial_reels')
        .update({ status: 'queued', claimed_at: null, styled: request, cost_refs: costRefRows(costRefs), updated_at: new Date().toISOString() })
        .eq('id', reelId).eq('status', 'making').select('id').maybeSingle()
      if (handed) await deps.dispatchMake?.(reelId)
      return
    }
    await finishMake(ctx, request)
  } catch (error) {
    console.error('[styled-video] make failed', { reelId, error: (error as Error).message })
    // V7 — a change to a video already made: the video stays as it was, and says the change failed.
    if (row.content_output_id && !progress.pieceSaved) {
      await restoreMadeVideo(service, reelId, row.content_output_id, `Your change could not be made: ${(error as Error).message}`.slice(0, 300), { status: 'making' })
      return
    }
    await failMake(service, row, request, `Making the video failed: ${(error as Error).message}`.slice(0, 400), costRefs)
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * V7 — a change to a finished video failed or its slot died: the row is the finished video again
 * (ready), and the piece shows the video it had, with a note. Its pages were overwritten in place, so
 * nothing it points at was deleted.
 */
export async function restoreMadeVideo(
  service: SupabaseClient,
  reelId: string,
  pieceId: string,
  note: string,
  /** Only over the row as the caller saw it (the sweep's read, or this slot's own claim). */
  guard: { status: string; updatedAt?: string },
): Promise<boolean> {
  const { data: reel } = await service.from('editorial_reels').select('styled').eq('id', reelId).maybeSingle()
  const request = readStyledRequest((reel as { styled?: unknown } | null)?.styled)
  if (!request) return false
  // The video as it was before the change: its plan, its subtitles and its made pages, whole.
  const before: StyledRequest = request.restore
    // The rev only goes up: a later change never writes over a page this video still shows.
    ? { ...request, plan: request.restore.plan, subtitles: request.restore.subtitles, made: request.restore.made, restore: undefined }
    : { ...request, plan: { ...request.plan, pages: request.plan.pages.map((p) => ({ ...p, swapTo: undefined })) } }
  let update = service.from('editorial_reels')
    .update({ status: 'ready', chat_stage: 'making', claimed_at: null, styled: before, updated_at: new Date().toISOString() })
    .eq('id', reelId).eq('status', guard.status)
  if (guard.updatedAt) update = update.eq('updated_at', guard.updatedAt)
  const { data: moved } = await update.select('id').maybeSingle()
  if (!moved) return false
  // What the change made or kept is not the video's: its new page files and a newly picked clip go.
  if (request.restore) await freeChangeLeftovers(service, request, before)
  const { data } = await service.from('content_outputs').select('content').eq('id', pieceId).maybeSingle()
  const warnings = ((data as { content?: { warnings?: unknown } } | null)?.content?.warnings as string[] | undefined) ?? []
  await setPieceContent(service, pieceId, { plan_status: 'made', warnings: [note, ...warnings.filter((w) => w !== note)] })
  // Its approval comes back as it was (a change withdraws it; a failed change gives it back).
  if (request.restore) {
    await service.from('content_outputs').update({ review_status: request.restore.reviewStatus }).eq('id', pieceId).eq('review_status', 'pending_review')
  }
  return true
}

/** Files and clips `from` holds that `to` does not: deleted, best effort. */
async function freeChangeLeftovers(service: SupabaseClient, from: StyledRequest, to: StyledRequest): Promise<void> {
  const keptPaths = new Set(to.made.map((m) => m.storagePath))
  await freeMadePages(service, from.made.filter((m) => !keptPaths.has(m.storagePath)))
  const clipsOf = (r: StyledRequest) => r.plan.pages.flatMap((p) => [p.clip, ...p.moreClips]).filter((c): c is StyledClip => Boolean(c))
  const keptClips = new Set(clipsOf(to).map((c) => c.storagePath))
  for (const clip of clipsOf(from).filter((c) => !keptClips.has(c.storagePath))) {
    await deleteVideoFromStorage(clip.storagePath, clip.storageProvider as never, service).catch(() => undefined)
  }
}

/** One page, drawn, filled and stored. Throws on anything that would leave the page wrong. */
export async function makePage(ctx: MakeContext, index: number): Promise<StyledMadePage> {
  const { service, row, request, kit } = ctx
  const pages = request.plan.pages
  const page = pages[index]
  const canvas = VIDEO_CANVAS[request.format]
  // A cover tells the first story: its photo when the cover has no clip.
  const newsId = page.newsId ?? (page.role === 'cover' ? pages.find((p) => p.newsId)?.newsId : undefined)
  // ENG-1279 — the photo checked when the plan was made (the one the person saw); a plan from before
  // the check (no photo, no note) falls back to the story's own image as it always did.
  const photoOf = async () => page.photo ? await downloadPhoto(page.photo.url) : page.photoNote ? null : await storyPhoto(service, newsId)
  const photo = page.kind === 'video' || page.role === 'end' ? null : await photoOf()
  const kitPage = kitPageOf(kit, page, Boolean(photo))
  // The A47 News reel's top picture is the story's photo (fetched only where the page has a box for it).
  const still = page.kind === 'video' && kitPage.still ? await photoOf() : null
  // ENG-1664 — the words are fitted to this style's spaces before drawing: never drawn over the video.
  const { text, changed, notes } = await fitPageWords({
    service, workspaceId: row.client_workspace_id, actorUserId: row.requested_by, page: kitPage, format: request.format,
    text: pageText(page, index, pages.length, ctx.brandName, { highlightReel: Boolean(request.moments?.highlight) }),
    brandHeadingFont: ctx.branding.fontFamily, costRefs: ctx.costRefs, timeLeft: ctx.timeLeft,
  })
  const words = Object.keys(changed).length ? { words: changed } : {}
  // V7 — a change makes its pages under new names: the video on screen stays whole until it finishes.
  const name = `${row.id}-p${index + 1}${request.remakeRev ? `-r${request.remakeRev}` : ''}`

  if (page.kind !== 'video') {
    const drawn = await renderKitPage({ page: { ...kitPage, still: undefined }, format: request.format, colours: ctx.colours, text, logo: ctx.branding.logo?.png ?? null, brandHeadingFont: ctx.branding.fontFamily })
    const jpeg = await composeKitStill({ canvas, pagePng: drawn.png, mediaBox: drawn.mediaBox, photo: photo ? { image: photo } : null })
    const storagePath = `${row.requested_by}/${name}.jpg`
    const url = await uploadStill(service, storagePath, jpeg)
    return { index, kind: photo ? 'photo' : 'text', url, storagePath, storageProvider: 'supabase', warnings: [...notes, ...drawn.warnings], ...words }
  }

  const windows = clipWindows(clipsOfPage(pages, index), page.role, kit, Boolean(page.useClipOfPage), cutsSecondsOf(request))
  if (!windows.length) throw new Error(`page ${index + 1} has no clip to show`)
  // ENG-1835 — a trailer's music bed is asked for now, while its clips are read back (never past what
  // the render can spare; none is a trailer with its effects and its own sound).
  const isTrailer = Boolean(request.moments?.highlight?.trailer) && page.role === 'reel'
  const music = isTrailer
    ? trailerMusic({ brief: trailerMusicBrief({ headline: page.headline }, request.moments?.highlight?.maxSeconds ?? 30), seconds: request.moments?.highlight?.maxSeconds ?? 30, timeoutMs: Math.min(90_000, ctx.timeLeft() - 180_000), attribution: { workspaceId: row.client_workspace_id }, externalId: `${row.id}:${index}` })
    : null
  const clips: KitVideoClip[] = []
  // ENG-1341 — a highlight reel of a short video is that one kept file, five times: read back once.
  const readBack = new Map<string, string>()
  for (const [i, { clip, ...window }] of windows.entries()) {
    const kept = `${clip.storageProvider}:${clip.storagePath}`
    let path = readBack.get(kept)
    if (!path) {
      const local = await fetchKeptSource(service, { source_storage_path: clip.storagePath, source_storage_provider: clip.storageProvider as never, source_video_url: clip.storageUrl ?? null }, join(ctx.workDir, `${name}-c${i}.mp4`))
      if (!local) throw new Error(`the clip for page ${index + 1} could not be read back`)
      path = local.path
      readBack.set(kept, path)
    }
    clips.push({
      path,
      ...window,
      clean: { x: clip.clean.x * clip.width, y: clip.clean.y * clip.height, width: clip.clean.width * clip.width, height: clip.clean.height * clip.height },
      focus: { x: clip.focus.x * clip.width, y: clip.focus.y * clip.height },
      ...(clip.content ? { content: pixels(clip.content, clip.width, clip.height) } : {}),
      ...(clip.textBands?.length ? { textBands: clip.textBands.map((b) => ({ ...b, top: b.top * clip.height, bottom: b.bottom * clip.height })) } : {}),
      ...(clip.patches?.length ? { patches: clip.patches.map((r) => pixels(r, clip.width, clip.height)) } : {}),
      hasAudio: clip.hasAudio,
      ...(clip.ownSubtitles ? { ownSubtitles: true } : {}),
      ...(clip.sung ? { sung: true } : {}),
      ...(clip.ownSubtitles && clip.ownSubtitleRows ? { ownSubtitleRows: clip.ownSubtitleRows.map((b) => ({ top: b.top * clip.height, bottom: b.bottom * clip.height })) } : {}),
    })
  }
  const outPath = join(ctx.workDir, `${name}.mp4`)
  // ENG-1856 — a reel template's own end card closes its trailers (never the generic one).
  const endCardPng = isTrailer ? await trailerEndCard(ctx, isTemplateKit(kit) && kit.pages.reel_end ? kit.pages.reel_end : kitPage, canvas, isTemplateKit(kit) && Boolean(kit.pages.reel_end)).catch(() => null) : null
  const trailer = isTrailer ? { music: await music, endCardPng, endCardSeconds: TRAILER.endCardSeconds } : null
  // ENG-1856 — a chat reel or highlight reel in a reel TEMPLATE: its title, main page and end card in
  // sequence, its landscape fit. The words are heard first (each clip's, joined) so the subtitles run
  // across the screens. A trailer keeps its own sound pass (music bed) on the page path below.
  if (isTemplateKit(kit) && page.role === 'reel' && !isTrailer) {
    const heardWords: SpokenWord[] = []
    if (request.subtitles && kit.subtitles.show) {
      let offset = 0
      for (const [i, clip] of clips.entries()) {
        const length = clip.endSeconds - clip.startSeconds
        if (!clip.ownSubtitles && !clip.sung && ctx.timeLeft() - 90_000 >= 10_000) {
          const heard = await transcribeReelWindow(service, {
            clipPath: clip.path, startSeconds: clip.startSeconds, durationSeconds: length, workDir: ctx.workDir,
            workspaceId: row.client_workspace_id, ownerUserId: row.requested_by, planItemId: null,
            externalId: `${row.id}:styled-subtitles:${index}:${i}`, forSubtitles: true, budgetMs: Math.min(45_000, ctx.timeLeft() - 90_000),
          })
          ctx.costRefs.push(...heard.costs)
          if (heard.ok) heardWords.push(...heard.words.map((w) => ({ ...w, start: w.start + offset, end: w.end + offset })))
        }
        offset += length
      }
    }
    const first = windows[0].clip
    const made = await renderKitReelSequence({
      kit,
      format: request.format,
      colours: ctx.colours,
      text,
      logo: ctx.branding.logo?.png ?? null,
      brandHeadingFont: ctx.branding.fontFamily,
      still,
      clips,
      clipShape: { width: first.width, height: first.height },
      words: heardWords.length ? heardWords : null,
      subtitleColours: ctx.branding.colors,
      publisherId: row.requested_by,
      outPath,
      workDir: ctx.workDir,
      timeoutMs: () => Math.max(30_000, ctx.timeLeft() - AFTER_CUT_MS),
      headlineOffClipWords: true,
      // ENG-1858 — the parts the operator asked to see in another layout.
      ...(request.format === 'reel' && request.layoutParts?.length ? { partLayouts: request.layoutParts } : {}),
    })
    const uploaded = await uploadVideoToStorage(await readFile(outPath), row.requested_by, name, service, true)
    const poster = await coverFrame(ctx, outPath, made.seconds, text.headline ?? page.headline, heardWords.length ? subtitleSpans(subtitleCues(heardWords)) : [])
    const posterUrl = poster ? await uploadStill(service, `${row.requested_by}/${name}-poster.jpg`, poster.jpeg).catch(() => undefined) : undefined
    return { index, kind: 'video', url: uploaded.videoUrl, storagePath: uploaded.storagePath, storageProvider: uploaded.storageProvider, seconds: made.seconds, ...(posterUrl ? { posterUrl, ...(poster?.seconds !== undefined ? { posterSeconds: poster.seconds } : {}) } : {}), warnings: [...notes, ...made.warnings], ...(text.context ? { contextShown: made.contextShown } : {}), ...words }
  }
  const { seconds, warnings, drawn, subtitleSpans: spokenSpans } = await renderKitVideoPage({
    ...(trailer ? { trailer } : {}),
    page: kitPage,
    format: request.format,
    colours: ctx.colours,
    text,
    logo: ctx.branding.logo?.png ?? null,
    brandHeadingFont: ctx.branding.fontFamily,
    still,
    clips,
    subtitles: request.subtitles && kit.subtitles.show ? {
      kit: kit.subtitles,
      colours: ctx.branding.colors,
      wordsFor: async (clip, i) => {
        // Whatever is left after the encode's share; under 10 s the page simply has no subtitles.
        if (ctx.timeLeft() - 90_000 < 10_000) return null
        const heard = await transcribeReelWindow(service, {
          clipPath: clip.path,
          startSeconds: clip.startSeconds,
          durationSeconds: clip.endSeconds - clip.startSeconds,
          workDir: ctx.workDir,
          workspaceId: row.client_workspace_id,
          ownerUserId: row.requested_by,
          planItemId: null,
          externalId: `${row.id}:styled-subtitles:${index}:${i}`,
          forSubtitles: true,
          budgetMs: Math.min(45_000, ctx.timeLeft() - 90_000),
        })
        ctx.costRefs.push(...heard.costs)
        return heard.ok ? heard.words : null
      },
    } : null,
    outPath,
    workDir: ctx.workDir,
    // ENG-1344 — the slot's deadline is the bound (upload, poster and save after it), not a fixed 2 minutes.
    timeoutMs: () => Math.max(30_000, ctx.timeLeft() - AFTER_CUT_MS),
    label: `page ${index + 1}`,
    // ENG-1602 — our headline never sits on the clip's own (a news clip's headline card).
    headlineOffClipWords: true,
  })
  const uploaded = await uploadVideoToStorage(await readFile(outPath), row.requested_by, name, service, true)
  const poster = await coverFrame(ctx, outPath, seconds, text.headline ?? page.headline, spokenSpans)
  const posterUrl = poster ? await uploadStill(service, `${row.requested_by}/${name}-poster.jpg`, poster.jpeg).catch(() => undefined) : undefined
  return { index, kind: 'video', url: uploaded.videoUrl, storagePath: uploaded.storagePath, storageProvider: uploaded.storageProvider, seconds, ...(posterUrl ? { posterUrl, ...(poster?.seconds !== undefined ? { posterSeconds: poster.seconds } : {}) } : {}), warnings: [...notes, ...warnings], ...(text.context ? { contextShown: drawn?.contextDrawn === true } : {}), ...words }
}

/** ENG-1835 — the seconds a reel's clips share: a highlight reel's limit, less a trailer's end card. PURE. */
export function cutsSecondsOf(request: Pick<StyledRequest, 'moments'>): number | undefined {
  const highlight = request.moments?.highlight
  if (!highlight) return undefined
  return highlight.trailer ? trailerCutsSeconds(highlight.maxSeconds) : highlight.maxSeconds
}

/**
 * ENG-1835 — the trailer's "Watch the full episode" card, in the style's own look, as a PNG.
 * ENG-1856 — a reel template's own end card when it has one (its brand name and handle, as designed).
 */
async function trailerEndCard(ctx: MakeContext, kitPage: KitPage, canvas: { width: number; height: number }, templateEnd = false): Promise<Buffer> {
  const drawn = await renderKitPage({
    page: { ...kitPage, media: undefined, still: undefined },
    format: ctx.request.format,
    colours: ctx.colours,
    text: templateEnd ? { brandName: ctx.brandName } : { brandName: ctx.brandName, headline: 'Watch the full episode', highlight: 'full episode' },
    logo: ctx.branding.logo?.png ?? null,
    brandHeadingFont: ctx.branding.fontFamily,
  })
  const jpeg = await composeKitStill({ canvas, pagePng: drawn.png, mediaBox: drawn.mediaBox, photo: null })
  return sharp(jpeg).png().toBuffer()
}

async function downloadPhoto(url: string): Promise<Buffer | null> {
  const image = await downloadImageAsBase64(url).catch(() => null)
  return image ? Buffer.from(image.base64, 'base64') : null
}

/** The story's own photo (its research row's scraped image), or null. */
async function storyPhoto(service: SupabaseClient, newsId: string | undefined): Promise<Buffer | null> {
  if (!newsId) return null
  // The plan keeps research's news_id (a uuid), never the row's numeric id (staging, 13 Oct: every photo page drew as text).
  const { data } = await service.from('news').select('image_scrape_url').eq('news_id', newsId).maybeSingle()
  const url = (data as { image_scrape_url?: string | null } | null)?.image_scrape_url
  if (!url) return null
  const image = await downloadImageAsBase64(url)
  return image ? Buffer.from(image.base64, 'base64') : null
}

async function uploadStill(service: SupabaseClient, storagePath: string, bytes: Buffer): Promise<string> {
  // Read before the upload, so a misconfiguration never leaves a file nothing points at.
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, '')
  if (!base) throw new Error('storage is not configured')
  const { error } = await service.storage.from(STILL_BUCKET).upload(storagePath, bytes, { contentType: 'image/jpeg', upsert: true })
  if (error) throw new Error(`a page could not be stored: ${error.message}`)
  return `${base}/storage/v1/object/public/${STILL_BUCKET}/${storagePath}`
}

/** ENG-1936 step 3 — the cover look's share of the slot; without that much left the sharpest frame is used. */
const COVER_LOOK_MS = 20_000

/**
 * ENG-1936 step 3 — the video page's cover: the frame a look says shows the story best (a clear,
 * open-eyed face; ~1¢), else the sharpest of frames across the video, never a fade or a black frame —
 * the frame the morning and template reels already choose (`pickCoverFrame`). Before this a chat reel
 * took whatever was on screen at 1 s and told Instagram nothing, so it showed the first frame.
 * `seconds` is where in the video it is (sent with the post). The blind 1 s frame stays the fallback.
 */
async function coverFrame(ctx: MakeContext, videoPath: string, videoSeconds: number | undefined, storyPoint: string, subtitlesOn: ReadonlyArray<{ from: number; to: number }> = []): Promise<{ jpeg: Buffer; seconds?: number } | null> {
  const choose: ChooseActionFrame | undefined = ctx.timeLeft() - AFTER_CUT_MS > COVER_LOOK_MS + 15_000
    ? async (frames) => {
      const picked = await pickActionFrame(frames, storyPoint, { timeoutMs: COVER_LOOK_MS })
      if (picked.called) {
        const completion = picked.completion
        const recorded = completion
          ? await recordOpenRouterCost(ctx.service, { workspaceId: ctx.row.client_workspace_id, actorUserId: ctx.row.requested_by, operation: COVER_CLEAN_LEDGER_OPERATION, completion, planItemId: null }).catch(() => ({ recorded: false as const }))
          : { recorded: false as const }
        ctx.costRefs.push({ provider: 'openrouter', externalId: completion?.requestId ?? null, costUsd: completion?.costUsd ?? null, recorded: recorded.recorded })
      }
      return picked.value
    }
    : undefined
  const picked = typeof videoSeconds === 'number' && videoSeconds > 1.5
    // ENG-1180 as the other reels: never a frame with a subtitle on it (staging, 5 Nov: "the president," on the cover).
    ? await pickCoverFrame(videoPath, videoSeconds, ctx.workDir, null, subtitlesOn, choose).catch(() => null)
    : null
  if (picked) {
    const jpeg = await sharp(picked.png).jpeg({ quality: 88 }).toBuffer().catch(() => null)
    if (jpeg) return { jpeg, seconds: picked.seconds }
  }
  const blind = await posterFrame(videoPath, ctx.workDir).catch(() => null)
  return blind ? { jpeg: blind } : null
}

async function posterFrame(videoPath: string, workDir: string): Promise<Buffer> {
  const ffmpeg = ffmpegBinaryPath()
  if (!ffmpeg) throw new Error('ffmpeg is not available')
  const out = join(workDir, `poster-${Date.now()}.jpg`)
  await execFileAsync(ffmpeg, ['-y', '-ss', '1', '-i', videoPath, '-frames:v', '1', '-q:v', '3', out], { timeout: 15_000 })
  return readFile(out)
}

/** ENG-1303 — the carousel's one caption, in the brand's voice and guideline; null when it could not be written. */
async function carouselStory(ctx: MakeContext, pages: readonly StyledPage[]): Promise<string | null> {
  const workspaceId = ctx.row.client_workspace_id
  const [identity, guideline] = await Promise.all([
    loadBrandIdentity(workspaceId, ctx.service, { withImageBranding: false, suppressGuidelineApprovalAlert: true }).catch(() => null),
    loadApprovedEditorialGuideline(workspaceId, ctx.service, { alertNeverApproved: false }).catch(() => null),
  ])
  return writeCarouselCaption({
    brandName: identity?.name || 'the brand',
    guideline: guideline?.outcome === 'resolved' ? clampToBoundary(guideline.guideline.markdown, GUIDELINE_SLOT_MAX_CHARS) : null,
    slides: pages.filter((p) => p.role !== 'end').map((p) => ({ headline: p.headline, body: p.body })),
    workspaceId,
    timeoutMs: ctx.timeLeft() - 20_000,
  })
}

/** Every page made: the draft piece becomes the video, the charge is settled, the hold comes down once. */
async function finishMake(ctx: MakeContext, request: StyledRequest): Promise<void> {
  const { service, row } = ctx
  const pieceId = request.draftPieceId!
  const made = [...request.made].sort((a, b) => a.index - b.index)
  // ENG-1664 — a page's headline as drawn (shortened to fit its style) is the one the piece shows.
  const pages = withDrawnWords(request.plan.pages, made)
  const sources = uniqueSources(pages)
  // ENG-1303 — a carousel's caption tells its whole story (written once, from the pages as made).
  // Only with time for it: a slot cut off mid-write loses every page made (review of #1696).
  const written = request.format === 'carousel' && ctx.timeLeft() > 60_000 ? await carouselStory(ctx, pages).catch(() => null) : null
  // ENG-1601 — the caption writer's own hedge about the research is never posted: the reviewer reads it.
  const storyHedges = written ? splitEvidenceHedges(written) : null
  const story = storyHedges ? storyHedges.text.trim() || null : null
  // ENG-1667 — a morning reel story's video carousel of its one clip takes the reel's class when it
  // has no outside source.
  const reel = request.moments && request.format === 'carousel' ? await morningReelCarouselClass(service, row) : null
  const contentClass = styledContentClass(request, pages, sources, reel?.klass ?? null)
  if (reel?.readFailed && contentClass === 'factual_unverified') {
    console.warn('[styled-video-maker] the morning reel\'s class could not be read; the video carousel is saved factual_unverified (ENG-1667)', { reelId: row.id, pieceId })
  }
  // ENG-1383 — a highlight reel of the operator's own pasted video says so in its caption (the publish
  // gate puts the line back on any caption that ships without it).
  const flag = contentClass === 'pasted_video' ? pastedVideoFlagLine(sources) : null
  const captionText = styledCaption(request.format, pages, story)
  const caption = flag ? withPastedVideoFlag(captionText, flag) : captionText
  const credits = videoCredits(pages)
  const content: StyledVideoContent & Record<string, unknown> = {
    kind: STYLED_VIDEO_KIND,
    format: request.format,
    plan_status: 'made',
    styled_reel_id: row.id,
    style_ref: request.styleRef,
    text: caption,
    ...(request.ownPostSource ? { own_post_source: true } : {}),
    thumbnail_url: made.find((m) => m.posterUrl)?.posterUrl ?? made.find((m) => m.kind !== 'video')?.url,
    ...(request.format === 'reel' ? { seconds: made[0]?.seconds } : {}),
    // ENG-1936 step 3 — where the reel's cover is in the video: the post names that frame as its cover
    // (publish-headless `thumbnail_timestamp_ms`) instead of Instagram's first frame.
    ...(request.format === 'reel' && typeof made[0]?.posterSeconds === 'number' && made[0]?.posterUrl ? { cover_seconds: made[0].posterSeconds } : {}),
    pages: made.map((m) => {
      const page = pages[m.index]
      const clips = clipsOfPage(pages, m.index)
      // ENG-1633 — the line under the headline, and whether it went on (the finished card says so).
      const line = m.contextShown !== undefined ? reelContextLine(page.body) : null
      return {
        kind: m.kind,
        url: m.url,
        ...(m.seconds ? { seconds: m.seconds } : {}),
        headline: page.headline,
        ...(line ? { context: { line, shown: m.contextShown === true } } : {}),
        credits: clips.map((c) => ({ name: c.account, platform: c.platform, url: c.postUrl })),
        flags: { sensitive: page.flags.sensitive || clips.some((c) => c.sensitive), fan_upload: clips.some((c) => c.sourceKind === 'fan'), promo: clips.some((c) => c.promo), graphics: clips.some((c) => c.graphics), off_limits: clips.find((c) => c.offLimits)?.offLimits ?? null },
      }
    }),
    credits,
    warnings: [
      ...(ctx.styleNote ? [ctx.styleNote] : []),
      // V7 — a clip a person picked after the video was made, and refused.
      ...pages.flatMap((p, i) => (p.swapNote ? [`Page ${i + 1}: ${p.swapNote}`] : [])),
      // ENG-1601 — what the research could not confirm or tie to the clip: for the reviewer, never posted.
      ...pages.flatMap((p, i) => pageReviewNotes(request, p).map((note) => (request.format === 'reel' ? note : `Page ${i + 1}: ${note}`))),
      ...(storyHedges?.hedges ?? []).map((hedge) => `Left out of the caption: ${hedge}`),
      ...made.flatMap((m) => m.warnings.map((w) => `Page ${m.index + 1}: ${w}`)),
    ],
  }
  // A new video is always looked at again before it can post (person-only approval, V4).
  // V7 — a change that made no page again (a picked clip was refused) gives the approval back as it was.
  const unchanged = request.restore
    && request.restore.made.length === made.length
    && request.restore.made.every((m) => made.some((n) => n.storagePath === m.storagePath))
  let save = service.from('content_outputs').update({
    content,
    video_url: request.format === 'reel' ? made[0].url : null,
    video_status: 'completed',
    sources,
    research_derived: sources.length > 0,
    content_class: contentClass,
    review_status: unchanged ? request.restore!.reviewStatus : 'pending_review',
  }).eq('id', pieceId)
  // A change never lands on a video that was posted meanwhile (that post stays as it went out).
  if (request.restore) save = save.in('review_status', ['pending_review', 'approved'])
  const { data: saved, error } = await save.select('id').maybeSingle()
  if (error) throw new Error(`the finished video could not be saved: ${error.message}`)
  // The draft was deleted while it was being made: nothing to settle against, so it is refunded.
  if (!saved) throw new Error(request.restore ? 'the video was posted or removed while the change was made' : 'the plan\'s piece was deleted while the video was being made')
  if (ctx.progress) ctx.progress.pieceSaved = true

  // The piece exists: settle first, so no failure path from here refunds the whole hold.
  // Settled once, when the video was first made (a change is free).
  if (!request.restore) await settleChatReelCharge(service, row.id, pieceId)
  // V7 — a change is done: the video it replaced (pages, a swapped-out clip) goes, and a refused pick's
  // note, shown once in the warnings, is cleared.
  const done: StyledRequest = {
    ...request,
    plan: { ...request.plan, pages: pages.map((p) => ({ ...p, swapNote: undefined })) },
    restore: undefined,
  }
  await service.from('editorial_reels').update({ status: 'ready', claimed_at: null, styled: done, cost_refs: costRefRows(ctx.costRefs), updated_at: new Date().toISOString() }).eq('id', row.id)
  if (request.restore) {
    const before: StyledRequest = { ...request, plan: request.restore.plan, made: request.restore.made }
    await freeChangeLeftovers(service, before, done)
  }
  await settleDown(service, row, request.hold.cents, videoPagesOf(pages, request.format) * STYLED_VIDEO_PAGE_CENTS)
}

/**
 * The finished piece's class, from the server-owned request and pages only.
 *  - ENG-1303 — a pasted company's own post as the only source is that piece's source (Andre, 14 Oct;
 *    flagged on the card for a person to check).
 *  - ENG-1383 (Andre, 18 Oct) — a highlight reel OF the one video the operator pasted, citing only that
 *    video, posts with it as its source, flagged in the caption (`pasted_video`). Research that found
 *    an outside source is cited as before (the reel then cites more than the video, so this is not it).
 *  - Every other piece is classed as before: a post or a searched clip alone stays unverified.
 */
export function styledContentClass(request: StyledRequest, pages: readonly StyledPage[], sources: StyledPage['sources'], morningReelClass: ContentClass | null = null): ContentClass {
  const derived = ownStyledContentClass(request, pages, sources)
  // ENG-1667 — the morning reel's class (`morningReelCarouselClass`, read from server records) only
  // in place of a block: a carousel whose research found an outside source stays factual, sources kept.
  return morningReelClass && derived === 'factual_unverified' ? morningReelClass : derived
}

function ownStyledContentClass(request: StyledRequest, pages: readonly StyledPage[], sources: StyledPage['sources']): ContentClass {
  if (request.ownPostSource) return 'factual'
  if (pastedVideoIsTheSource(request, pages)) return 'pasted_video'
  return derivePipelineContentClass(null, sources.length > 0, hasNonSocialSource(sources))
}

function uniqueSources(pages: readonly StyledPage[]): StyledPage['sources'] {
  const seen = new Set<string>()
  return pages.flatMap((p) => p.sources).filter((s) => !seen.has(s.url) && Boolean(seen.add(s.url)))
}

/** Give back what was held for video pages that ended as photo or text pages, once. Never throws. */
async function settleDown(service: SupabaseClient, row: MakeRow, heldCents: number, usedCents: number): Promise<void> {
  const charge = row.chat_charge as { status?: string; chargedTo?: string | null; usageRef?: string | null; cents?: number } | null
  const refund = Math.min(heldCents, charge?.cents ?? heldCents) - usedCents
  if (refund <= 0 || charge?.status !== 'ok' || !charge.chargedTo) return
  const dedupeKey = `styled-video-settle:${row.id}`
  try { // rpc-trycatch-ok: best-effort settle — { error } checked below; try guards a network throw
    const { error } = await service.rpc('refund_usage_difference', {
      p_publisher_id: charge.chargedTo,
      p_dedupe_id: dedupeKey,
      p_amount: refund,
      p_description: 'Style-matched video: pages that ended without a clip',
      p_usage_ref: charge.usageRef ?? null,
    })
    if (error) throw new Error(error.message)
  } catch (error) {
    await reportRefundFailure(service, {
      dedupeKey,
      message: `A style-matched video's settle of ${refund} cents FAILED`,
      context: { rpc: 'refund_usage_difference', reelId: row.id, chargedTo: charge.chargedTo, refund, error: (error as Error).message },
    }).catch(() => undefined)
  }
}
