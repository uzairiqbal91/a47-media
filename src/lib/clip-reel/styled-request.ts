/**
 * ENG-1269 (V5) — a style-matched video asked for in chat (ENG-1264), as it lives in the chat reel
 * row's `styled` column (migration 20261013_02): what was asked, the hold on the client's usage, and
 * the PLAN a person approves before anything is made — one entry per page: its words, its story's
 * own sources, and the clip chosen for it with two alternates. Pure and client-safe (the review card
 * reads it).
 */
import { z } from 'zod'

import { STYLED_VIDEO_MAX_VIDEO_PAGES } from '@/lib/usage/prices'
import { reelLayoutPartsSchema } from './reel-layout-parts'

export const STYLED_FORMATS = ['reel', 'carousel'] as const
/** A carousel's story pages (the cover and an end card come on top; Instagram holds 10 items). */
export const STYLED_MAX_STORIES = 8
/** How long a plan waits for a person before it expires (and is refunded). */
export const STYLED_PLAN_TTL_MS = 24 * 60 * 60 * 1000

const sourceSchema = z.object({
  url: z.string(),
  title: z.string().default(''),
  source_name: z.string().default(''),
  published_date: z.string().optional(),
})
export type StyledSource = z.infer<typeof sourceSchema>

const fraction = z.number().min(0).max(1)
/** As fractions of the frame: a kept copy may be shrunk (ENG-1230), so pixels would not survive it. */
const rectSchema = z.object({ x: fraction, y: fraction, width: fraction, height: fraction })

/** A clip chosen for a page: where it is kept, the part used, the clean area to crop from, and who made it. */
/** ENG-1326 — a moment of a long YouTube video, picked from its transcript (video seconds). */
const talkMomentSchema = z.object({
  startSeconds: z.number(),
  endSeconds: z.number(),
  quote: z.string(),
  headline: z.string(),
  body: z.string(),
  shows: z.string(),
})

export const styledClipSchema = z.object({
  postUrl: z.string(),
  platform: z.string(),
  /** The creator as the caption credits them ("FORMULA 1", "@evolving.ai"). */
  account: z.string(),
  caption: z.string().default(''),
  storagePath: z.string(),
  storageProvider: z.string(),
  /** The kept copy's address: how a non-Supabase store is read back. */
  storageUrl: z.string().optional(),
  width: z.number(),
  height: z.number(),
  hasAudio: z.boolean().default(true),
  window: z.object({ startSeconds: z.number(), endSeconds: z.number() }),
  /** The part of the frame with no burned-in captions, logos, score bugs or timing towers (fractions). */
  clean: rectSchema,
  /** Where the subject is (fractions): the crop centres on it. */
  focus: z.object({ x: fraction, y: fraction }),
  /** What was cropped around ("timing tower, left"), for the plan card. */
  croppedAround: z.array(z.string()).default([]),
  /** ENG-1322 — everything that matters in the picture (fractions): never cut; absent on older plans. */
  content: rectSchema.optional(),
  /** ENG-1322 — clutter inside what matters, blurred where it is (fractions). */
  patches: z.array(rectSchema).max(8).optional(),
  /** What the clip shows, in one line, for the plan card. */
  shows: z.string().default(''),
  /** ENG-1617 — where the clip came from when a clean copy replaced a cluttered one, for the plan card. */
  sourceNote: z.string().max(300).optional(),
  /**
   * ENG-1617 — the post the clip was found or pasted as, when a clean copy replaced it (`postUrl` is
   * then whom the clip credits): the clip is known by both links.
   */
  picked: z.object({ postUrl: z.string(), platform: z.string(), account: z.string() }).optional(),
  fitScore: z.number().default(0),
  /** official: the subject's own account; news: a news outlet; fan: anyone else (a person decides). */
  sourceKind: z.enum(['official', 'news', 'fan']).default('news'),
  sensitive: z.boolean().default(false),
  /** ENG-1294 — the clip shows its own subtitles in its window: ours are switched off for it. */
  ownSubtitles: z.boolean().optional(),
  /** ENG-1504 — its words are a song's lyrics: no subtitles on it. */
  sung: z.boolean().optional(),
  /** ENG-1337 — where those subtitles sit (fractions of the height), when the watch said: kept clear of a page's dark fade. */
  ownSubtitleRows: z.array(z.object({ top: fraction, bottom: fraction })).max(4).optional(),
  /** A company's own promo the operator pasted: used, but a person checks it (Andre, 14 Oct). */
  promo: z.boolean().optional(),
  /** ENG-1294 — a pasted clip shows its own graphics, kept: a person checks it (Andre, 14 Oct). */
  graphics: z.boolean().optional(),
  /** The brand's off-limits topic a pasted clip touches: made, a person checks it (Andre, 15 Oct). */
  offLimits: z.string().max(120).optional(),
  /** Seconds since the clip was posted, when known — a "this week" story needs a recent clip. */
  postedAt: z.string().optional(),
  /**
   * ENG-1317 — the clean places inside the window the clip may end early (sentence ends, scene changes
   * in a quiet stretch; the video's own seconds): where a reel sharing its time limit cuts it.
   */
  cleanEnds: z.array(z.number()).max(400).optional(),
  /**
   * The rows of the frame where the clip shows its own words (a name banner, a lower third, a ticker;
   * fractions, from the watch's keep_clear): our subtitles stay off them (Andre, 15 Oct).
   */
  textBands: z.array(z.object({
    top: fraction,
    bottom: fraction,
    /** ENG-1338 — the clip's own words shown only for a while (a headline card): the video's seconds. */
    from: z.number().nullable().optional(),
    to: z.number().nullable().optional(),
  })).max(16).optional(),
})
export type StyledClip = z.infer<typeof styledClipSchema>

