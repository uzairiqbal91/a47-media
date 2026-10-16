// @vitest-environment node
/**
 * ENG-1337 — a clip that shows its own subtitles keeps them (ours stay off, ENG-1294), so they must be
 * readable. On a cover the video box runs under the page's dark fade, and the clip's own white
 * subtitles at the foot of the frame showed dark grey on black (production, 16 Oct, "Meet VideoClaw").
 * Such a clip now goes in the part of the box the fade leaves clear, over a blurred copy of itself.
 */
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

import { segmentVideoFilter, textBandsOnCanvas } from '../compose-kit-page'
import { scrimDarknessAt, kitOverlaySvg, type PixelBox } from '../render-kit-page'
import { VIDEO_CANVAS, fullFrameKitPage, kitPageFor, type KitPage, type VideoFormat } from '../video-kit'
import { videoPreset, type VideoPresetId } from '../video-kit-presets'

const m = vi.hoisted(() => ({ compose: vi.fn(), render: vi.fn() }))
vi.mock('../render-kit-page', async (orig) => ({ ...(await orig<typeof import('../render-kit-page')>()), renderKitPage: m.render }))
vi.mock('../compose-kit-page', async (orig) => ({ ...(await orig<typeof import('../compose-kit-page')>()), composeKitVideo: m.compose }))

const { OWN_WORDS_MAX_DARKNESS, clearPartOfMedia, ownWordsFraming, renderKitVideoPage } = await import('../kit-video-page')

const BRAND = { accent: '#d7141a', ground: '#000000', ink: '#ffffff' }
const px = (box: KitPage['texts'][number]['box'], format: VideoFormat): PixelBox => {
  const { width: W, height: H } = VIDEO_CANVAS[format]
  return { x: Math.round(box.x * W), y: Math.round(box.y * H), width: Math.round(box.width * W), height: Math.round(box.height * H) }
}

/** The video pages drawn with the clip filling the page (no story photo), as chat and the morning draw them. */
const PAGES: Array<{ name: string; id: VideoPresetId; role: 'cover' | 'reel' }> = [
  { name: 'Evolving AI carousel cover', id: 'evolving_carousel', role: 'cover' },
  { name: 'cream editorial cover', id: 'cream_editorial', role: 'cover' },
  { name: 'A47 News reel (no photo)', id: 'a47_reel', role: 'reel' },
]

/** The darkest the page's overlay is across a band of rows, as alpha 0–1, measured on the drawn PNG. */
async function darkestOverlay(page: KitPage, format: VideoFormat, rows: { top: number; bottom: number }): Promise<number> {
  const { width: W } = VIDEO_CANVAS[format]
  const { data, info } = await sharp(Buffer.from(kitOverlaySvg(page, format, BRAND))).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let max = 0
  for (let y = Math.max(0, rows.top); y < Math.min(info.height, rows.bottom); y += 2) {
    for (const x of [Math.round(W * 0.25), Math.round(W * 0.5), Math.round(W * 0.75)]) max = Math.max(max, data[(y * info.width + x) * info.channels + 3])
  }
  return max / 255
}

