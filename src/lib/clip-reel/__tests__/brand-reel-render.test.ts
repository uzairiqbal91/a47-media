// @vitest-environment node
/**
 * ENG-1036 / ENG-1037 / ENG-1038 / ENG-1040 — the reel's overlay, its ffmpeg arguments and the logo.
 * The Phase 0 team review found emoji drawn as boxes, headlines cut mid-sentence and logos spaced by
 * a guess; each of those has a case here.
 */
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { planReelLayout } from '../brand-reel-layout'
import { BITRATE_CEILING, buildBrandReelArgs } from '../compose-brand-reel'
import { prepareReelLogo, REEL_LOGO_MAX } from '../reel-brand'
import {
  MAX_REEL_HEADLINE_LINES,
  fitReelHeadline,
  opaqueBounds,
  readableInk,
  renderReelOverlay,
  sanitizeReelHeadline,
  withContextLine,
} from '../render-brand-reel-overlay'
import { boxInside } from '../reel-safe-zone'

const COLORS = { groundHex: '#14213d', accentHex: '#fca311', inkHex: '#ffffff' }

describe('sanitizeReelHeadline — every character renders', () => {
  it('drops emoji, flags, skin tones and joiners, keeps every letter', () => {
    expect(sanitizeReelHeadline('Metro opens 🚇🔥 to crowds 👍🏽 🇦🇪')).toBe('Metro opens to crowds')
    expect(sanitizeReelHeadline('Family 👨‍👩‍👧 day out')).toBe('Family day out')
  })

  it('keeps text symbols the font draws — © ® ™ ★ — and a keycap becomes its digit', () => {
    expect(sanitizeReelHeadline('Apple™ wins ★ award ©2026')).toBe('Apple™ wins ★ award ©2026')
    expect(sanitizeReelHeadline('Top 1\uFE0F\u20E3 pick')).toBe('Top 1 pick')
  })

  it('keeps non-Latin scripts — a name in Arabic still renders', () => {
    expect(sanitizeReelHeadline('محمد بن راشد opens the line')).toBe('محمد بن راشد opens the line')
  })
})

describe('fitReelHeadline — never cut off', () => {
  it('keeps every word at every size it offers, largest first, at most three lines', () => {
    const text = 'Video shows crowds packing the new metro line on its first morning'
    const fits = fitReelHeadline(text, 894)
    expect(fits.length).toBeGreaterThan(0)
    for (const fit of fits) {
      expect(fit.lines.join(' ')).toBe(text)
      expect(fit.lines.length).toBeLessThanOrEqual(fit.fontSize <= 48 ? MAX_REEL_HEADLINE_LINES + 1 : MAX_REEL_HEADLINE_LINES)
    }
    expect(fits.map((f) => f.fontSize)).toEqual([...fits.map((f) => f.fontSize)].sort((a, b) => b - a))
  })

  it('never shortens a long word with an ellipsis: a size where a word does not fit is not offered', () => {
    const fits = fitReelHeadline('Supercalifragilisticexpialidociousness-Antidisestablishmentarianism words', 894)
    for (const fit of fits) expect(fit.lines.join(' ')).not.toContain('…')
  })

  it('offers nothing for a headline too long for four lines at the smallest size', () => {
    expect(fitReelHeadline('word '.repeat(80), 894)).toEqual([])
  })

  it('a real 13-word headline of names fits on four lines at a small size (live test, 6 Oct)', () => {
    const fits = fitReelHeadline('Video shows Mohamed Khalifa Al Mubarak discussing cultural heritage’s role in connecting societies.', 894)
    expect(fits.length).toBeGreaterThan(0)
    for (const fit of fits) expect(fit.lines.length).toBeLessThanOrEqual(fit.fontSize <= 48 ? 4 : 3)
  })
})

describe('readableInk', () => {
  it('uses the brand ink when it reads, else white or near-black', () => {
    expect(readableInk('#ffffff', '#14213d')).toBe('#ffffff')
    expect(readableInk('#ffffff', '#fca311')).toBe('#111111')
  })
})