/** A clip found but not yet watched: swapped in on the plan card, it is watched then (V7). */
export const styledAlternateSchema = z.object({ postUrl: z.string(), platform: z.string(), account: z.string(), caption: z.string().default('') })
export type StyledAlternate = z.infer<typeof styledAlternateSchema>

/** ENG-1279 — a photo checked against its page's story, picked when the plan is made. */
export const styledPhotoSchema = z.object({
  url: z.string(),
  sourceUrl: z.string(),
  sourceName: z.string().optional(),
  /** What the photo shows, in the checker's words (shown on the plan card). */
  shows: z.string().default(''),
})
export type StyledPhoto = z.infer<typeof styledPhotoSchema>

export const styledPageSchema = z.object({
  role: z.enum(['cover', 'inside', 'end', 'reel']),
  /** The story this page tells (none for an end card). */
  story: z.string().optional(),
  /** The `news` row its research made: its sources and excerpts are what the claim check reads (V6). */
  newsId: z.string().optional(),
  /**
   * ENG-1339 — what the page's clip is searched for and judged against: the story research found,
   * fixed when the plan is written (the headline can be edited on the plan card; this cannot).
   */
  searchFor: z.string().optional(),
  sources: z.array(sourceSchema).default([]),
  headline: z.string().default(''),
  body: z.string().default(''),
  dek: z.string().optional(),
  stat: z.string().optional(),
  kicker: z.string().optional(),
  /** A phrase of the headline to draw in the highlight colour. */
  highlight: z.string().optional(),
  /** What the page's clip must show ("Verstappen crossing the line"). */
  clipMoment: z.string().default(''),
  kind: z.enum(['video', 'photo', 'text']).default('video'),
  clip: styledClipSchema.optional(),
  /**
   * A reel may join several clips: the first is `clip`, these follow it (a highlight reel's 5 moments: 4
   * more, ENG-1341; ENG-1835 — a trailer's 8 cuts: 7 more, `TRAILER.max - 1`).
   */
  moreClips: z.array(styledClipSchema).max(7).default([]),
  /** The cover shows this page's clip (1-based) rather than a clip of its own. */
  useClipOfPage: z.number().int().min(1).optional(),
  alternates: z.array(styledAlternateSchema).max(4).default([]),
  /** Why the page has no clip yet (shown on the plan card). */
  clipNote: z.string().optional(),
  /** ENG-1282 — a long YouTube video put off to a hunt slot of its own (its moment needs ~100 s). */
  pendingLong: styledAlternateSchema.optional(),
  /** The page's waiting is over (a clip used, or none left waiting): no slot of its own again. */
  longTried: z.boolean().optional(),
  /**
   * The video put off is a short YouTube clip, not a long one (production, 14 Oct: the search took a
   * minute and both YouTube clips found were refused "for no time"; the reel failed). It gets the same
   * one slot of its own, and is watched whole (no moment to cut).
   */
  pendingShort: z.boolean().optional(),
  /**
   * ENG-1600 — the clip put off was refused as too large to keep in a shared slot (staging, 22 Oct: an
   * 85 s full-HD X clip): its own slot is a long one, so its smaller copy has the time it needs.
   */
  pendingLarge: z.boolean().optional(),
  /**
   * The other clips of the page reached too late in the same slot (staging, 14 Oct: a second clip,
   * @yahoofinance, was still refused "no time left"). Watched in the page's own slot, in order; one
   * still reached too late there waits for the next (each such slot watches at least one, so it ends).
   */
  pendingMore: z.array(styledAlternateSchema.extend({ long: z.boolean().optional() })).max(3).optional(),
  /** ENG-1279 — the checked photo of a photo page (a cover's is its first story's; a reel's is its top picture). */
  photo: styledPhotoSchema.optional(),
  /** Why no photo passed the check: the page is drawn as text. */
  photoNote: z.string().optional(),
  /**
   * ENG-1601 — what its research could not confirm (the writer's note, and any hedge taken out of the
   * body), for the person approving the plan. Never drawn on the video and never in its caption.
   */
  reviewNote: z.string().optional(),
  /** An alternate a person picked on the plan card, waiting to be watched (V7). */
  swapTo: styledAlternateSchema.optional(),
  /** Why the alternate a person picked was not used (the page kept what it had). */
  swapNote: z.string().optional(),
  /** A person may have to tick these before approving (V7). */
  flags: z.object({ sensitive: z.boolean().default(false), fanUpload: z.boolean().default(false) }).default({ sensitive: false, fanUpload: false }),
})
export type StyledPage = z.infer<typeof styledPageSchema>