describe('ENG-1337 — a clip\'s own subtitles are never under the page\'s dark fade', () => {
  for (const { name, id, role } of PAGES) {
    it(`${name}: the clear part of the video box is readable, and its foot (where the clip's subtitles sat) was not`, async () => {
      const kit = videoPreset(id)
      const page = fullFrameKitPage(kitPageFor(kit, role))
      const media = px(page.media!.box, kit.format)
      const clear = clearPartOfMedia(page, kit.format, media)
      // Smaller than the box (the fade covers its foot), and still a real picture.
      expect(clear.height).toBeLessThan(media.height)
      expect(clear.height).toBeGreaterThan(media.height * 0.35)
      expect(clear.y % 2 + clear.height % 2).toBe(0)
      // White words anywhere in the clear part stay at least 70% bright on the drawn page.
      expect(await darkestOverlay(page, kit.format, { top: clear.y, bottom: clear.y + clear.height })).toBeLessThanOrEqual(OWN_WORDS_MAX_DARKNESS + 0.02)
      // The bottom tenth of the box, where a talking-head clip's subtitles sit, is over half hidden.
      expect(await darkestOverlay(page, kit.format, { top: media.y + media.height * 0.85, bottom: media.y + media.height * 0.95 })).toBeGreaterThan(0.5)
      // The pure measure agrees with the drawing.
      expect(scrimDarknessAt(page, kit.format, clear.y + clear.height - 1, media)).toBeLessThanOrEqual(OWN_WORDS_MAX_DARKNESS)
    })
  }

  it('a box with no fade over it is left whole', () => {
    const kit = videoPreset('evolving_carousel')
    const page = kitPageFor(kit, 'inside')
    const media = px(page.media!.box, 'carousel')
    expect(clearPartOfMedia(page, 'carousel', media)).toBe(media)
  })

  it('a clip with its own subtitles is shown whole in the clear part; one without is framed as before', async () => {
    const kit = videoPreset('evolving_carousel')
    const cover = kitPageFor(kit, 'cover')
    const mediaBox = { x: 0, y: 0, width: 1080, height: 1350 }
    m.render.mockResolvedValue({ png: Buffer.alloc(1), mediaBox, stillBox: null, textBoxes: [], warnings: [] })
    m.compose.mockResolvedValue({ seconds: 5 })
    const clip = { path: '/a.mp4', startSeconds: 12.3, endSeconds: 17.3, clean: { x: 0, y: 346, width: 1920, height: 734 }, focus: { x: 960, y: 486 }, hasAudio: true }
    const base = { page: cover, format: 'carousel' as const, colours: BRAND, text: {}, logo: null, still: null, subtitles: null, outPath: '/tmp/o.mp4', workDir: '/tmp', timeoutMs: () => 60_000 }

    await renderKitVideoPage({ ...base, clips: [{ ...clip, ownSubtitles: true }] })
    const own = m.compose.mock.calls.at(-1)![0].segments[0]
    const clear = clearPartOfMedia(cover, 'carousel', mediaBox)
    expect(own.inner).toEqual({ x: 0, y: clear.y, width: 1080, height: clear.height })
    // Its subtitles' rows are not known, so nothing of the clean area is cut.
    expect(own).toMatchObject({ fit: 'blur', crop: clip.clean })
    // The whole clean area fitted in the clear part ends above the fade.
    const scale = Math.min(clear.width / own.crop.width, clear.height / own.crop.height)
    const pictureBottom = clear.y + (clear.height + own.crop.height * scale) / 2
    expect(scrimDarknessAt(cover, 'carousel', pictureBottom - 1, mediaBox)).toBeLessThanOrEqual(OWN_WORDS_MAX_DARKNESS)

    await renderKitVideoPage({ ...base, clips: [clip] })
    const plain = m.compose.mock.calls.at(-1)![0].segments[0]
    expect(plain.inner).toBeUndefined()
    expect(plain.fit).toBe('fill')
  })

  it('subtitles the watch placed above the fade leave the clip framed as before; ones at its foot move it', () => {
    // A phone video filling the A47 News reel page (no photo): the fade covers its last ~560 px.
    const kit = videoPreset('a47_reel')
    const page = fullFrameKitPage(kitPageFor(kit, 'reel'))
    const media = { x: 0, y: 0, width: 1080, height: 1920 }
    const clear = clearPartOfMedia(page, 'reel', media)
    const phone = { path: '/p.mp4', startSeconds: 0, endSeconds: 8, clean: { x: 0, y: 0, width: 1080, height: 1920 }, focus: { x: 540, y: 860 }, hasAudio: true, ownSubtitles: true }
    // Subtitles at 60–66% of the frame sit over the picture, clear of the fade: full bleed, no blurred sides.
    expect(ownWordsFraming({ ...phone, ownSubtitleRows: [{ top: 1152, bottom: 1267 }] }, page, 'reel', media, clear)).toEqual({ crop: phone.clean, fit: 'fill' })
    // At 84–90% they would be under it: the whole frame goes in the clear part, its subtitles included.
    const moved = ownWordsFraming({ ...phone, ownSubtitleRows: [{ top: 1613, bottom: 1728 }] }, page, 'reel', media, clear)
    expect(moved.inner).toEqual({ x: 0, y: clear.y, width: 1080, height: clear.height })
    expect(moved).toMatchObject({ fit: 'blur', crop: phone.clean })
    // No own subtitles: always as before.
    expect(ownWordsFraming({ ...phone, ownSubtitles: false }, page, 'reel', media, clear).inner).toBeUndefined()
    // Their rows all cropped off: nothing of theirs to keep readable.
    expect(ownWordsFraming({ ...phone, ownSubtitleRows: [] }, page, 'reel', media, clear).inner).toBeUndefined()
    // Rows not known: they may be anywhere, so the whole picture is kept clear of the fade.
    expect(ownWordsFraming(phone, page, 'reel', media, clear).inner).toBeDefined()
  })

  it('the watch\'s subtitle rows: unknown when any band has none, empty when cropped off, one band past four', async () => {
    const { ownSubtitleRows } = await import('../reel-watch')
    const { cropRows } = await import('../prepare-reel')
    const window = { startSeconds: 10, endSeconds: 20 }
    expect(ownSubtitleRows({ subtitles: [{ from_seconds: 0, to_seconds: 30 }] }, window)).toBeNull()
    expect(ownSubtitleRows({ subtitles: [{ from_seconds: 0, to_seconds: 5, top: 0.8, bottom: 0.9 }] }, window)).toEqual([])
    expect(ownSubtitleRows({ subtitles: [{ from_seconds: null, to_seconds: null, top: 0.8, bottom: 0.8 }] }, window)).toEqual([])
    const many = [0.5, 0.6, 0.7, 0.8, 0.85].map((top) => ({ from_seconds: 11, to_seconds: 12, top, bottom: top + 0.05 }))
    expect(ownSubtitleRows({ subtitles: many }, window)).toEqual([{ top: 0.5, bottom: expect.closeTo(0.9, 5) }])
    // A crop of the top 10% and bottom 15%: rows move into its frame; ones it took off are kept empty.
    expect(cropRows({ top: 0.55, bottom: 0.6 }, { top: 0.1, bottom: 0.15 })).toEqual({ top: expect.closeTo(0.6, 5), bottom: expect.closeTo(2 / 3, 5) })
    expect(cropRows({ top: 0.88, bottom: 0.95 }, { top: 0.1, bottom: 0.15 })).toEqual({ top: 1, bottom: 1 })
  })

  it('the filter puts the picture in its part of the box, the blurred copy across the whole box', () => {
    const inner = { x: 0, y: 0, width: 1080, height: 724 }
    const blurred = segmentVideoFilter({ crop: { x: 0, y: 346, width: 1920, height: 734 }, fit: 'blur', inner }, 0, { width: 1080, height: 1350 }).join(';')
    expect(blurred).toMatch(/scale=1080:724:force_original_aspect_ratio=decrease:force_divisible_by=2/)
    expect(blurred).toMatch(/,scale=1080:1350,setsar=1\[s0bg\]/)
    expect(blurred).toMatch(/overlay=0\+\(1080-w\)\/2:0\+\(724-h\)\/2\[s0o\]/)
    // A crop already the part's shape fills it.
    const filled = segmentVideoFilter({ crop: { x: 100, y: 0, width: 1612, height: 1080 }, fit: 'fill', inner }, 1, { width: 1080, height: 1350 }).join(';')
    expect(filled).toMatch(/\[s1f\]scale=1080:724:flags=lanczos,setsar=1\[s1fg\]/)
    // A clip's name banner is placed where the picture now is, for our subtitles to stay off it.
    expect(textBandsOnCanvas({ crop: { x: 0, y: 0, width: 1920, height: 1080 }, fit: 'blur', inner, textBands: [{ top: 900, bottom: 1000 }] }, { x: 0, y: 0, width: 1080, height: 1350 }))
      .toEqual([{ top: expect.closeTo(564.5, 1), bottom: expect.closeTo(620.75, 1) }])
  })
})
