/**
 * ENG-1326 (Andre, 15 Oct) — the hunt of a video carousel cut from a LONG YouTube video (up to 3 h).
 *
 * Slot 1 reads its transcript and picks the moments (`pickTalkMoments`: the cover, the slides in the
 * order said, 2 spares). Then each slide's own part of the video is downloaded (`downloadYouTubeSection`,
 * a few side by side), placed on its quote and on clean sentence edges by its words, kept and framed.
 * A slide whose part fails takes a spare. Slots repeat until every slide has its clip or has failed;
 * fewer than 6 (or all asked, when under 6) fails the carousel, refunded.
 *
 * Never throws past its caller's catch: every way out saves (the next slot carries on), finishes the
 * plan, or fails it (refunded).
 */
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'

import { MAX_SOURCE_VIDEO_BYTES } from '@/lib/agent/watch-video'
import { neverRepostKey } from '@/lib/editorial/never-repost'
import { youtubeOEmbed } from '@/lib/ingest/youtube-clips'
import { downloadYouTubeSection, readYouTubeTranscript, runYouTubeSection, sectionStartSeconds, shrinkSection, YOUTUBE_SECTION_NEEDS_MS, YOUTUBE_TRANSCRIPT_WAIT_MS } from '@/lib/ingest/youtube-moment'
import { CUT_OFF_REASON, openTalkSandbox, type TalkSandbox } from './talk-sandbox'

import type { WatchContext } from './chat-reel'
import { cleanWindow, clipBreaks } from './clip-edges'
import { highlightReelPage, highlightShape, HIGHLIGHT_EDGE_SECONDS, TRAILER } from './highlight-reel'
import { probeMedia } from './compose-seventy-thirty'
import { apifyRef, keepSource, recordComposeCost } from './prepare-reel'
import { withRenderSlot } from './render-gate'
import type { ReelCostRef } from './reel-watch'
import { findCleanArea, wholeFrame, type CleanArea } from './styled-clean-area'
import type { StyledClip, StyledPage, StyledRequest } from './styled-request'
import {
  pickTalkMoments,
  placeTalkMoment,
  talkSlidesNeeded,
  TALK_HIGHLIGHT_MIN_SECONDS,
  TALK_MOMENT_SECONDS,
  transcriptSeconds,
  useSpares,
  YOUTUBE_CAROUSEL_MAX_SECONDS,
  type TalkMoment,
} from './youtube-storyboard'

/** What a slide needs after its part is downloaded: its words, the keep and its framing. */
const AFTER_DOWNLOAD_MS = 50_000
/** A slide is only started with the time to download, shrink, keep and frame it inside the slot. */
export const TALK_SLIDE_NEEDS_MS = YOUTUBE_SECTION_NEEDS_MS + AFTER_DOWNLOAD_MS
/** The transcript and the pick (a long talk is read in parts side by side, then one final call). */
const STORYBOARD_NEEDS_MS = YOUTUBE_TRANSCRIPT_WAIT_MS.max + 150_000
/**
 * Parts downloaded side by side: the downloads wait on Apify (remote); each 4K copy is then shrunk one
 * at a time (the render slot: two at once on ~1.7 cores only made each slower; review of #1750).
 */
export const TALK_SLIDES_AT_ONCE = 2
/**
 * ENG-1333 R4 — every slide cut at once (Andre, 16 Oct: plans in under 5 minutes): the parts are made
 * side by side, then shrunk together in a Vercel Sandbox. What a slot needs left to start them: the
 * parts' runs (≤90 s), the Sandbox (start, fetch, shrink), then each slide's words, keep and framing.
 */
export const TALK_TOGETHER_NEEDS_MS = 395_000
/**
 * Staging, 16 Oct — seven parts made side by side each download slower: 27–45 s parts were still
 * downloading at 64 s (alone: ~30 s), and five of seven ran past a 90 s wait. Each is waited for longer.
 */
