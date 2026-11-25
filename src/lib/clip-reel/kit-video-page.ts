/**
 * ENG-1287 (V12 M1) — one video page of a style (kit), drawn and filled: the page drawn in the brand
 * (renderKitPage), each clip cropped to its clean area around its subject and fitted to the page's
 * video box, the spoken words laid end to end across the clips, and the page composed over the video
 * (composeKitVideo: the still photo, subtitles clear of the page's words). Shared by the chat's
 * style-matched videos and (V12) the morning editorial's: the same look, from one place.
 *
 * The caller fetches the clips, transcribes (it owns the clock and the cost record), names and stores
 * the result. Throws on anything that would leave the page wrong.
 */
import type { ReelBrandColors } from './render-brand-reel-overlay'
import { subtitleCues, subtitleSpans, type SpokenWord } from './reel-subtitles'
import { composeKitVideo, cropForBox, framingForBox, textBandsOnCanvas, type ClipTextBand, type ComposeKitVideoParams, type KitClipSegment } from './compose-kit-page'
import { pixelBox, renderKitPage, scrimDarknessAt, type KitPageText, type PixelBox, type RenderKitPageResult } from './render-kit-page'
import { VIDEO_CANVAS, fullFrameKitPage, type KitPage, type VideoFormat, type VideoKit } from './video-kit'

/** A clip on disk, the part of it the page shows, and where it is clean (source pixels). */
export interface KitVideoClip {
  path: string
  startSeconds: number
  endSeconds: number
  /** The part of the frame clear of someone else's words and marks, in source pixels. */
  clean: { x: number; y: number; width: number; height: number }
  /** What the crop keeps in view, in source pixels. */
  focus: { x: number; y: number }
  /**
   * ENG-1322 — everything that matters in the picture, in source pixels. A box whose crop would cut
   * into it shows the whole clean area on a blurred copy instead. Absent: the crop fills the box.
   */
  content?: { x: number; y: number; width: number; height: number }
  /** ENG-1322 — clutter inside what matters, blurred where it is (source pixels). */
  patches?: Array<{ x: number; y: number; width: number; height: number }>
  hasAudio: boolean
  /** ENG-1294 — the clip shows its own subtitles: ours are never drawn over it. */
  ownSubtitles?: boolean
  /** ENG-1504 — its words are sung (a song's lyrics): no subtitles. */
  sung?: boolean
  /**
   * ENG-1337 — the rows (source pixels) those subtitles sit on: absent when not known (they may be
   * anywhere in the clean area), empty when a crop took them all off.
   */
  ownSubtitleRows?: Array<{ top: number; bottom: number }>
  /**
   * Rows (source pixels) where the clip shows its own words — a name banner, a lower third: our
   * subtitles stay off them; ENG-1338 — with `from`/`to` (this file's seconds), only while they show.
   */
  textBands?: ClipTextBand[]
  /**
   * ENG-1853 — where the main subject is through the clip (this file's seconds; fractions of the
   * frame), smoothed. A crop that fills its box follows it. Absent: the still crop around `focus`.
   */
  track?: Array<{ t: number; x: number; y: number }>
  /** The clip's full frame size (source pixels), for `track`'s fractions. Absent: the clean area's far edges. */
  frame?: { width: number; height: number }
}

/**
 * ENG-1853 — the moving crop's keys for a clip that follows its subject: the crop keeps its size and
 * slides inside the clean area, timed from the segment's start. Null when it does not move. PURE.
 */
export function followKeys(clip: Pick<KitVideoClip, 'track' | 'clean' | 'startSeconds' | 'endSeconds'>, crop: { width: number; height: number }, frame: { width: number; height: number }): Array<{ t: number; x: number; y: number }> | null {
  const track = [...(clip.track ?? [])].sort((a, b) => a.t - b.t)
  if (track.length < 2) return null
  // The subject where the clip starts and ends (between its looks, or the nearest one), then every
  // look in between: a short slice of a long, sparsely looked-at clip still glides, never jumps.
  const at = (t: number) => {
    const after = track.findIndex((p) => p.t >= t)
    if (after <= 0) return after === 0 ? track[0] : track[track.length - 1]
    const [a, b] = [track[after - 1], track[after]]
    const k = (t - a.t) / Math.max(0.001, b.t - a.t)
    return { t, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }
  }
  const points = [{ ...at(clip.startSeconds), t: clip.startSeconds }, ...track.filter((p) => p.t > clip.startSeconds && p.t < clip.endSeconds), { ...at(clip.endSeconds), t: clip.endSeconds }]
  const keys = points.map((p) => {
    const box = cropForBox(clip.clean, { x: p.x * frame.width, y: p.y * frame.height }, crop)
    return { t: Math.round((p.t - clip.startSeconds) * 1000) / 1000, x: box.x, y: box.y }
  })
  return keys.some((k) => k.x !== keys[0].x || k.y !== keys[0].y) ? keys : null
}

