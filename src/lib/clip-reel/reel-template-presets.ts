/**
 * ENG-1854 — the six ready-made reel templates in the template gallery: proven news layouts, drawn in
 * each brand's own colours, fonts and logo (colours are brand ROLES; plain white or black only where
 * it is layout, words over footage). Each has an opening title, the main screen, a photo page and an
 * end card, and says how landscape footage fits.
 *
 * Pure: the gallery screen imports the list. Every template is checked against the kit schema when
 * this file loads, so a typo fails in the tests, not mid-render.
 */
import { videoKitSchema, type KitPage, type KitTextSlot, type VideoKit } from './video-kit'

export const REEL_TEMPLATE_PRESET_IDS = ['full_title', 'framed_headline', 'split_70_30', 'interview', 'podcast_crop', 'photo_story'] as const
export type ReelTemplatePresetId = (typeof REEL_TEMPLATE_PRESET_IDS)[number]

export interface ReelTemplatePreset {
  id: ReelTemplatePresetId
  name: string
  /** One line: what it looks like. */
  looks: string
  /** One line: the stories it suits. */
  bestFor: string
  kit: VideoKit
}

/** A template is referred to in brand styles as `template:<id>` (ready-made) or `template:<uuid>` (made from a reel). */
export const TEMPLATE_REF_PREFIX = 'template:'

const W = 1080
const H = 1920
/** A box in canvas pixels, as fractions. */
const r = (x: number, y: number, w: number, h: number) => ({ x: x / W, y: y / H, width: w / W, height: h / H })

type SlotIn = Pick<KitTextSlot, 'content' | 'sizePx' | 'colour'> & Partial<KitTextSlot> & { box: KitTextSlot['box'] }
const slot = (s: SlotIn) => s as KitTextSlot

const FULL = r(0, 0, W, H)
const logoTopRight: KitPage['logo'] = { box: r(780, 230, 220, 80), shape: 'none' }
const handleBottom = slot({ content: 'handle', box: r(60, 1500, 960, 50), sizePx: 34, colour: '#ffffff', align: 'center', family: 'sans', weight: 700, shadow: true })

/** A title over the footage: big condensed caps, centred, lower middle. */
const titleOver = (y = 820): KitPage => ({
  background: { kind: 'solid', colours: ['#000000'] },
  media: { box: FULL, radiusPx: 0 },
  scrims: [{ box: r(0, y - 260, W, 760), toward: 'bottom', colour: '#000000', opacity: 0.45 }],
  rules: [],
  logo: logoTopRight,
  texts: [slot({ content: 'headline', box: r(90, y, 900, 340), sizePx: 132, colour: '#ffffff', family: 'condensed_sans', weight: 900, case: 'upper', align: 'center', verticalAlign: 'center', lineHeight: 1.02, maxLines: 3, shadow: true })],
})

/** A name card: the speaker's name in condensed caps and their role under it, lower third. */
const nameCard: KitPage = {
  background: { kind: 'solid', colours: ['#000000'] },
  media: { box: FULL, radiusPx: 0 },
  scrims: [{ box: r(0, 1080, W, 520), toward: 'bottom', colour: '#000000', opacity: 0.5 }],
  rules: [{ box: r(90, 1340, 120, 8), colour: 'accent' }],
  logo: logoTopRight,
  texts: [
    slot({ content: 'speaker_name', box: r(90, 1180, 900, 150), sizePx: 110, colour: '#ffffff', family: 'condensed_sans', weight: 900, case: 'upper', align: 'left', verticalAlign: 'bottom', maxLines: 2, shadow: true }),
    slot({ content: 'speaker_role', box: r(90, 1370, 900, 60), sizePx: 44, colour: '#ffffff', family: 'serif', weight: 400, italic: true, align: 'left', maxLines: 1, shadow: true }),
  ],
}

/** The end card: the brand's name big, its logo and @handle under it, on the brand's ground. */
const endCard: KitPage = {
  background: { kind: 'solid', colours: ['ground'] },
  scrims: [],
  rules: [{ box: r(390, 1060, 300, 6), colour: 'accent' }],
  logo: { box: r(390, 1110, 300, 120), shape: 'none' },
  texts: [
    slot({ content: 'brand_name', box: r(90, 640, 900, 400), sizePx: 170, colour: 'ink', family: 'condensed_sans', weight: 900, case: 'upper', align: 'center', verticalAlign: 'bottom', maxLines: 2 }),
    slot({ content: 'handle', box: r(90, 1260, 900, 60), sizePx: 40, colour: 'ink', family: 'sans', weight: 700, align: 'center', maxLines: 1 }),
  ],
}

