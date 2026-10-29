// @vitest-environment node
/**
 * ENG-1552 — the font finder: text found on a brand picture, the numbered sheet of the sample's
 * words in every face it can use, and the matches ranked over several samples.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { callOpenRouterVisionWithFinishReason } = vi.hoisted(() => ({ callOpenRouterVisionWithFinishReason: vi.fn() }))
vi.mock('@/lib/ai/openrouter', async (orig) => ({ ...(await orig<typeof import('@/lib/ai/openrouter')>()), callOpenRouterVisionWithFinishReason }))

import { CATALOG_STATIC_DIR, combineRankings, findTextOnPicture, isStaticSfnt, loadSheetFaces, onePostAtATime, rankFaces, renderSpecimenSheet, sheetWords, type BrandPicture, type SheetFace } from '../font-finder'

type Manifest = Record<string, { family: string; category: string; weights: number[] }>
const manifest = async () => JSON.parse(await readFile(path.join(CATALOG_STATIC_DIR, 'manifest.json'), 'utf8')) as Manifest
const face = async (key: string, weight: 400 | 700, family = key): Promise<SheetFace> => ({
  fontId: `id-${key}-${weight}`, kind: 'catalog', family, category: 'sans', weight,
  data: await readFile(path.join(CATALOG_STATIC_DIR, `${key}-${weight}.ttf`)),
})
const fake = (family: string): SheetFace => ({ fontId: family, kind: 'catalog', family, category: 'sans', weight: 400, data: Buffer.alloc(0) })
const reply = (body: unknown) => callOpenRouterVisionWithFinishReason.mockResolvedValue({ content: JSON.stringify(body), finishReason: 'stop' })
const white = () => sharp({ create: { width: 200, height: 250, channels: 3, background: '#ffffff' } }).png().toBuffer()

beforeEach(() => {
  callOpenRouterVisionWithFinishReason.mockReset()
})

describe('the static specimen faces', () => {
  it('has a drawable static file for every catalog family it lists', async () => {
    const families = await manifest()
    expect(Object.keys(families).length).toBeGreaterThanOrEqual(16)
    const faces: SheetFace[] = []
    for (const [key, entry] of Object.entries(families)) {
      expect(entry.weights.length, key).toBeGreaterThan(0)
      for (const weight of entry.weights) faces.push(await face(key, weight as 400 | 700, entry.family))
    }
    // A variable file would throw in satori and drop out of the sheet.
    const sheet = await renderSpecimenSheet(faces, 'Gold hits a record')
    expect(sheet.order).toHaveLength(faces.length)
  }, 60_000)
})

describe('renderSpecimenSheet', () => {
  it('sets the words in each face, numbered 4 to a row', async () => {
    const faces = [await face('anton', 400), await face('inter', 400), await face('playfairdisplay', 700), await face('roboto', 400), await face('oswald', 700)]
    const sheet = await renderSpecimenSheet(faces, 'Dubai opens its biggest solar')
    expect(sheet.order.map((f) => f.fontId)).toEqual(faces.map((f) => f.fontId))
    const meta = await sharp(sheet.png).metadata()
    expect([meta.width, meta.height]).toEqual([2000, 288])
    // Each face draws differently: the cells are not the same picture.
    const cell = (left: number) => sharp(sheet.png).extract({ left, top: 44, width: 480, height: 90 }).raw().toBuffer()
    expect((await cell(0)).equals(await cell(500))).toBe(false)
  }, 30_000)
})

describe('findTextOnPicture', () => {
  it('returns each role with its words and box', async () => {
    reply({ headline: { text: 'GOLD  HITS A RECORD', box_2d: [100, 50, 200, 950] }, body: { text: 'Prices rose 3% on Monday', box_2d: [600, 50, 650, 900] } })
    const found = await findTextOnPicture(await white())
    expect(found.heading).toEqual({ text: 'GOLD HITS A RECORD', box: { x: 0.05, y: 0.1, width: 0.9, height: 0.1 } })
    expect(found.body?.text).toBe('Prices rose 3% on Monday')
    expect(callOpenRouterVisionWithFinishReason.mock.calls[0]![3]).toMatchObject({ model: 'google/gemini-4-argon', tag: 'font-finder.find-text' })
  })

  it('leaves out a role with no box, too few letters, or words the catalog faces cannot draw', async () => {
    reply({ headline: { text: 'ذهب يسجل رقما قياسيا', box_2d: [100, 50, 200, 950] }, body: { text: 'Prices rose', box_2d: null } })
    expect(await findTextOnPicture(await white())).toEqual({})
    reply({ headline: { text: 'Złoto bije rekord', box_2d: [100, 50, 200, 950] }, body: null })
    expect(await findTextOnPicture(await white())).toEqual({})
    reply({ headline: { text: 'OK', box_2d: [100, 50, 200, 950] }, body: null })
    expect(await findTextOnPicture(await white())).toEqual({})
  })
})

describe('rankFaces', () => {
  it('maps the picked numbers to sheet faces, best first, ignoring repeats and numbers off the sheet', async () => {
    const order = ['A', 'B', 'C', 'D'].map(fake)
    reply({ top3: [3, 3, 9, 1, 2] })
    expect((await rankFaces(await white(), { png: await white(), order })).map((f) => f.family)).toEqual(['C', 'A', 'B'])
  })
})

describe('combineRankings', () => {
  it('scores how consistently a face ranked across the samples', () => {
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map(fake)
    const matches = combineRankings([[a!, b!, c!], [a!, c!, b!], [a!, b!, d!]])
    expect(matches.map((m) => [m.face.family, m.confidence, m.closeness])).toEqual([
      ['A', 1, 'closest'],
      ['B', 0.56, 'loose'],
      ['C', 0.33, 'loose'],
    ])
    expect(combineRankings([[b!, a!]])[0]).toMatchObject({ confidence: 1, closeness: 'closest' })
    expect(combineRankings([[a!, b!, c!], [b!, c!, a!]]).map((m) => [m.face.family, m.closeness])).toEqual([['B', 'closest'], ['A', 'similar'], ['C', 'loose']])
    expect(combineRankings([])).toEqual([])
  })

  it('ENG-1778: puts the newest sample\'s kind of type first when a brand mixes styles (A47 News, 29 Oct)', () => {
    const face = (family: string, category: string): SheetFace => ({ ...fake(family), category })
    const [fraunces, newsreader, oswald, bebas, anton] = [face('Fraunces', 'serif'), face('Newsreader', 'serif'), face('Oswald', 'condensed_sans'), face('Bebas Neue', 'condensed_sans'), face('Anton', 'condensed_sans')]
    // Newest post: a serif headline. Two older posts: condensed capitals.
    const matches = combineRankings([[fraunces!, oswald!, newsreader!], [oswald!, bebas!, anton!], [bebas!, oswald!, anton!]])
    // Scored on the serif sample only: Fraunces was its first pick. Oswald, second there, follows the serifs.
    expect(matches.map((m) => [m.face.family, m.confidence, m.closeness])).toEqual([['Fraunces', 1, 'closest'], ['Newsreader', 0.33, 'loose'], ['Oswald', 0.67, 'similar']])
    // One style throughout: the order is the plain score, as before.
    expect(combineRankings([[oswald!, bebas!, anton!], [bebas!, oswald!, anton!]]).map((m) => m.face.family)).toEqual(['Bebas Neue', 'Oswald', 'Anton'])
  })
})

describe('sheetWords', () => {
  it('keeps one line of the sample, cut at a word', () => {
    expect(sheetWords('Gold hits a record')).toBe('Gold hits a record')
    expect(sheetWords('That is your whole headline. Thirty two for the line')).toBe('That is your whole headline.')
  })
})

describe('onePostAtATime', () => {
  it('takes one slide from each post before a second slide of any', () => {
    const pic = (post: string, slide: number): BrandPicture => ({ assetId: `${post}-${slide}`, storagePath: `${post}/${slide}.png`, from: { kind: 'instagram', label: post, postedAt: null } })
    const ordered = onePostAtATime([pic('p1', 0), pic('p1', 1), pic('p1', 2), pic('p2', 0), pic('p3', 0), pic('p3', 1)])
    expect(ordered.map((p) => p.assetId)).toEqual(['p1-0', 'p2-0', 'p3-0', 'p1-1', 'p3-1', 'p1-2'])
  })
})

describe('uploaded faces on the sheet', () => {
  const variableFile = () => readFile(path.join(process.cwd(), 'public', 'fonts', 'carousel', 'Newsreader-Variable.ttf'))

  it('tells a static TrueType file from a variable one or a non-font', async () => {
    expect(isStaticSfnt(await readFile(path.join(CATALOG_STATIC_DIR, 'inter-400.ttf')))).toBe(true)
    expect(isStaticSfnt(await variableFile())).toBe(false)
    expect(isStaticSfnt(Buffer.from('wOFF0000000000000000'))).toBe(false)
  })

  it('keeps variable uploads off the shared font list, by their metadata or their own bytes', async () => {
    const files: Record<string, Buffer> = {
      'u/static.ttf': await readFile(path.join(CATALOG_STATIC_DIR, 'oswald-700.ttf')),
      'u/variable.ttf': await variableFile(),
      'u/flagged.ttf': await readFile(path.join(CATALOG_STATIC_DIR, 'inter-700.ttf')),
    }
    const rows: Record<string, unknown[]> = {
      system_font_catalog: [],
      brand_kit_fonts: [
        { id: 'up-static', family_name: 'House Sans', font_weight: 700, storage_path: 'u/static.ttf', status: 'active', validation_metadata: {} },
        { id: 'up-variable', family_name: 'House Serif', font_weight: 400, storage_path: 'u/variable.ttf', status: 'active', validation_metadata: {} },
        { id: 'up-flagged', family_name: 'House Flag', font_weight: 400, storage_path: 'u/flagged.ttf', status: 'active', validation_metadata: { variable: true } },
        { id: 'up-woff', family_name: 'House Web', font_weight: 400, storage_path: 'u/web.woff2', status: 'active', validation_metadata: {} },
      ],
    }
    const service = {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        for (const op of ['select', 'eq', 'order', 'limit']) chain[op] = () => chain
        chain.then = (resolve: (value: unknown) => void) => resolve({ data: rows[table] ?? [], error: null })
        return chain
      },
      storage: { from: () => ({ download: async (key: string) => ({ data: files[key] ? new Blob([new Uint8Array(files[key]!)]) : null }) }) },
    }
    const faces = await loadSheetFaces(service as never, { workspaceId: 'ws', brandKitId: 'kit', role: 'heading' })
    expect(faces.filter((f) => f.kind === 'upload').map((f) => f.fontId)).toEqual(['up-static'])
  })

  it('ENG-1778: never offers a capitals-only face for body text', async () => {
    const catalog = [
      { id: 'bebas', family_key: 'bebasneue', family_name: 'Bebas Neue', category: 'condensed_sans', font_weight: 400 },
      { id: 'oswald', family_key: 'oswald', family_name: 'Oswald', category: 'condensed_sans', font_weight: 400 },
    ]
    const service = {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        for (const op of ['select', 'eq', 'order', 'limit']) chain[op] = () => chain
        chain.then = (resolve: (value: unknown) => void) => resolve({ data: table === 'system_font_catalog' ? catalog : [], error: null })
        return chain
      },
      storage: { from: () => ({ download: async () => ({ data: null }) }) },
    }
    const ids = async (role: 'heading' | 'body') => (await loadSheetFaces(service as never, { workspaceId: 'ws', brandKitId: 'kit', role })).map((f) => f.fontId)
    expect(await ids('heading')).toEqual(['bebas', 'oswald'])
    expect(await ids('body')).toEqual(['oswald'])
  })
})