/** A page made (V6): its finished media, kept so a later slot carries on where this one stopped. */
export const styledMadePageSchema = z.object({
  index: z.number().int().min(0),
  kind: z.enum(['video', 'photo', 'text']),
  url: z.string(),
  storagePath: z.string(),
  storageProvider: z.string(),
  seconds: z.number().optional(),
  /** A video page's poster frame (JPEG). */
  posterUrl: z.string().optional(),
  /** ENG-1936 step 3 — where in the video that poster frame is (seconds), when it was chosen, not blind. */
  posterSeconds: z.number().min(0).optional(),
  /** What the renderer could not draw as asked (a smaller headline, an italic it cannot draw). */
  warnings: z.array(z.string()).default([]),
  /** ENG-1625 — the line of context went on this page (under the headline, where the style had room). */
  contextShown: z.boolean().optional(),
  /** ENG-1664 — words shortened to fit the style's space: the page shows (and the piece says) these. */
  words: z.object({ headline: z.string().optional(), body: z.string().optional() }).optional(),
})
export type StyledMadePage = z.infer<typeof styledMadePageSchema>

const planSchema = z.object({
  status: z.enum(['researching', 'hunting', 'ready', 'approved', 'expired', 'rejected']),
  pages: z.array(styledPageSchema).default([]),
  /** Stories left out, and why (no dated source, nothing fit the brand…). */
  dropped: z.array(z.object({ story: z.string(), reason: z.string() })).default([]),
  readyAt: z.string().optional(),
})

/** ENG-1297 — how many slides a one-video carousel may have (Andre, 14 Oct: 6–8 asked; 2–8 allowed). */
export const STYLED_MOMENT_SLIDES = { min: 2, max: 8 } as const