/** A photo boxed on the brand's ground, the logo top right. */
const photoPage = (bw = false): KitPage => ({
  background: { kind: 'solid', colours: ['ground'] },
  media: { box: r(90, 400, 900, 1020), radiusPx: 0, ...(bw ? { treatment: 'black_and_white' as const } : {}) },
  scrims: [],
  rules: [],
  logo: { box: r(780, 230, 220, 80), shape: 'none' },
  texts: [],
})

const subtitlesMid = { show: true, style: 'lines' as const, box: 'none' as const, colour: '#ffffff', highlight: 'accent' as const, case: 'as_written' as const, wordsPerCue: 4, sizePx: 46, position: r(160, 1000, 760, 70) }
const subtitlesLow = { ...subtitlesMid, wordsPerCue: 3, sizePx: 52, position: r(100, 1360, 880, 90) }
const sequence = (titleSeconds: number, nameCardSeconds = 0, madeByUs: Array<'reel_photo'> = []) => ({ titleSeconds, nameCardSeconds, endCardSeconds: 2.5, openerSubtitles: false, madeByUs })

const PRESETS: Array<Omit<ReelTemplatePreset, 'kit'> & { kit: unknown }> = [
  {
    id: 'full_title',
    name: 'Full screen + title',
    looks: 'The clip fills the screen, a big title for the first seconds, subtitles low down.',
    bestFor: 'Upright clips with strong pictures',
    kit: {
      version: 1, format: 'reel', wideFit: 'crop_follow',
      pages: {
        reel: { background: { kind: 'solid', colours: ['#000000'] }, media: { box: FULL, radiusPx: 0 }, scrims: [{ box: r(0, 1240, W, 680), toward: 'bottom', colour: '#000000', opacity: 0.35 }], rules: [], logo: logoTopRight, texts: [] },
        reel_title: titleOver(),
        reel_name_card: nameCard,
        reel_photo: photoPage(),
        reel_end: endCard,
      },
      subtitles: subtitlesLow,
      sequence: sequence(3, 2.5),
      pacing: { minSeconds: 6, maxSeconds: 60 },
    },
  },
  {
    id: 'framed_headline',
    name: 'Framed under a headline',
    looks: 'The headline on the brand\'s page colour, the clip boxed below it the whole way through.',
    bestFor: 'Landscape news clips',
    kit: {
      version: 1, format: 'reel', wideFit: 'boxed_page',
      pages: {
        reel: {
          background: { kind: 'solid', colours: ['ground'] }, media: { box: r(0, 760, W, 608), radiusPx: 0 }, scrims: [], rules: [{ box: r(90, 700, 140, 8), colour: 'accent' }],
          logo: { box: r(90, 230, 240, 80), shape: 'none' },
          texts: [
            slot({ content: 'headline', box: r(90, 360, 900, 320), sizePx: 78, colour: 'ink', family: 'sans', weight: 800, align: 'left', verticalAlign: 'bottom', lineHeight: 1.1, maxLines: 4 }),
            slot({ content: 'source_credit', box: r(90, 1390, 900, 44), sizePx: 30, colour: 'ink', family: 'sans', weight: 400, align: 'left', maxLines: 1 }),
          ],
        },
        reel_wide: {
          background: { kind: 'solid', colours: ['ground'] }, media: { box: r(0, 760, W, 608), radiusPx: 0 }, scrims: [], rules: [{ box: r(90, 700, 140, 8), colour: 'accent' }],
          logo: { box: r(90, 230, 240, 80), shape: 'none' },
          texts: [slot({ content: 'headline', box: r(90, 360, 900, 320), sizePx: 78, colour: 'ink', family: 'sans', weight: 800, align: 'left', verticalAlign: 'bottom', lineHeight: 1.1, maxLines: 4 })],
        },
        reel_photo: photoPage(),
        reel_end: endCard,
      },
      subtitles: { ...subtitlesLow, colour: '#ffffff', position: r(100, 1180, 880, 90) },
      sequence: sequence(0),
      pacing: { minSeconds: 6, maxSeconds: 60 },
    },
  },
  {
    id: 'split_70_30',
    name: '70/30 split',
    looks: 'A headline card across the top third, the clip filling the rest.',
    bestFor: 'Text-led stories',
    kit: {
      version: 1, format: 'reel', wideFit: 'crop_follow',
      pages: {
        reel: {
          // The brand's ink card with its page colour for the words, an accent rule: readable whatever the accent (review).
          background: { kind: 'solid', colours: ['ink'] }, media: { box: r(0, 576, W, 1344), radiusPx: 0 }, scrims: [], rules: [{ box: r(60, 548, 160, 8), colour: 'accent' }],
          logo: { box: r(60, 200, 220, 70), shape: 'none' },
          texts: [slot({ content: 'headline', box: r(60, 290, 960, 250), sizePx: 70, colour: 'ground', family: 'sans', weight: 800, align: 'left', verticalAlign: 'center', lineHeight: 1.1, maxLines: 4 })],
        },
        reel_photo: photoPage(),
        reel_end: endCard,
      },
      subtitles: { ...subtitlesLow, position: r(100, 1440, 880, 90) },
      sequence: sequence(0),
      pacing: { minSeconds: 6, maxSeconds: 60 },
    },
  },
  {
    id: 'interview',
    name: 'Interview',
    looks: 'Full screen on the speaker, a name card after the title, subtitles in the middle.',
    bestFor: 'Interviews and statements',
    kit: {
      version: 1, format: 'reel', wideFit: 'crop_follow',
      pages: {
        reel: { background: { kind: 'solid', colours: ['#000000'] }, media: { box: FULL, radiusPx: 0 }, scrims: [], rules: [], logo: logoTopRight, texts: [] },
        reel_title: titleOver(760),
        reel_name_card: nameCard,
        reel_photo: photoPage(),
        reel_end: endCard,
      },
      subtitles: subtitlesMid,
      sequence: sequence(2.5, 3),
      pacing: { minSeconds: 8, maxSeconds: 90 },
    },
  },
  {
    id: 'podcast_crop',
    name: 'Podcast speaker crop',
    looks: 'A landscape podcast cropped to follow whoever talks, black-and-white photo pages.',
    bestFor: 'Podcasts and talking heads',
    kit: {
      version: 1, format: 'reel', wideFit: 'crop_follow',
      pages: {
        reel: { background: { kind: 'solid', colours: ['#000000'] }, media: { box: FULL, radiusPx: 0 }, scrims: [], rules: [], logo: logoTopRight, texts: [] },
        reel_title: { ...titleOver(840), scrims: [] },
        reel_name_card: { ...nameCard, scrims: [] },
        reel_photo: photoPage(true),
        reel_end: endCard,
      },
      subtitles: { ...subtitlesMid, sizePx: 40, wordsPerCue: 5 },
      sequence: sequence(3, 3),
      pacing: { minSeconds: 10, maxSeconds: 90 },
    },
  },
  {
    id: 'photo_story',
    name: 'Photo story',
    looks: 'Photos on the brand\'s page colour with the headline above, subtitles under.',
    bestFor: 'Stories with no video',
    kit: {
      version: 1, format: 'reel', wideFit: 'boxed_page',
      pages: {
        reel: {
          background: { kind: 'solid', colours: ['ground'] }, media: { box: r(90, 560, 900, 900), radiusPx: 28 }, scrims: [], rules: [],
          logo: { box: r(90, 230, 240, 80), shape: 'none' },
          texts: [slot({ content: 'headline', box: r(90, 330, 900, 210), sizePx: 66, colour: 'ink', family: 'serif', weight: 700, align: 'left', verticalAlign: 'bottom', lineHeight: 1.12, maxLines: 3 })],
        },
        reel_photo: {
          background: { kind: 'solid', colours: ['ground'] }, media: { box: r(90, 560, 900, 900), radiusPx: 28 }, scrims: [], rules: [],
          logo: { box: r(90, 230, 240, 80), shape: 'none' },
          texts: [slot({ content: 'headline', box: r(90, 330, 900, 210), sizePx: 66, colour: 'ink', family: 'serif', weight: 700, align: 'left', verticalAlign: 'bottom', lineHeight: 1.12, maxLines: 3 })],
        },
        reel_end: endCard,
      },
      subtitles: { ...subtitlesLow, colour: '#ffffff', box: 'box', position: r(100, 1500, 880, 90) },
      sequence: sequence(0),
      pacing: { minSeconds: 6, maxSeconds: 60 },
    },
  },
]

/** Checked once at load. */
const CHECKED: ReelTemplatePreset[] = PRESETS.map((p) => ({ ...p, kit: videoKitSchema.parse(p.kit) }))

/** Every ready-made template (copies: callers may change them). PURE. */
export function reelTemplatePresets(): ReelTemplatePreset[] {
  return CHECKED.map((p) => ({ ...p, kit: structuredClone(p.kit) }))
}

export function reelTemplatePreset(id: string): ReelTemplatePreset | null {
  const found = CHECKED.find((p) => p.id === id)
  return found ? { ...found, kit: structuredClone(found.kit) } : null
}

export function isReelTemplatePresetId(value: unknown): value is ReelTemplatePresetId {
  return typeof value === 'string' && (REEL_TEMPLATE_PRESET_IDS as readonly string[]).includes(value)
}