export interface KitVideoPageParams {
  page: KitPage
  format: VideoFormat
  colours: { accent: string; ground: string; ink: string }
  text: KitPageText
  logo: Buffer | null
  brandHeadingFont?: string | null
  /** The page's still photo (the A47 News reel's top picture); null: the clip fills the whole page (ENG-1291). */
  still: Buffer | null
  clips: readonly KitVideoClip[]
  /**
   * Subtitles: the kit's look, the brand's colours, and the words heard in each clip (times from its
   * own start). Null, or a clip with no words: no subtitles there.
   */
  subtitles: null | {
    kit: VideoKit['subtitles']
    colours: ReelBrandColors
    wordsFor: (clip: KitVideoClip, index: number) => Promise<readonly SpokenWord[] | null>
  }
  outPath: string
  workDir: string
  /** The encode's time limit, read after the words are heard (the caller's clock has moved by then). */
  timeoutMs: () => number
  /** ENG-1835 — a trailer's music bed, end card and card length (`composeKitVideo`). */
  trailer?: ComposeKitVideoParams['trailer']
  /** How errors name this page ("page 2"). */
  label?: string
  /**
   * ENG-1602 — the page's headline stays off the rows where its clips show their own words (a
   * style-matched video: production, 23 Oct, our cover headline over a clip's own headline card).
   */
  headlineOffClipWords?: boolean
}

/** How dark a page's fade may be over a clip's own subtitles and leave them readable (white stays ≥ 70% bright). */
export const OWN_WORDS_MAX_DARKNESS = 0.3
/** Below this share of the box, the clear part is too thin to hold the picture: the whole box is used. */
const MIN_CLEAR_SHARE = 0.25

/** Row `y` of the canvas (read at its middle) leaves white words readable over the box. PURE. */
function rowReadable(page: KitPage, format: VideoFormat, y: number, mediaBox: PixelBox): boolean {
  return scrimDarknessAt(page, format, y + 0.5, mediaBox) <= OWN_WORDS_MAX_DARKNESS
}

/**
 * ENG-1337 — the tallest run of the video box's rows the page's scrims leave readable (darkness at
 * most `OWN_WORDS_MAX_DARKNESS`), in canvas pixels on even rows. The whole box when nothing covers it,
 * or when what is left is a sliver. PURE.
 */
export function clearPartOfMedia(page: KitPage, format: VideoFormat, mediaBox: PixelBox): PixelBox {
  let best = { top: 0, rows: 0 }
  let run = { top: mediaBox.y, rows: 0 }
  const end = mediaBox.y + mediaBox.height
  for (let y = mediaBox.y; y < end; y++) {
    if (rowReadable(page, format, y, mediaBox)) {
      if (!run.rows) run = { top: y, rows: 0 }
      run.rows += 1
      if (run.rows > best.rows) best = { ...run }
    } else {
      run = { top: y, rows: 0 }
    }
  }
  if (best.rows >= mediaBox.height || best.rows < mediaBox.height * MIN_CLEAR_SHARE) return mediaBox
  const top = Math.ceil(best.top / 2) * 2
  const height = Math.floor((best.top + best.rows - top) / 2) * 2
  return { x: mediaBox.x, y: top, width: mediaBox.width, height }
}

/**
 * ENG-1337 — how a clip goes into the page. A clip's own subtitles are its subtitles here (ours stay
 * off, ENG-1294), so they must be readable: under a cover's dark fade they showed dark grey on black
 * (production, 16 Oct, "Meet VideoClaw"). When they would land under the fade (their rows, or the whole
 * clean area when the rows are not known), the picture goes in the part of the box the fade leaves
 * clear, over a blurred copy that runs on under the fade. Otherwise the clip is framed as before. PURE.
 */
export function ownWordsFraming(clip: KitVideoClip, page: KitPage, format: VideoFormat, mediaBox: PixelBox, clear: PixelBox): Pick<KitClipSegment, 'crop' | 'fit' | 'patches' | 'inner'> {
  const plain = framingForBox(clip, mediaBox)
  if (!clip.ownSubtitles || clear === mediaBox) return plain
  // Known rows (none left: a crop took them off) or, not known, anywhere in the clean area.
  const rows = clip.ownSubtitleRows ?? [{ top: clip.clean.y, bottom: clip.clean.y + clip.clean.height }]
  const onCanvas = textBandsOnCanvas({ ...plain, textBands: rows }, mediaBox)
  const hidden = onCanvas.some((band) => {
    for (let y = Math.floor(band.top); y < band.bottom; y++) if (!rowReadable(page, format, y, mediaBox)) return true
    return false
  })
  if (!hidden) return plain
  // What matters must stay in view, their subtitles included (rows not known: the whole clean area).
  const c = clip.ownSubtitleRows && clip.content ? clip.content : clip.clean
  const top = Math.min(c.y, ...rows.map((r) => r.top))
  const bottom = Math.max(c.y + c.height, ...rows.map((r) => r.bottom))
  const content = { x: c.x, y: Math.max(clip.clean.y, top), width: c.width, height: Math.min(clip.clean.y + clip.clean.height, bottom) - Math.max(clip.clean.y, top) }
  return { ...framingForBox({ ...clip, content }, clear), inner: { x: 0, y: clear.y - mediaBox.y, width: clear.width, height: clear.height } }
}

