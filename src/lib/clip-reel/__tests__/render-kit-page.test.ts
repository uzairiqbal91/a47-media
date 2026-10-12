// @vitest-environment node
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { fitSlot, highlightWordIndices, kitHolesSvg, lineRuns, measuredFaceRatio, renderKitPage, slotWords, wrapWords, type KitPageText } from '../render-kit-page'
import { kitFontFace, KIT_FACE } from '../video-kit-fonts'
import { kitPageFor, type KitPageRole } from '../video-kit'
import { VIDEO_PRESET_IDS, videoPreset } from '../video-kit-presets'

const T10 = { accent: '#d7141a', ground: '#000000', ink: '#ffffff' }
/** Set to a folder to write every preset page as a PNG for a by-eye check against the hand-made samples. */
const SNAPSHOT_DIR = process.env.VIDEO_KIT_SNAPSHOT_DIR

const TEXT: KitPageText = {
  headline: 'Meta\'s AI chief built Muse with under 200 people. Here\'s what it does',
  highlight: 'under 200 people.',
  body: 'Meta launched Muse on 8 September in the US. It can send emails, book travel and fill out forms for you, in its own app or in WhatsApp.',
  dek: 'Here\'s what it actually does.',
  kicker: 'AI desk',
  stat: '8 SEP · US LAUNCH',
  cta_title: 'That\'s the week.',
  cta_body: 'Follow Torchlight 10 for the week in tech, every Monday.',
  brandName: 'Torchlight 10',
  page: { index: 2, total: 7 },
}

async function logo(): Promise<Buffer> {
  return sharp({ create: { width: 200, height: 200, channels: 4, background: '#d7141a' } }).png().toBuffer()
}

async function alphaAt(png: Buffer, x: number, y: number): Promise<number> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return data[(Math.round(y) * info.width + Math.round(x)) * info.channels + 3]
}

describe('renderKitPage', () => {
  const pages: Array<[string, KitPageRole]> = []
  for (const id of VIDEO_PRESET_IDS) {
    const kit = videoPreset(id)
    for (const role of ['cover', 'inside', 'end', 'reel'] as KitPageRole[]) if (kit.pages[role]) pages.push([id, role])
  }

  it.each(pages)('%s %s: the media box is a transparent hole, the ground is not', async (id, role) => {
    const kit = videoPreset(id as (typeof VIDEO_PRESET_IDS)[number])
    const page = kitPageFor(kit, role)
    const out = await renderKitPage({ page, format: kit.format, colours: T10, text: TEXT, logo: await logo() })
    const meta = await sharp(out.png).metadata()
    expect([meta.width, meta.height]).toEqual(kit.format === 'reel' ? [1080, 1920] : [1080, 1350])
    if (out.mediaBox && !page.scrims.length) {
      expect(await alphaAt(out.png, out.mediaBox.x + out.mediaBox.width / 2, out.mediaBox.y + out.mediaBox.height / 2)).toBe(0)
    }
    if (out.mediaBox && out.mediaBox.width < 1080) {
      expect(await alphaAt(out.png, 4, out.mediaBox.y + out.mediaBox.height / 2)).toBeGreaterThan(200)
    }
    if (SNAPSHOT_DIR) {
      mkdirSync(SNAPSHOT_DIR, { recursive: true })
      writeFileSync(path.join(SNAPSHOT_DIR, `${id}-${role}.png`), out.png)
    }
  }, 30_000)
})

describe('page text', () => {
  const slot = videoPreset('evolving_carousel').pages.inside!.texts.find((t) => t.content === 'headline')!

  it('numbers the Evolving AI headline and keeps every word', () => {
    expect(slotWords(slot, { headline: 'Its own computer', page: { index: 3, total: 7 } })).toBe('02. Its own computer')
  })

  it('shrinks a long headline rather than cutting it', () => {
    const words = 'Google signs a 20-year nuclear power deal with Constellation to add 890 megawatts at eleven reactors'
    const fit = fitSlot(words, slot, { x: 40, y: 200, width: 1000, height: 70 })
    expect(fit.lines.join(' ')).toBe(words)
    expect(fit.size).toBeLessThan(slot.sizePx)
  })

  it('colours only the highlight phrase, not every word it shares', () => {
    const text = 'This is how AI changed this week.'
    const marked = highlightWordIndices(text, 'this week.')
    expect([...marked]).toEqual([5, 6])
    const runs = lineRuns(text, 0, marked, '#fff', '#ff0')
    expect(runs?.filter((r) => r.color === '#ff0').map((r) => r.text).join('')).toBe('this week.')
    expect(highlightWordIndices('nothing here', 'other words').size).toBe(0)
  })

  it('never cuts a word: one wider than the line takes its own line and is reported', () => {
    const { lines, overflow } = wrapWords('A Superintelligenceeeeeeeeeeeee word', 200, 40, 700, 0, 1)
    expect(lines.join(' ')).toBe('A Superintelligenceeeeeeeeeeeee word')
    expect(overflow).toBe(true)
  })

  it('tries the floor size itself before giving up', () => {
    const slot = { ...videoPreset('evolving_carousel').pages.inside!.texts.find((t) => t.content === 'headline')!, sizePx: 49, maxLines: 2 }
    const words = 'Google signs a twenty year nuclear power deal'
    const fit = fitSlot(words, slot, { x: 0, y: 0, width: 520, height: 64 })
    expect(fit.size).toBe(26)
  })

  it('cuts every media and still box out of the ground, overlapping or not', async () => {
    const page = { ...videoPreset('a47_reel').pages.reel!, media: { box: { x: 0, y: 0.5, width: 1, height: 0.5 }, radiusPx: 0 }, still: { box: { x: 0, y: 0.4, width: 1, height: 0.3 }, radiusPx: 0 }, scrims: [] }
    expect(kitHolesSvg(page, 'reel')).toContain('<path')
    const out = await renderKitPage({ page, format: 'reel', colours: T10, text: {}, logo: null })
    expect(await alphaAt(out.png, 540, 1920 * 0.6)).toBe(0) // inside both boxes
    expect(await alphaAt(out.png, 540, 1920 * 0.2)).toBeGreaterThan(200) // ground
  }, 30_000)

  it('measures a face by drawing it', async () => {
    const mono = await measuredFaceRatio('A47 Mono', 400)
    const bebas = await measuredFaceRatio('Bebas Neue', 400)
    expect(mono).toBeGreaterThan(bebas)
  }, 30_000)
})

describe('kit fonts', () => {
  it('uses look-alikes by family and the brand face for headlines only', () => {
    expect(kitFontFace({ family: 'sans', weight: 800, content: 'headline' })).toBe(KIT_FACE.interHeavy)
    expect(kitFontFace({ family: 'serif', weight: 300, content: 'number' })).toBe(KIT_FACE.frauncesLight)
    expect(kitFontFace({ family: 'monospace', weight: 500, content: 'stat' })).toBe(KIT_FACE.mono)
    expect(kitFontFace({ family: 'sans', weight: 700, content: 'headline' }, 'Brand Face')).toBe('Brand Face')
    expect(kitFontFace({ family: 'sans', weight: 400, content: 'body' }, 'Brand Face')).toBe(KIT_FACE.inter)
  })
})
