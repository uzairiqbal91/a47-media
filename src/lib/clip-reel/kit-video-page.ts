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
import type { SpokenWord } from './reel-subtitles'
import { composeKitVideo, cropForBox, framingForBox, type KitClipSegment } from './compose-kit-page'
import { renderKitPage, type KitPageText, type RenderKitPageResult } from './render-kit-page'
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
  /** Rows (source pixels) where the clip shows its own words — a name banner, a lower third: our subtitles stay off them. */
  textBands?: Array<{ top: number; bottom: number }>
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
  /** How errors name this page ("page 2"). */
  label?: string
}

/** Draw, fill and compose one video page. Returns its length and the drawing's warnings. */
export async function renderKitVideoPage(params: KitVideoPageParams): Promise<{ seconds: number; warnings: string[]; drawn: RenderKitPageResult }> {
  const drawn = await renderKitPage({
    page: params.still ? params.page : fullFrameKitPage(params.page),
    format: params.format,
    colours: params.colours,
    text: params.text,
    logo: params.logo,
    brandHeadingFont: params.brandHeadingFont ?? undefined,
  })
  if (!drawn.mediaBox) throw new Error(`the style's ${params.label ?? 'page'} has no video box`)
  if (!params.clips.length) throw new Error(`${params.label ?? 'the page'} has no clip to show`)
  const segments: KitClipSegment[] = []
  const words: SpokenWord[] = []
  let offset = 0
  for (const [i, clip] of params.clips.entries()) {
    segments.push({ path: clip.path, startSeconds: clip.startSeconds, endSeconds: clip.endSeconds, ...framingForBox(clip, drawn.mediaBox), hasAudio: clip.hasAudio, ...(clip.textBands?.length ? { textBands: clip.textBands } : {}) })
    const heard = params.subtitles && !clip.ownSubtitles ? await params.subtitles.wordsFor(clip, i) : null
    // No speech, or none heard in time: this clip simply has no subtitles.
    if (heard) words.push(...heard.map((w) => ({ ...w, start: w.start + offset, end: w.end + offset })))
    offset += clip.endSeconds - clip.startSeconds
  }
  const { seconds } = await composeKitVideo({
    canvas: VIDEO_CANVAS[params.format],
    pagePng: drawn.png,
    mediaBox: drawn.mediaBox,
    segments,
    still: params.still && drawn.stillBox ? { image: params.still, box: drawn.stillBox } : null,
    subtitles: params.subtitles && words.length ? { words, kit: params.subtitles.kit, colours: params.subtitles.colours } : null,
    textBoxes: drawn.textBoxes,
    outPath: params.outPath,
    workDir: params.workDir,
    timeoutMs: params.timeoutMs(),
  })
  return { seconds, warnings: drawn.warnings, drawn }
}