const TOGETHER_RUN_WAIT_MS = 170_000
/** The Sandbox path is on unless switched off (TALK_SANDBOX=off); a Sandbox that cannot start falls back. */
export function talkSandboxEnabled(): boolean {
  return process.env.TALK_SANDBOX?.trim().toLowerCase() !== 'off'
}
/** A slide that ran out of time (not a failed download) is tried again this many times, in a later slot. */
const TALK_RETRIES = 2
/** Time-bound reasons: the slide is tried again, not failed (review of #1750). PURE. */
export function outOfTime(reason: string): boolean {
  // R4 — a Sandbox part that ran out of time, came back too slowly, or came back low (YouTube's fallback
  // copy) is tried again too, as the one-at-a-time cut retries a copy under 720p (review of #1764).
  // ENG-1381 — so is a copy the downloader stored cut off: a new run is another download (production,
  // 18 Oct: four of nine parts came back cut off, each failed for good and the carousel with them).
  return /no time left|took too long|too large to store|did not come back|low-quality copy|came back cut off/i.test(reason)
}

type Talk = NonNullable<NonNullable<StyledRequest['moments']>['talk']>
type Slot = Talk['slides'][number]

export interface TalkHuntHooks {
  /** Saved for the next slot (which the caller dispatches); false when the row moved on. */
  save: (request: StyledRequest) => Promise<boolean>
  /** Failed with a plain reason, refunded, the chat told. */
  fail: (reason: string, request: StyledRequest) => Promise<void>
  /** The plan, finished as any other. */
  finish: (request: StyledRequest) => Promise<void>
}

const hoursOf = (seconds: number) => {
  const h = seconds / 3600
  return h >= 1 ? `${Math.round(h * 10) / 10} hours` : `${Math.round(seconds / 60)} minutes`
}

/** Whether enough slides can still be made: those cut, those left to cut, and the spares. PURE. */
export function stillPossible(talk: Pick<Talk, 'slides' | 'spares'>, asked: number, needed: number = talkSlidesNeeded(asked)): boolean {
  const open = talk.slides.filter((slot) => !slot.failed).length
  const failed = talk.slides.length - open
  return open + Math.min(failed, talk.spares.length) >= needed
}

/** The least moments made: a carousel's slides, or ENG-1341's highlight reel (3 of its 3–5). PURE. */
function neededOf(m: Pick<NonNullable<StyledRequest['moments']>, 'slides' | 'highlight'>): number {
  return m.highlight ? highlightShape(m.highlight).min : talkSlidesNeeded(m.slides)
}

/**
 * ENG-1341 — a highlight reel's one page: its moments cut, in the order they are said (a spare stands in
 * where its slide was, so the slots are put back in video order first), no two showing the same seconds. PURE.
 */
export function talkHighlightPage(template: StyledPage, slides: readonly Slot[], words: { headline: string; body: string }, shape = highlightShape({ maxSeconds: 60 })): StyledPage | null {
  const ordered = slides.filter((slot) => slot.clip).sort((a, b) => a.moment.startSeconds - b.moment.startSeconds)
  // ENG-1835 (staging 2e4cd083, 3 Nov: 6 trailer cuts of 2.5–5 s cut, 3 dropped as "the same moment
  // again") — a trailer's cut is short on purpose: it is a repeat only when under half its own shortest.
  const repeatUnder = shape.momentMin ? shape.momentMin / 2 : undefined
  const clips = talkPages(template, ordered, repeatUnder).flatMap((page) => (page.clip ? [page.clip] : []))
  return clips.length >= shape.min ? highlightReelPage(template, clips, words, shape.max) : null
}

/** A downloader's reason in plain words for the chat. PURE. */
export function plainReason(reason: string): string {
  return /unknown state/i.test(reason)
    ? 'YouTube\'s downloader did not finish its part of the video in time.'
    : reason
}