export const styledRequestSchema = z.object({
  version: z.literal(1),
  format: z.enum(STYLED_FORMATS),
  /** The stories, one sentence each; a reel has one. Empty when the request is a brief to pick stories for. */
  stories: z.array(z.string()).max(STYLED_MAX_STORIES).default([]),
  /** A vague ask ("the top 5 tech stories this week"): the planner picks `storyCount` dated stories for it. */
  brief: z.string().optional(),
  storyCount: z.number().int().min(1).max(STYLED_MAX_STORIES).optional(),
  /** Video links the operator pasted in their own message: their clips, never searched for. */
  pastedUrls: z.array(z.string()).default([]),
  /**
   * The operator asked for a video ABOUT this post ("a video carousel about this <link>"): it is the
   * story. Researched with the post pinned as its source (never a search for a paraphrase of it).
   */
  storyLink: z.string().optional(),
  /**
   * Andre, 15 Oct — "find that 2-hour Garry Tan talk at Y Combinator and make a highlight reel": a
   * particular existing video, described. Searched on YouTube, X and TikTok at any date and shown in
   * the plan to confirm; no news research (the video is the story and its source).
   */
  findVideo: z.string().max(300).optional(),
  /**
   * ENG-1599 — a reel of the operator's pasted video whose OWN topic ("a reel about <story> with this clip")
   * found nothing dated: made from that video and posted as their own footage (Andre, 23 Oct). Its words
   * are written from the clip only (`foundVideoStory`): the topic is never stated as news or fact.
   */
  topicUnresearched: z.boolean().optional(),
  /**
   * ENG-1341 — `pastedUrls` holds a video found by search, not one the operator pasted (a highlight reel
   * of a found long X video goes on as ENG-1382's one moment): never classed as their own footage.
   */
  foundUrl: z.string().optional(),
  /**
   * ENG-1297 (Andre, 14 Oct) — a carousel of `slides` slides from ONE video: every slide a different
   * moment of it, in story order (the cover is the hook), no end card. The video is watched and kept
   * once (`base`, the whole file); one storyboard call then picks the moments and writes the slides.
   */
  moments: z.object({
    url: z.string(),
    slides: z.number().int().min(STYLED_MOMENT_SLIDES.min).max(STYLED_MOMENT_SLIDES.max),
    /** ENG-1665 — who posted `url`, when the link does not name them (an Instagram `/p/` post). */
    account: z.string().optional(),
    /**
     * ENG-1665 — the creator the slides credit when it is not whoever posted `url`: a morning clip's
     * clean copy credits its ORIGINAL creator, as the morning reel does (ENG-1617).
     */
    credit: z.object({ postUrl: z.string(), account: z.string(), platform: z.string() }).optional(),
    /** The post's own words, when it could be read (X, Threads): context for the storyboard. */
    postText: z.string().optional(),
    /** The whole video, watched and kept: every slide's clip is this file with its own window. */
    base: styledClipSchema.optional(),
    /** Where and when the video shows its own subtitles (ours are left off those slides). */
    subtitles: z.array(z.object({ from_seconds: z.number().nullable(), to_seconds: z.number().nullable(), top: z.number().optional(), bottom: z.number().optional() })).default([]),
    /** The video's length in seconds. */
    seconds: z.number().optional(),
    /** ENG-2464 — the language the watch heard in it ("Malay"): the storyboard writes the slides in it. */
    language: z.string().max(60).optional(),
    /** ENG-1326 — a particular video to FIND (no link): searched for in the plan step; `url` is empty until found. */
    find: z.string().max(300).optional(),
    /** ENG-1330 — the 3-second check found the YouTube video can be cut into parts: not checked again. */
    cutChecked: z.boolean().optional(),
    /** ENG-1326 — what the operator asked the slides to be about, in their words (the storyboard's focus). */
    focus: z.string().max(300).optional(),
    /**
     * ENG-2467 — the operator's OWN chat message (links taken out). `focus` is often the agent's English
     * paraphrase ("A carousel reel from the operator's YouTube video"), so a long video's slides take
     * their language from this instead. Absent (an automation, an older request): the video's language.
     */
    askedIn: z.string().max(300).optional(),
    /**
     * ENG-1341 (Andre, 16 Oct) — not a carousel: a REEL of the video's 3–5 strongest moments, any topic,
     * joined in the order they happen, inside `maxSeconds` (the operator's limit, 60 s at most). The
     * moments are picked as a carousel's slides are (`slides` is the most kept); the plan has one page.
     */
    // ENG-1835 — `trailer`: 6–8 quick cuts, a music bed and sound effects, a "Watch the full episode" card.
    highlight: z.object({ maxSeconds: z.number().int().min(10).max(60), trailer: z.literal(true).optional() }).optional(),
    /**
     * ENG-1326 (Andre, 15 Oct) — a LONG YouTube video (up to 3 hours): its transcript picked the
     * moments; each slide is its own downloaded part of the video. Spares stand in for any that fail.
     */
    talk: z.object({
      title: z.string().default(''),
      account: z.string(),
      seconds: z.number(),
      slides: z.array(z.object({ moment: talkMomentSchema, clip: styledClipSchema.optional(), failed: z.string().optional(), attempts: z.number().int().optional(), at: z.object({ startSeconds: z.number(), endSeconds: z.number() }).optional() })),
      spares: z.array(talkMomentSchema).default([]),
      /** ENG-1341 — a highlight reel's words, written with its moments (a carousel's are each slide's). */
      words: z.object({ headline: z.string(), body: z.string() }).optional(),
      /** ENG-1333 R4 — the Sandbox could not start for this carousel: its later slots cut two at a time. */
      noSandbox: z.boolean().optional(),
    }).optional(),
  }).optional(),
  /**
   * ENG-1303 (Andre, 14 Oct) — the only source left is the company's own post the operator pasted,
   * and the video is about that company: it is the source (a person checks it: flagged on the card).
   */
  ownPostSource: z.boolean().optional(),
  subtitles: z.boolean().default(true),
  /** A style the operator named ("my Evolving style"), resolved by the planner; null = the brand default. */
  styleName: z.string().nullable().default(null),
  /** The kit the plan is drawn in, once resolved: `preset:<id>` or a saved style's id. */
  styleRef: z.string().optional(),
  /**
   * V11 — a link the operator said to copy the look of ("following this reference <link>"): learned
   * into a one-off style for this video. It is a style, never a clip or a story source.
   */
  referenceUrl: z.string().optional(),
  /** ENG-1858 — parts of a reel in another of its template's layouts, asked for in chat. */
  layoutParts: reelLayoutPartsSchema.optional(),
  /** The one-off style learned from it (a chat_reference row, waiting to be saved from the card). */
  referenceStyleId: z.string().optional(),
  /** Why the reference could not be learned: the video is drawn in the brand's style instead. */
  referenceNote: z.string().optional(),
  /** What was held on the client's usage when the tool started; settled down once at the end. */
  hold: z.object({ videoPages: z.number().int(), cents: z.number().int() }),
  plan: planSchema.default({ status: 'researching', pages: [], dropped: [] }),
  /** ENG-1279 — the photo check was given a slot of its own once (never more: no loop). */
  photoSlot: z.boolean().optional(),
  /** The draft styled_video piece showing the plan in the conversation (not the finished video). */
  draftPieceId: z.string().optional(),
  /** The person who approved the plan (never the agent: the approve route needs a signed-in person). */
  approvedBy: z.string().optional(),
  approvedAt: z.string().optional(),
  /** Pages made so far, in any order (V6). */
  made: z.array(styledMadePageSchema).default([]),
  /**
   * V7 — a change to the finished video in progress: pages are made again under new names (`r<n>`),
   * and this is the video as it was, put back whole if the change fails. Cleared when it finishes.
   */
  remakeRev: z.number().int().min(1).optional(),
  restore: z.object({
    plan: planSchema,
    subtitles: z.boolean(),
    made: z.array(styledMadePageSchema),
    reviewStatus: z.string(),
  }).optional(),
})
export type StyledRequest = z.infer<typeof styledRequestSchema>

/** The most video pages a request could end with: the hold. A reel is one; a carousel its stories plus a cover. PURE. */
export function heldVideoPages(format: (typeof STYLED_FORMATS)[number], stories: number, momentSlides?: number): number {
  if (format === 'reel') return 1
  // ENG-1297 — every slide of a one-video carousel is a clip (no end card).
  if (momentSlides) return Math.min(STYLED_VIDEO_MAX_VIDEO_PAGES, momentSlides)
  return Math.min(STYLED_VIDEO_MAX_VIDEO_PAGES, Math.max(1, stories) + 1)
}

/** The video pages a plan ends with (what is finally charged). PURE. */
export function videoPagesOf(pages: readonly Pick<StyledPage, 'kind'>[], format: (typeof STYLED_FORMATS)[number]): number {
  if (format === 'reel') return 1
  return pages.filter((p) => p.kind === 'video').length
}

export function readStyledRequest(value: unknown): StyledRequest | null {
  const parsed = styledRequestSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