/**
 * ENG-1602 — the canvas rows where the clips show their own words (`textBands`, and their own
 * subtitles' rows when known) while the page shows them, through each clip's framing in the page's
 * video box. Empty when no clip says where its words are. PURE.
 */
export function clipWordRowsOnPage(page: KitPage, format: VideoFormat, clips: readonly KitVideoClip[]): Array<{ top: number; bottom: number }> {
  if (!page.media) return []
  const mediaBox = pixelBox(page.media.box, VIDEO_CANVAS[format].width, VIDEO_CANVAS[format].height)
  const clear = clips.some((clip) => clip.ownSubtitles) ? clearPartOfMedia(page, format, mediaBox) : mediaBox
  return clips.flatMap((clip) => {
    // A headline card shown only before or after this page's part of the clip is not on it.
    const shown = (clip.textBands ?? []).filter((b) => (b.from == null || b.from < clip.endSeconds) && (b.to == null || b.to > clip.startSeconds))
    const rows = [...shown, ...(clip.ownSubtitles ? clip.ownSubtitleRows ?? [] : [])]
    if (!rows.length) return []
    return textBandsOnCanvas({ ...ownWordsFraming(clip, page, format, mediaBox, clear), textBands: rows }, mediaBox).map(({ top, bottom }) => ({ top, bottom }))
  })
}

/** Draw, fill and compose one video page. Returns its length and the drawing's warnings. */
export async function renderKitVideoPage(params: KitVideoPageParams): Promise<{ seconds: number; warnings: string[]; drawn: RenderKitPageResult; subtitleSpans: Array<{ from: number; to: number }> }> {
  // ENG-1906 — a reel keeps its words where the style puts them (inside Instagram's safe area).
  const page = params.still ? params.page : fullFrameKitPage(params.page, params.format === 'reel' ? { keepWords: true } : {})
  const drawn = await renderKitPage({
    page,
    format: params.format,
    colours: params.colours,
    text: params.text,
    logo: params.logo,
    brandHeadingFont: params.brandHeadingFont ?? undefined,
    ...(params.headlineOffClipWords ? { keepHeadlineOff: clipWordRowsOnPage(page, params.format, params.clips) } : {}),
  })
  if (!drawn.mediaBox) throw new Error(`the style's ${params.label ?? 'page'} has no video box`)
  if (!params.clips.length) throw new Error(`${params.label ?? 'the page'} has no clip to show`)
  const mediaBox = drawn.mediaBox
  // ENG-2347 — with the words left out, so is their shade: the clip is framed as if it were never there. With
  // words, the style's own (larger) shade still decides, so the clip's words stay where they were kept clear of it.
  const framed = drawn.textBoxes.length ? page : { ...page, scrims: drawn.scrims ?? page.scrims }
  const clear = params.clips.some((clip) => clip.ownSubtitles) ? clearPartOfMedia(framed, params.format, mediaBox) : mediaBox
  const segments: KitClipSegment[] = []
  const words: SpokenWord[] = []
  let offset = 0
  for (const [i, clip] of params.clips.entries()) {
    const framing = ownWordsFraming(clip, framed, params.format, mediaBox, clear)
    const frame = clip.frame ?? { width: clip.clean.x + clip.clean.width, height: clip.clean.y + clip.clean.height }
    const follow = framing.fit === 'fill' && !framing.inner ? followKeys(clip, framing.crop, frame) : null
    segments.push({
      ...(follow ? { follow } : {}),
      path: clip.path, startSeconds: clip.startSeconds, endSeconds: clip.endSeconds, ...framing, hasAudio: clip.hasAudio,
      ...(clip.textBands?.length ? { textBands: clip.textBands } : {}),
      ...(page.media?.treatment === 'black_and_white' ? { mono: true } : {}),
    })
    const heard = params.subtitles && !clip.ownSubtitles && !clip.sung ? await params.subtitles.wordsFor(clip, i) : null
    // No speech, or none heard in time: this clip simply has no subtitles.
    if (heard) words.push(...heard.map((w) => ({ ...w, start: w.start + offset, end: w.end + offset })))
    offset += clip.endSeconds - clip.startSeconds
  }
  const { seconds } = await composeKitVideo({
    canvas: VIDEO_CANVAS[params.format],
    pagePng: drawn.png,
    mediaBox: drawn.mediaBox,
    segments,
    ...(params.trailer ? { trailer: params.trailer } : {}),
    still: params.still && drawn.stillBox ? { image: params.still, box: drawn.stillBox } : null,
    subtitles: params.subtitles && words.length ? { words, kit: params.subtitles.kit, colours: params.subtitles.colours } : null,
    textBoxes: drawn.textBoxes,
    outPath: params.outPath,
    workDir: params.workDir,
    timeoutMs: params.timeoutMs(),
  })
  // ENG-1936 step 3 — when the subtitles are on screen, so a cover frame can be one without them.
  return { seconds, warnings: drawn.warnings, drawn, subtitleSpans: params.subtitles && words.length ? subtitleSpans(subtitleCues(words)) : [] }
}