/** The slides' pages: the cover's moment first, then the others in the storyboard's story order (Andre, 16 Oct). PURE. */
export function talkPages(template: StyledPage, slides: readonly Slot[], repeatUnderSeconds: number = TALK_MOMENT_SECONDS.slide.min / 2): StyledPage[] {
  const made = slides.map((slot, i) => ({ slot, i })).filter(({ slot }) => slot.clip)
  const cover = made.find(({ i }) => i === 0) ?? made[0]
  const rest = made.filter((m) => m !== cover)
  // No two slides show the same seconds of the video (staging, 15 Oct: two slides shared 11 s): a later
  // slide starts where the one before it ended, an earlier slide ends where the cover starts.
  const shown: Array<{ startSeconds: number; endSeconds: number }> = []
  const trimmed = [cover, ...rest].filter(Boolean).flatMap(({ slot }) => {
    if (!slot.at || !slot.clip) return [slot]
    let { startSeconds: from, endSeconds: to } = slot.at
    for (const other of shown) {
      if (from < other.endSeconds && to > other.startSeconds) {
        if (other.startSeconds <= from) from = other.endSeconds
        else to = other.startSeconds
      }
    }
    // ENG-1440 — too little of it is left once the seconds other slides show are taken out: it IS one
    // of those moments again. Dropped (it used to be kept whole, the same seconds on two slides); the
    // caller refuses a carousel left under its minimum, and the settle gives the page back.
    if (to - from < repeatUnderSeconds) return []
    shown.push({ startSeconds: from, endSeconds: to })
    const window = { startSeconds: slot.clip.window.startSeconds + (from - slot.at.startSeconds), endSeconds: slot.clip.window.endSeconds - (slot.at.endSeconds - to) }
    return [{ ...slot, clip: { ...slot.clip, window } }]
  })
  return trimmed.map((slot, k) => ({
    ...template,
    role: k === 0 ? 'cover' : 'inside',
    kind: 'video',
    headline: slot.moment.headline,
    body: slot.moment.body,
    clipMoment: slot.moment.shows,
    clip: slot.clip,
    moreClips: [],
    alternates: [],
    useClipOfPage: undefined,
  }))
}