describe('renderReelOverlay — the drawn text stays inside its strip', () => {
  it('draws a headline whose real pixels lie inside the strip, and a transparent clip area', async () => {
    const text = 'Video shows crowds packing the new metro line'
    const fits = fitReelHeadline(text, 894)
    const layout = planReelLayout({ template: 'headline_strip', sourceWidth: 1080, sourceHeight: 1920, headlineHeights: fits.map((f) => f.blockHeight), logo: null })
    const out = await renderReelOverlay({ layout, fit: fits[layout.headline!.sizeIndex], colors: COLORS })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.textBounds).not.toBeNull()
    expect(boxInside(out.textBounds!, layout.headline!.box)).toBe(true)
    // Outside the strip the overlay is transparent, so the full-screen clip shows through.
    const { data } = await sharp(out.png).extract({ left: 500, top: 100, width: 10, height: 10 }).ensureAlpha().extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
    expect(Math.max(...data)).toBe(0)
  })

  it('refuses when the drawn text runs outside the strip (the caller then tries a smaller size)', async () => {
    const fits = fitReelHeadline('Short headline here', 894)
    const layout = planReelLayout({ template: 'headline_top', sourceWidth: 1080, sourceHeight: 1920, headlineHeights: [fits[0].blockHeight], logo: null })
    // Squeeze the strip so the real text cannot fit.
    const squeezed = { ...layout, headline: { ...layout.headline!, box: { ...layout.headline!.box, width: 200 }, textBox: { ...layout.headline!.textBox, width: 150 } } }
    const out = await renderReelOverlay({ layout: squeezed, fit: fits[0], colors: COLORS })
    expect(out.ok).toBe(false)
  })
})

describe('opaqueBounds', () => {
  it('finds the box around drawn pixels, null for an empty image', async () => {
    const blank = await sharp({ create: { width: 50, height: 50, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
    expect(await opaqueBounds(blank)).toBeNull()
    const dot = await sharp(blank).composite([{ input: { create: { width: 5, height: 4, channels: 4, background: '#ff0000' } }, left: 10, top: 20 }]).png().toBuffer()
    expect(await opaqueBounds(dot)).toEqual({ x: 10, y: 20, width: 5, height: 4 })
  })
})

describe('prepareReelLogo — clear space measured from the visible mark (ENG-1040)', () => {
  const mark = (padding: number) => sharp({
    create: { width: 300 + 2 * padding, height: 100 + 2 * padding, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  }).composite([{ input: { create: { width: 300, height: 100, channels: 4, background: '#e4572e' } }, left: padding, top: padding }]).png().toBuffer()

  it('two files of the same mark with different padding come out the same size, with the same clear space', async () => {
    const tight = await prepareReelLogo(await mark(0))
    const padded = await prepareReelLogo(await mark(150))
    expect(tight).not.toBeNull()
    expect(padded).not.toBeNull()
    expect({ w: padded!.width, h: padded!.height, cs: padded!.clearSpace }).toEqual({ w: tight!.width, h: tight!.height, cs: tight!.clearSpace })
    expect(tight!.width).toBeLessThanOrEqual(REEL_LOGO_MAX.width)
    expect(tight!.height).toBeLessThanOrEqual(REEL_LOGO_MAX.height)
    expect(tight!.clearSpace).toBe(Math.round(tight!.height * 0.25))
  })

  it('an unreadable file gives no logo rather than a broken one', async () => {
    expect(await prepareReelLogo(Buffer.from('not an image'))).toBeNull()
  })
})

describe('buildBrandReelArgs — the window, not the first N seconds (ENG-1035)', () => {
  const portrait = planReelLayout({ template: 'headline_top', sourceWidth: 1080, sourceHeight: 1920, headlineHeights: [140], logo: null })
  const landscape = planReelLayout({ template: 'headline_top', sourceWidth: 1920, sourceHeight: 1080, headlineHeights: [140], logo: null })
  const base = { clipPath: 'in.mp4', overlayPath: 'o.png', outPath: 'out.mp4', groundHex: '#14213d' }

  it('seeks to the start offset and takes exactly the window', () => {
    const args = buildBrandReelArgs({ ...base, layout: portrait, startSeconds: 42.5, durationSeconds: 21 })
    const input = args.indexOf('in.mp4')
    expect(args.slice(input - 5, input + 1)).toEqual(['-ss', '42.500', '-t', '21.000', '-i', 'in.mp4'])
  })

  it('a portrait clip fills and crops to 1080×1920; a landscape clip is scaled into its box on a blurred copy of itself (ENG-1322)', () => {
    const full = buildBrandReelArgs({ ...base, layout: portrait, startSeconds: 0, durationSeconds: 20 }).join(' ')
    expect(full).toContain('scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920')
    const box = buildBrandReelArgs({ ...base, layout: landscape, startSeconds: 0, durationSeconds: 20 }).join(' ')
    expect(box).toContain(`scale=${landscape.video.width}:${landscape.video.height}`)
    expect(box).toContain(`overlay=${landscape.video.x}:${landscape.video.y}`)
    expect(box).not.toContain('color=c=0x14213d')
    expect(box).toContain('[0:v]fps=30,split[src][gsrc]')
    // Straight to a small copy, blurred there, then scaled up (never a full-size upscale first).
    expect(box).toMatch(/\[gsrc\]scale=136:240:force_original_aspect_ratio=increase,crop=136:240,gblur=sigma=6.*scale=1080:1920,setsar=1\[ground\]/)
    expect(box).toContain(`[ground][clip]overlay=${landscape.video.x}:${landscape.video.y}`)
  })

  it('a long window gets the lower bitrate ceiling so 60 s stays under the 45 MB limit', () => {
    const long = buildBrandReelArgs({ ...base, layout: portrait, startSeconds: 0, durationSeconds: 58 })
    expect(long[long.indexOf('-maxrate') + 1]).toBe(BITRATE_CEILING.long.max)
    const short = buildBrandReelArgs({ ...base, layout: portrait, startSeconds: 0, durationSeconds: 25 })
    expect(short[short.indexOf('-maxrate') + 1]).toBe(BITRATE_CEILING.normal.max)
  })

  it('keeps the original sound, fading out the last quarter second', () => {
    const args = buildBrandReelArgs({ ...base, layout: portrait, startSeconds: 0, durationSeconds: 20 })
    expect(args).toContain('0:a?')
    expect(args[args.indexOf('-af') + 1]).toBe('afade=t=out:st=19.750:d=0.25')
  })
})

describe('ENG-1175 — a learned style: a headline for the first seconds, an end card', () => {
  const portrait = planReelLayout({ template: 'headline_top', sourceWidth: 1080, sourceHeight: 1920, headlineHeights: [140], logo: null })
  const landscape = planReelLayout({ template: 'headline_top', sourceWidth: 1920, sourceHeight: 1080, headlineHeights: [140], logo: null })
  const base = { clipPath: 'in.mp4', overlayPath: 'o.png', outPath: 'out.mp4', groundHex: '#14213d', startSeconds: 0, durationSeconds: 20 }

  it('the headline layer until its seconds, then the layer without it (the right input on either layout)', () => {
    const full = buildBrandReelArgs({ ...base, layout: portrait, afterOverlay: { path: 'after.png', fromSeconds: 3 } }).join(' ')
    expect(full).toContain("[base][1:v]overlay=0:0:eof_action=repeat:format=auto:enable='lt(t,3.000)'[withHeadline]")
    expect(full).toContain("[withHeadline][2:v]overlay=0:0:eof_action=repeat:format=auto:enable='gte(t,3.000)'[v]")
    const box = buildBrandReelArgs({ ...base, layout: landscape, afterOverlay: { path: 'after.png', fromSeconds: 3 } }).join(' ')
    // ENG-1322 — the boxed layout no longer adds a colour input: the after-layer is input 2 there too.
    expect(box).toContain('[withHeadline][2:v]overlay')
  })

  it('an end card is joined after the clip, silent, and the reel runs that much longer', () => {
    const args = buildBrandReelArgs({ ...base, layout: portrait, endCard: { path: 'card.png', seconds: 2 } })
    const joined = args.join(' ')
    expect(joined).toContain('-loop 1 -t 2.000 -i card.png')
    expect(joined).toContain('anullsrc=r=44100:cl=stereo')
    expect(joined).toContain('concat=n=2:v=1:a=1[outv][outa]')
    expect(args[args.indexOf('-t', args.indexOf('-map')) + 1]).toBe('22.000')
    expect(args).not.toContain('-af')
  })

  it('without a style, the arguments are exactly Phase 1\'s', () => {
    const plain = buildBrandReelArgs({ ...base, layout: portrait })
    expect(plain.join(' ')).toContain('[base][1:v]overlay=0:0:eof_action=repeat:format=auto[v]')
    expect(plain).toContain('-af')
  })
})

describe('review fixes — the window, the seam, the invisible logo', () => {
  it('the centred clip is placed exactly (yuv444 overlay), so template 3 has no seam', () => {
    const layout = planReelLayout({ template: 'brand_frame', sourceWidth: 1920, sourceHeight: 1080, headlineHeights: [140], logo: null })
    const args = buildBrandReelArgs({ clipPath: 'in.mp4', overlayPath: 'o.png', outPath: 'out.mp4', groundHex: '#14213d', layout, startSeconds: 0, durationSeconds: 20 }).join(' ')
    expect(args).toContain(`overlay=${layout.video.x}:${layout.video.y}:shortest=1:format=yuv444`)
  })

  it('an all-transparent logo file gives no logo', async () => {
    const clear = await sharp({ create: { width: 200, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
    expect(await prepareReelLogo(clear)).toBeNull()
  })

  it('a JPEG logo on a white page is trimmed to its mark', async () => {
    const jpeg = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#ffffff' } })
      .composite([{ input: { create: { width: 200, height: 50, channels: 3, background: '#e4572e' } }, left: 100, top: 175 }])
      .jpeg({ quality: 80 }).toBuffer()
    const logo = await prepareReelLogo(jpeg)
    expect(logo!.width / logo!.height).toBeGreaterThan(3.5)
  })
})

describe('ENG-1625 — the line of context under the headline', () => {
  const HEADLINE = 'A delivery rider stops to help a stranded driver in Dubai'
  const LINE = 'He pushed the car for ten minutes on Sheikh Zayed Road.'

  it('offers the sizes of 48 px and up with the line first, then the headline alone; no line, no change', () => {
    const plain = fitReelHeadline(HEADLINE, 894)
    const fits = withContextLine(plain, LINE, 894)
    const withLine = fits.filter((f) => f.context)
    // The line never shrinks the headline to its smallest size (review).
    expect(withLine.map((f) => f.fontSize)).toEqual(plain.filter((f) => f.fontSize >= 48).map((f) => f.fontSize))
    expect(fits.slice(withLine.length)).toEqual(plain)
    for (const [i, fit] of withLine.entries()) {
      expect(fit.context!.fontSize).toBeLessThan(fit.fontSize)
      expect(fit.context!.lines.join(' ')).toBe(LINE)
      expect(fit.blockHeight).toBe(plain[i].blockHeight + fit.context!.gap + fit.context!.lines.length * fit.context!.lineHeight)
    }
    expect(withContextLine(plain, null, 894)).toEqual(plain)
    expect(withContextLine(plain, '  ', 894)).toEqual(plain)
  })

  it('draws the line inside the headline\'s box, below the headline', async () => {
    const fits = withContextLine(fitReelHeadline(HEADLINE, 894), LINE, 894)
    const layout = planReelLayout({ template: 'headline_strip', sourceWidth: 1080, sourceHeight: 1920, headlineHeights: fits.map((f) => f.blockHeight), logo: null })
    const fit = fits[layout.headline!.sizeIndex]
    expect(fit.context).toBeTruthy()
    const out = await renderReelOverlay({ layout, fit, colors: COLORS })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(boxInside(out.textBounds!, layout.headline!.box)).toBe(true)
    const alone = await renderReelOverlay({ layout, fit: { ...fit, context: undefined }, colors: COLORS })
    if (!alone.ok) throw new Error('headline alone did not draw')
    // The line adds ink below where the headline alone ends.
    expect(out.textBounds!.y + out.textBounds!.height).toBeGreaterThan(alone.textBounds!.y + alone.textBounds!.height)
  })

  it('a box with no room for both keeps the headline', () => {
    const fits = withContextLine(fitReelHeadline(HEADLINE, 894), LINE, 894)
    const smallest = fits.length - 1
    expect(fits[smallest].context).toBeUndefined()
    // A face ending just above where the smallest headline alone would sit: every lined box is taller and meets it.
    const alone = planReelLayout({ template: 'headline_strip', sourceWidth: 1080, sourceHeight: 1920, headlineHeights: [fits[smallest].blockHeight], logo: null })
    const face = { kind: 'face' as const, top: 0, bottom: (alone.headline!.box.y - 2) / 1920 }
    const layout = planReelLayout({ template: 'headline_strip', sourceWidth: 1080, sourceHeight: 1920, headlineHeights: fits.map((f) => f.blockHeight), logo: null, keepClear: [face] })
    expect(layout.headline?.sizeIndex).toBe(smallest)
  })
})