export async function huntTalk(p: {
  service: SupabaseClient
  row: { id: string; client_workspace_id: string; requested_by: string }
  request: StyledRequest
  ctx: WatchContext
  costRefs: ReelCostRef[]
  fresh: StyledClip[]
  timeLeft: () => number
  hooks: TalkHuntHooks
  deps?: { pick?: typeof pickTalkMoments; transcript?: typeof readYouTubeTranscript; section?: typeof downloadYouTubeSection; oembed?: typeof youtubeOEmbed; cutSlide?: typeof cutTalkSlide; cutTogether?: typeof cutTalkSlidesTogether; sandbox?: boolean }
}): Promise<void> {
  const { service, row, ctx, costRefs, fresh, timeLeft, hooks } = p
  let request = p.request
  const m = request.moments!
  let found: Talk | undefined = m.talk

  // 1. The moments, from the transcript (once).
  if (!found) {
    const info = await (p.deps?.oembed ?? youtubeOEmbed)(m.url).catch(() => null)
    if (!info?.handle) return hooks.fail('The YouTube video\'s channel could not be named, so it cannot be credited.', request)
    const account = info.handle
    // A YouTube channel is blocked by its handle on any platform (the never-repost list has no YouTube of its own).
    if ((['instagram', 'tiktok', 'x', 'youtube'] as const).some((pl) => ctx.blocked.has(neverRepostKey(pl, account)))) return hooks.fail(`${account} is on your never-repost list.`, request)
    // Room for a second read in the video's own language (a dubbed video lists other languages first).
    const transcript = await (p.deps?.transcript ?? readYouTubeTranscript)(m.url, { waitMs: Math.min(2 * YOUTUBE_TRANSCRIPT_WAIT_MS.max, timeLeft() - 150_000), sink: ctx.sink })
    if (!transcript.ok) return hooks.fail(`The video's moments could not be found: ${transcript.failed.reason}`, request)
    const seconds = transcriptSeconds(transcript.lines)
    const what = m.highlight?.trailer ? 'a trailer' : m.highlight ? 'a highlight reel' : 'a carousel'
    if (seconds > YOUTUBE_CAROUSEL_MAX_SECONDS) return hooks.fail(`The video runs about ${hoursOf(seconds)}; ${what} can be cut from a YouTube video of up to 3 hours.`, request)
    const picked = await (p.deps?.pick ?? pickTalkMoments)({
      service, workspaceId: row.client_workspace_id, actorUserId: row.requested_by, lines: transcript.lines, slides: m.slides,
      title: `${info.title} (${account})`, ...(m.focus ? { focus: m.focus } : {}), ...(m.askedIn ? { askedIn: m.askedIn } : {}), avoid: ctx.brief.offLimits, costRefs, timeLeft,
      ...(m.highlight ? { highlight: { maxSeconds: m.highlight.maxSeconds, ...(m.highlight.trailer ? { trailer: true } : {}) } } : {}),
    })
    if ('failed' in picked) return hooks.fail(`The video could not be cut into ${m.highlight ? 'highlights' : 'slides'}: ${picked.failed}.`, request)
    // One short of the slides asked (the re-ask accepts it): a spare fills the gap; too few even with the
    // spares fails here, before any part is paid for (review of #1750). A highlight reel keeps only the
    // moments that fit its time: its spares stand in for failed parts only.
    const fill = m.highlight ? [] : picked.spares.slice(0, Math.max(0, m.slides - picked.moments.length))
    const spares = picked.spares.slice(fill.length)
    if (picked.moments.length + fill.length < neededOf(m)) {
      return hooks.fail(`The video could not be cut into ${m.highlight ? 'highlights' : 'slides'}: only ${picked.moments.length + fill.length} usable moments were found in its transcript.`, request)
    }
    found = { title: info.title, account, seconds, slides: [...picked.moments, ...fill].map((moment) => ({ moment })), spares, ...(picked.words ? { words: picked.words } : {}) }
    console.info('[styled-talk] moments picked', { reelId: row.id, seconds, slides: found.slides.length, spares: found.spares.length, timeLeftMs: timeLeft() })
  }
  let talk: Talk = found

  // 2. Each slide's own part, a few side by side, while the slot has time; a failed one takes a spare.
  const workDir = await mkdtemp(join(tmpdir(), `styled-talk-${row.id.slice(0, 8)}-`))
  ctx.workDirs.push(workDir)
  const deadline = Date.now() + timeLeft()
  const cut = p.deps?.cutSlide ?? cutTalkSlide
  const together = p.deps?.cutTogether ?? cutTalkSlidesTogether
  // R4 — all at once in a Sandbox while it can start; a Sandbox that cannot falls back to two at a time.
  let useSandbox = (p.deps?.sandbox ?? talkSandboxEnabled()) && !talk.noSandbox
  // Slides that ran out of time in this slot: not started again in it.
  const retryLater = new Set<number>()
  for (;;) {
    const spared: { slides: Slot[]; spares: TalkMoment[] } = useSpares(talk.slides, talk.spares)
    talk = { ...talk, ...spared }
    const pending = talk.slides.map((slot, i) => ({ slot, i })).filter(({ slot, i }) => !slot.clip && !slot.failed && !retryLater.has(i))
    // Nothing more is paid for once the carousel can no longer be made (staging, 16 Oct: every part of a
    // 4K interview ran out of time at 25–60¢ each, and the hunt kept downloading).
    if (!pending.length || timeLeft() < TALK_SLIDE_NEEDS_MS || !stillPossible(talk, m.slides, neededOf(m))) break
    // Several slides left but not a whole slot for the all-at-once cut: the next slot does them all at once,
    // rather than this one cutting two at a time (staging, 16 Oct: the storyboard left 370 s, two-at-a-time
    // took 6 minutes for 4 slides, and the Sandbox then cut the last 3 in 3 minutes; 11 minutes in all).
    if (useSandbox && pending.length > 1 && timeLeft() < TALK_TOGETHER_NEEDS_MS) break
    const all = useSandbox && pending.length > 1 && timeLeft() >= TALK_TOGETHER_NEEDS_MS
    const batch = all ? pending : pending.slice(0, TALK_SLIDES_AT_ONCE)
    const done = all
      ? await together({ service, row, ctx, costRefs, timeLeft, deadline, workDir, url: m.url, account: talk.account, title: talk.title, ...(m.highlight ? { highlight: true } : {}), ...(m.highlight?.trailer ? { trailer: true } : {}) }, batch.map(({ slot, i }) => ({ moment: slot.moment, index: i })))
      : await Promise.all(batch.map(({ slot, i }) => cut({
      service, row, ctx, costRefs, timeLeft, deadline, workDir, url: m.url, account: talk.account, title: talk.title, moment: slot.moment, index: i, section: p.deps?.section,
      ...(m.highlight ? { highlight: true } : {}),
      ...(m.highlight?.trailer ? { trailer: true } : {}),
    }).catch((error: unknown) => ({ failed: error instanceof Error ? error.message : 'it could not be cut' }))))
    if ('unavailable' in done) {
      // The Sandbox did not start: nothing was failed; this slot carries on two at a time.
      console.warn('[styled-talk] the Sandbox did not start; cutting two at a time', { reelId: row.id })
      useSandbox = false
      // Kept for the next slots (saved with the request): they do not try it again.
      talk = { ...talk, noSandbox: true }
      continue
    }
    const slides: Slot[] = [...talk.slides]
    for (const [k, { slot, i }] of batch.entries()) {
      const result = done[k]
      if ('clip' in result) {
        fresh.push(result.clip)
        slides[i] = { ...slot, clip: result.clip, failed: undefined, ...('at' in result && result.at ? { at: result.at } : {}) }
      } else if (outOfTime(result.failed) && (slot.attempts ?? 0) < TALK_RETRIES) {
        // Out of time, not a failed download: left for a later slot (its tries counted, so it ends).
        console.warn('[styled-talk] a slide ran out of time; tried again later', { reelId: row.id, slide: i, reason: result.failed, attempts: (slot.attempts ?? 0) + 1 })
        slides[i] = { ...slot, attempts: (slot.attempts ?? 0) + 1 }
        retryLater.add(i)
      } else {
        console.warn('[styled-talk] a slide could not be cut', { reelId: row.id, slide: i, at: slot.moment.startSeconds, reason: result.failed })
        slides[i] = { ...slot, failed: result.failed }
      }
    }
    talk = { ...talk, slides }
  }
  talk = { ...talk, ...useSpares(talk.slides, talk.spares) }
  request = { ...request, moments: { ...m, talk } }

  // Slides still to cut: the next slot carries on (unless the carousel can no longer be made).
  if (talk.slides.some((slot) => !slot.clip && !slot.failed) && stillPossible(talk, m.slides, neededOf(m))) {
    await hooks.save(request)
    return
  }

  // 3. Every slide has its clip or has failed.
  const made = talk.slides.filter((slot) => slot.clip)
  const needed = neededOf(m)
  if (made.length < needed || !stillPossible(talk, m.slides, needed)) {
    const why = [...new Set(talk.slides.flatMap((slot) => (slot.failed ? [slot.failed] : [])))].slice(0, 2).join(' ')
    return hooks.fail(`Only ${made.length} of the ${m.highlight ? talk.slides.length : m.slides} moments could be cut from the YouTube video (at least ${needed} are needed). ${why}`.trim(), request)
  }
  if (m.highlight) {
    // A reply with no words of its own: the video's title is the headline.
    const page = talkHighlightPage(request.plan.pages[0], talk.slides, { headline: talk.words?.headline || talk.title.slice(0, 60), body: talk.words?.body ?? '' }, highlightShape(m.highlight))
    if (!page) return hooks.fail(`Only ${made.length} different moments could be cut from the YouTube video (at least ${needed} are needed): the others showed the same part of the video again.`, request)
    await hooks.finish({ ...request, plan: { ...request.plan, pages: [page] } })
    return
  }
  const pages = talkPages(request.plan.pages[0], talk.slides)
  // ENG-1440 — slides that repeated another's seconds are gone: never a carousel under its minimum.
  if (pages.length < needed) {
    return hooks.fail(`Only ${pages.length} different moments of the ${m.slides} could be cut from the YouTube video (at least ${needed} are needed): the others showed the same part of the video again.`, request)
  }
  await hooks.finish({ ...request, plan: { ...request.plan, pages } })
}

/** One slide: its part downloaded, placed on its quote and clean edges, kept and framed. */
export async function cutTalkSlide(p: {
  service: SupabaseClient
  row: { id: string; client_workspace_id: string; requested_by: string }
  ctx: WatchContext
  costRefs: ReelCostRef[]
  timeLeft: () => number
  deadline: number
  workDir: string
  url: string
  account: string
  title: string
  moment: TalkMoment
  index: number
  section?: typeof downloadYouTubeSection
  /** ENG-1341 — a highlight reel's moment: placed within its pick's room, not a carousel slide's 60 s. */
  highlight?: boolean
  /** ENG-1835 — a trailer's cut: 2 s at least, run on 0.5 s at most (it need not finish its sentence). */
  trailer?: boolean
}): Promise<{ clip: StyledClip; at: { startSeconds: number; endSeconds: number } } | { failed: string }> {
  const slideDir = await mkdtemp(join(p.workDir, `slide-${p.index}-`))
  // Its files go as soon as it is stored or failed: a slot's slides would otherwise fill the function's
  // small temp disk (a 4K part, its 1080p copy and the kept copy each; review of #1750).
  try {
    return await cutInto(p, slideDir)
  } finally {
    await rm(slideDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function cutInto(p: Parameters<typeof cutTalkSlide>[0], slideDir: string): Promise<{ clip: StyledClip; at: { startSeconds: number; endSeconds: number } } | { failed: string }> {
  const { service, row, ctx, costRefs, timeLeft, moment, index } = p
  const path = join(slideDir, 'part.mp4')
  const shrinkBy = p.deadline - AFTER_DOWNLOAD_MS
  // One 4K copy shrunk at a time on this server (the render slot), each with the time left when its turn comes.
  const shrink = (file: string, _timeoutMs: number, options: { force?: boolean } = {}) => withRenderSlot(Math.max(0, shrinkBy - Date.now() - 30_000), async () => {
    const room = shrinkBy - Date.now()
    return room < 30_000 ? { ok: false as const, reason: 'there was no time left to convert it' } : shrinkSection(file, Math.min(150_000, room), options)
  })
  const got = await (p.section ?? downloadYouTubeSection)(p.url, moment, { destPath: path, maxBytes: MAX_SOURCE_VIDEO_BYTES, deadline: shrinkBy, sink: ctx.sink, deps: { shrink } })
  if (got.runId) costRefs.push(apifyRef(got))
  if (!got.ok) return { failed: plainReason(got.reason) }
  return finishSlide(p, slideDir, path)
}

/**
 * ENG-1442 — the rows (fractions of the height) of the captions a slide's framing check saw; more than
 * four become the one band holding them all (a slide keeps at most four). PURE.
 */
export function captionRows(captions: ReadonlyArray<{ y: number; height: number }>, height: number): Array<{ top: number; bottom: number }> {
  const rows = captions.map((r) => ({ top: r.y / height, bottom: (r.y + r.height) / height })).filter((r) => r.bottom > r.top)
  return rows.length > 4 ? [{ top: Math.min(...rows.map((r) => r.top)), bottom: Math.max(...rows.map((r) => r.bottom)) }] : rows
}

/**
 * A slide whose part is on disk at `path` (≤1080p): placed on its quote and clean edges by its words,
 * kept and framed. Shared by the one-at-a-time cut and the Sandbox's (R4).
 */
export async function finishSlide(p: Parameters<typeof cutTalkSlide>[0], slideDir: string, path: string): Promise<{ clip: StyledClip; at: { startSeconds: number; endSeconds: number } } | { failed: string }> {
  const { service, row, ctx, costRefs, timeLeft, moment, index } = p
  const probed = await probeMedia(path).catch(() => null)
  if (!probed?.durationSeconds || !probed.width || !probed.height || probed.hasAudio === false) return { failed: 'Its part came back with no usable video or sound.' }
  const fileSeconds = probed.durationSeconds
  const { width, height } = probed

  // Its words with their true times: the quote's place in the file, and the sentence edges (ENG-1317).
  const { transcribeReelWindow } = await import('./reel-subtitles')
  const heard = timeLeft() > 45_000
    ? await transcribeReelWindow(service, {
      clipPath: path, startSeconds: 0, durationSeconds: fileSeconds, workDir: slideDir,
      workspaceId: row.client_workspace_id, ownerUserId: row.requested_by, planItemId: null,
      externalId: `${row.id}:talk-${index}-${Math.round(moment.startSeconds)}`, budgetMs: Math.min(30_000, timeLeft() - 30_000),
    }).catch(() => null)
    : null
  if (heard) costRefs.push(...heard.costs)
  const words = heard?.ok ? heard.words : []
  // ENG-1341 — a highlight reel's moment runs on at most 2 s past its pick (the room its pick left), so
  // the joined reel stays inside its limit; a carousel slide may run to Instagram's 60 s.
  const limits = p.highlight
    ? p.trailer
      ? { min: TRAILER.momentMinSeconds, max: moment.endSeconds - moment.startSeconds + TRAILER.edgeSeconds }
      : { min: TALK_HIGHLIGHT_MIN_SECONDS, max: moment.endSeconds - moment.startSeconds + HIGHLIGHT_EDGE_SECONDS }
    : { min: index === 0 ? TALK_MOMENT_SECONDS.cover.min : TALK_MOMENT_SECONDS.slide.min, max: 60 }
  const breaks = words.length ? clipBreaks(words, []) : null
  const window = placeTalkMoment(moment, sectionStartSeconds(moment), fileSeconds, words, limits,
    breaks ? (w) => cleanWindow(w, breaks, { duration: fileSeconds, min: limits.min, max: limits.max }) : undefined)

  // Kept (a copy cut to its window when the part is too large to store whole).
  const keepName = `styled-talk-${row.id}-${randomUUID()}`
  const keeping = await keepSource(service, row.requested_by, keepName, path, {
    durationSeconds: fileSeconds,
    window,
    budgetMs: () => timeLeft() - 25_000,
    onCompute: async (seconds) => {
      costRefs.push(await recordComposeCost(service, { workspaceId: row.client_workspace_id, ownerUserId: row.requested_by, externalId: keepName, seconds, planItemId: null, taskId: ctx.sink.taskId ?? null }))
    },
  })
  if (!keeping.kept) return { failed: keeping.why === 'too_large' ? 'Its part is too large to store.' : 'Its part could not be kept.' }
  const kept = keeping.cut
    ? { startSeconds: Math.max(0, window.startSeconds - keeping.cut.fromSeconds), endSeconds: Math.min(keeping.cut.seconds, window.endSeconds - keeping.cut.fromSeconds) }
    : window

  // ENG-1322 — framed for what is on screen in this moment; no time left: the whole frame.
  const area: CleanArea | null = timeLeft() > 30_000
    ? await findCleanArea({ service, workspaceId: row.client_workspace_id, actorUserId: row.requested_by, videoPath: keeping.path, workDir: slideDir, width, height, window: kept, costRefs, account: p.account, timeoutMs: Math.min(20_000, timeLeft() - 15_000), retries: 0 }).catch(() => null)
    : null
  const frame = area ?? wholeFrame(width, height)
  const share = (r: { x: number; y: number; width: number; height: number }) => ({ x: r.x / width, y: r.y / height, width: r.width / width, height: r.height / height })
  // Where it is in the video (for no two slides sharing seconds).
  const offset = sectionStartSeconds(moment)
  return {
    at: { startSeconds: offset + window.startSeconds, endSeconds: offset + window.endSeconds },
    clip: {
      postUrl: p.url,
      platform: 'youtube',
      account: p.account,
      caption: p.title,
      storagePath: keeping.kept.source_storage_path,
      storageProvider: keeping.kept.source_storage_provider,
      ...(keeping.kept.source_video_url ? { storageUrl: keeping.kept.source_video_url } : {}),
      width,
      height,
      hasAudio: true,
      window: kept,
      clean: share(frame.clean),
      focus: { x: frame.focus.x / width, y: frame.focus.y / height },
      croppedAround: frame.clutter,
      content: share(frame.content),
      ...(frame.patches.length ? { patches: frame.patches.map(share) } : {}),
      // ENG-1442 — captions burned in that the framing check saw: ours stay off this slide, clear of the fade.
      ...(frame.captions?.length ? { ownSubtitles: true, ownSubtitleRows: captionRows(frame.captions, height) } : {}),
      shows: moment.shows,
      fitScore: 0,
      // The operator chose this video: a news clip as any pasted one, its channel credited.
      sourceKind: 'news',
      sensitive: false,
    },
  }
}

type CutCommon = Omit<Parameters<typeof cutTalkSlide>[0], 'moment' | 'index' | 'section'>
type SlideCut = Awaited<ReturnType<typeof cutTalkSlide>>

/**
 * ENG-1333 R4 — every slide's part made side by side by the section downloader, then all shrunk at once
 * in one Vercel Sandbox, then each slide placed, kept and framed (side by side: light work). Results in
 * the order given; `unavailable` when the Sandbox could not start (nothing is failed for it).
 */
export async function cutTalkSlidesTogether(
  p: CutCommon,
  items: ReadonlyArray<{ moment: TalkMoment; index: number }>,
  deps?: { runSection?: typeof runYouTubeSection; open?: (options: { deadline: number }) => Promise<TalkSandbox | null> },
): Promise<SlideCut[] | { unavailable: true }> {
  const { ctx, costRefs } = p
  const shrinkBy = p.deadline - AFTER_DOWNLOAD_MS
  // The Sandbox is opened and set up FIRST: one that cannot start costs no part (review of #1764).
  const sandbox = await (deps?.open ?? openTalkSandbox)({ deadline: shrinkBy })
  if (!sandbox) return { unavailable: true }
  const dir = await mkdtemp(join(p.workDir, 'together-'))
  try {
    // The parts' runs leave the Sandbox its share of the slot (fetch, shrink, bring back).
    const runs = await Promise.all(items.map(({ moment }) => (deps?.runSection ?? runYouTubeSection)(p.url, moment, { deadline: shrinkBy - 120_000, waitMs: TOGETHER_RUN_WAIT_MS, sink: ctx.sink })
      .catch((error: unknown) => ({ ok: false as const, code: 'vendor_error' as const, reason: (error as Error).message }))))
    for (const run of runs) if ('runId' in run && run.runId) costRefs.push(apifyRef(run))
    const parts = runs.flatMap((run, k) => (run.ok ? [{ key: String(k), fileUrl: run.fileUrl }] : []))
    const shrunk = await sandbox.shrink(parts, { destDir: dir })
    // Finished three at a time: each is light (words, keep, framing) but the worker's disk and CPU are small.
    const results: SlideCut[] = new Array(items.length)
    const queue = items.map((item, k) => ({ ...item, k }))
    const finishNext = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { moment, index, k } = next
        const run = runs[k]
        if (!run.ok) { results[k] = { failed: plainReason(run.reason) }; continue }
        const got = shrunk.get(String(k))
        const cutOff = () => console.warn('[styled-talk] the downloader\'s copy came back cut off; asked for again later', { reelId: p.row.id, slide: index, runId: run.runId })
        if (!got?.ok) {
          if (got?.reason === CUT_OFF_REASON) cutOff()
          results[k] = { failed: `Its moment could not be used: ${got?.reason ?? 'it was not converted'}.` }
          continue
        }
        const slideDir = await mkdtemp(join(p.workDir, `slide-${index}-`))
        try {
          const probed = await probeMedia(got.path).catch(() => null)
          // YouTube's fallback copy (360p): tried again in a later slot, as the one-at-a-time cut does.
          if (probed?.width && probed.height && Math.min(probed.width, probed.height) < 720) { results[k] = { failed: `Its moment could not be used: only a low-quality copy came back (${Math.min(probed.width, probed.height)}p).` }; continue }
          // ENG-1381 (production, 18 Oct) — a stored copy whose sound stops after one packet converts to a
          // picture with no sound: cut off too, asked for again (the one-at-a-time cut retries it as well).
          if (probed && probed.width && probed.hasAudio === false) { cutOff(); results[k] = { failed: `Its moment could not be used: ${CUT_OFF_REASON} (no sound).` }; continue }
          results[k] = await finishSlide({ ...p, moment, index }, slideDir, got.path)
        } catch (error) {
          results[k] = { failed: (error as Error).message || 'it could not be cut' }
        } finally {
          await rm(slideDir, { recursive: true, force: true }).catch(() => undefined)
          await rm(got.path, { force: true }).catch(() => undefined)
        }
      }
    }
    await Promise.all([finishNext(), finishNext(), finishNext()])
    return results
  } finally {
    await sandbox.stop()
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
