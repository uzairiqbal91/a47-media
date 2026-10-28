/**
 * ENG-1551 — a brand book read into values with their pages, and each value accepted, edited or
 * ignored: colours and fonts applied to the brand, tone left to the House Lens review.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { callOpenRouterPdf } = vi.hoisted(() => ({ callOpenRouterPdf: vi.fn() }))
vi.mock('@/lib/ai/openrouter', async (orig) => ({ ...(await orig<typeof import('@/lib/ai/openrouter')>()), callOpenRouterPdf }))

import { decideBrandBookValue, matchFont, parseBrandBookDecision, readBrandBookPdf, runBrandBookReading, startBrandBookReading, toValues, type BrandBookValue, type FontCandidates } from '../brand-book'

/** What Gemini 4 Argon returned for the 7-page test book (28 Oct), plus a few things it must not keep. */
const REPLY = {
  colours: [
    { name: 'Harbour Navy', hex: '#0B2545', rgb: '11 37 69', cmyk: '100 80 30 60', pantone: '289 C', role: 'primary', page: 4, read: 'printed' },
    { name: 'Coral', hex: '#ef6f6c', role: 'secondary', page: 5, read: 'printed' },
    { name: 'Signal', hex: '#F0C251', role: 'accent', page: 7, read: 'from_swatch' },
    { name: 'Navy again', hex: '#0b2545', role: 'primary', page: 4, read: 'printed' },
    { name: 'Off the end', hex: '#123456', role: 'accent', page: 40, read: 'printed' },
    { name: 'Swatch only', hex: null, role: 'neutral', page: 7, read: 'printed' },
  ],
  fonts: [
    { family: 'Playfair Display', weights: ['Bold'], role: 'heading', page: 6 },
    { family: 'Inter', weights: ['Regular', 'SemiBold'], role: 'body', page: 6 },
    { family: 'Harbour Sans', weights: [], role: 'other', page: 6 },
  ],
  logo: {
    clearSpace: { text: 'Keep clear space equal to the height of the H.', page: 3 },
    minimumSize: { text: 'Never smaller than 24 px.', page: 3 },
    donts: [{ text: 'Do not stretch the logo.', page: 3 }, { text: '', page: 3 }],
  },
  tone: [{ text: 'We sound warm, plain-spoken and confident.', page: 2 }],
}
const FONTS: FontCandidates = {
  catalog: [
    { id: 'cat-playfair', family_name: 'Playfair Display', font_weight: 400 },
    { id: 'cat-inter', family_name: 'Inter', font_weight: 400 },
  ],
  uploads: [{ id: 'up-inter-700', family_name: 'inter', font_weight: 700 }],
}

describe('toValues', () => {
  const values = toValues(REPLY, { pageCount: 7, fonts: FONTS })
  const byKind = (kind: string) => values.filter((v) => v.kind === kind)

  it('keeps each colour once, with its page and codes, and marks an estimated swatch as suggested', () => {
    expect(byKind('colour').map((v) => [v.colour!.name, v.colour!.hex, v.page, v.reliability])).toEqual([
      ['Harbour Navy', '#0B2545', 4, 'read'],
      ['Coral', '#EF6F6C', 5, 'read'],
      ['Signal', '#F0C251', 7, 'suggested'],
      ['Swatch only', null, 7, 'suggested'],
    ])
    expect(byKind('colour')[0]!.colour).toMatchObject({ rgb: '11 37 69', cmyk: '100 80 30 60', pantone: '289 C', role: 'primary', read: 'printed', appliedAs: null })
  })

  it('matches each font to one the brand can use, its own upload first', () => {
    expect(byKind('font').map((v) => [v.font!.family, v.font!.role, v.font!.match?.fontId ?? null])).toEqual([
      ['Playfair Display', 'heading', 'cat-playfair'],
      ['Inter', 'body', 'up-inter-700'],
      ['Harbour Sans', 'other', null],
    ])
  })

  it('keeps logo rules and tone with their pages; clear space and minimum size are only suggested', () => {
    expect(values.filter((v) => v.text).map((v) => [v.kind, v.page, v.reliability])).toEqual([
      ['logo_clear_space', 3, 'suggested'],
      ['logo_minimum_size', 3, 'suggested'],
      ['logo_dont', 3, 'read'],
      ['tone', 2, 'read'],
    ])
    expect(new Set(values.map((v) => v.id)).size).toBe(values.length)
    expect(values.every((v) => v.decision.state === 'open')).toBe(true)
  })

  it('reads a code given without its #, and lists a repeated font once', () => {
    const tidy = toValues({ colours: [{ name: 'Navy', hex: ' 0B2545 ', role: 'primary', page: 1, read: 'printed' }], fonts: [{ family: 'Inter', role: 'body', page: 2 }, { family: 'inter', role: 'body', page: 3 }] }, { pageCount: 5, fonts: FONTS })
    expect(tidy.map((v) => v.colour?.hex ?? v.font?.family)).toEqual(['#0B2545', 'Inter'])
  })

  it('survives a reply that is missing parts', () => {
    expect(toValues({}, { pageCount: null, fonts: { catalog: [], uploads: [] } })).toEqual([])
  })
})

describe('matchFont', () => {
  it('ignores case and spacing, and picks the weight nearest the role', () => {
    const fonts: FontCandidates = { catalog: [{ id: 'a', family_name: 'Source Serif 4', font_weight: 400 }, { id: 'b', family_name: 'Source Serif 4', font_weight: 700 }], uploads: [] }
    expect(matchFont('source serif 4', 'heading', fonts)?.fontId).toBe('b')
    expect(matchFont('SourceSerif4', 'body', fonts)?.fontId).toBe('a')
    expect(matchFont('Source Sans 3', 'body', fonts)).toBeNull()
  })
})

describe('readBrandBookPdf', () => {
  beforeEach(() => {
    callOpenRouterPdf.mockReset()
  })

  it('sends the PDF itself to Gemini 4 Argon', async () => {
    callOpenRouterPdf.mockResolvedValue({ content: JSON.stringify(REPLY), finishReason: 'stop' })
    expect(await readBrandBookPdf(Buffer.from('%PDF-1.7'))).toMatchObject({ fonts: REPLY.fonts })
    const [, pdf, , options] = callOpenRouterPdf.mock.calls[0]!
    expect(pdf).toEqual({ base64: Buffer.from('%PDF-1.7').toString('base64'), filename: 'brand-book.pdf' })
    expect(options).toMatchObject({ model: 'google/gemini-4-argon', tag: 'brand-book.read' })
  })

  it('refuses a reply that was cut short', async () => {
    callOpenRouterPdf.mockResolvedValue({ content: '{"colours":[{"name":"Na', finishReason: 'length' })
    await expect(readBrandBookPdf(Buffer.from('%PDF'))).rejects.toThrow('too long')
  })
})

type Result = { data?: unknown; error?: { message: string; code?: string } | null }

/** A fake service client: each table answers the queue of results given for it, in order. */
function fakeService(tables: Record<string, Result[]>, file: Buffer | null = Buffer.from('%PDF-1.7')) {
  const calls: Array<{ table: string; op: string; args: unknown[] }> = []
  const rpcs: Array<[string, Record<string, unknown>]> = []
  const client = {
    rpc: async (name: string, args: Record<string, unknown>) => { rpcs.push([name, args]); return { data: { [args.p_role as string]: args.p_hex }, error: null } },
    from(table: string) {
      const queue = tables[table] ?? []
      const chain: Record<string, unknown> = {}
      for (const op of ['select', 'update', 'insert', 'upsert', 'eq', 'lt', 'order', 'limit']) {
        chain[op] = (...args: unknown[]) => { calls.push({ table, op, args }); return chain }
      }
      chain.maybeSingle = async () => queue.shift() ?? { data: null, error: null }
      chain.single = async () => queue.shift() ?? { data: null, error: null }
      chain.then = (resolve: (value: Result) => void) => resolve(queue.shift() ?? { data: null, error: null })
      return chain
    },
    storage: { from: () => ({ download: async () => ({ data: file ? new Blob([new Uint8Array(file)]) : null }) }) },
  }
  const written = (table: string, op: string) => calls.filter((c) => c.table === table && c.op === op).map((c) => c.args[0] as Record<string, unknown>)
  return { client: client as never, calls, written, rpcs }
}

const SHELF_PDF = { id: 'item-1', title: 'Harbour brand book.pdf', storage_path: 'ws/abc.pdf', page_count: 7, file_kind: 'pdf' }
const base = { workspaceId: 'ws', brandKitId: 'kit' }

describe('startBrandBookReading', () => {
  it('starts on a shelf PDF, after clearing a reading abandoned long ago', async () => {
    const fake = fakeService({ workspace_knowledge_items: [{ data: SHELF_PDF }], brand_book_readings: [{ error: null }, { data: { id: 'reading-1' } }] })
    expect(await startBrandBookReading(fake.client, { ...base, knowledgeItemId: 'item-1', actorUserId: 'staff' })).toEqual({ readingId: 'reading-1' })
    expect(fake.written('brand_book_readings', 'update')[0]).toMatchObject({ status: 'failed' })
    expect(fake.calls.find((c) => c.op === 'lt')!.args[0]).toBe('updated_at')
    expect(fake.written('brand_book_readings', 'insert')[0]).toMatchObject({ knowledge_item_id: 'item-1', document_title: 'Harbour brand book.pdf', page_count: 7, status: 'running' })
  })

  it('refuses while one is running, and anything that is not a PDF on the shelf', async () => {
    const busy = fakeService({ workspace_knowledge_items: [{ data: SHELF_PDF }], brand_book_readings: [{ error: null }, { error: { message: 'dup', code: '23505' } }] })
    expect(await startBrandBookReading(busy.client, { ...base, knowledgeItemId: 'item-1', actorUserId: 'staff' })).toBeNull()
    const docx = fakeService({ workspace_knowledge_items: [{ data: { ...SHELF_PDF, file_kind: 'docx' } }] })
    await expect(startBrandBookReading(docx.client, { ...base, knowledgeItemId: 'item-1', actorUserId: 'staff' })).rejects.toMatchObject({ status: 400 })
  })
})

describe('runBrandBookReading', () => {
  beforeEach(() => {
    callOpenRouterPdf.mockReset()
  })

  it('stores the values it found', async () => {
    callOpenRouterPdf.mockResolvedValue({ content: JSON.stringify(REPLY), finishReason: 'stop' })
    const fake = fakeService({ workspace_knowledge_items: [{ data: SHELF_PDF }], system_font_catalog: [{ data: FONTS.catalog }], brand_kit_fonts: [{ data: [] }], brand_book_readings: [{ error: null }] })
    await runBrandBookReading(fake.client, { ...base, knowledgeItemId: 'item-1', readingId: 'reading-1' })
    const saved = fake.written('brand_book_readings', 'update')[0]!
    expect(saved.status).toBe('ready')
    expect((saved.found_values as BrandBookValue[]).length).toBe(11)
  })

  it('records a failure in plain words', async () => {
    callOpenRouterPdf.mockRejectedValue(new Error('upstream 500'))
    const fake = fakeService({ workspace_knowledge_items: [{ data: SHELF_PDF }], system_font_catalog: [{ data: [] }], brand_kit_fonts: [{ data: [] }], brand_book_readings: [{ error: null }] })
    await runBrandBookReading(fake.client, { ...base, knowledgeItemId: 'item-1', readingId: 'reading-1' })
    const failed = fake.written('brand_book_readings', 'update')[0]!
    expect(failed).toMatchObject({ status: 'failed', error: expect.stringContaining('could not be read') })
    expect(String(failed.error)).not.toContain('upstream')
  })
})

describe('decideBrandBookValue', () => {
  const values = toValues(REPLY, { pageCount: 7, fonts: FONTS })
  const id = (kind: string, n = 0) => values.filter((v) => v.kind === kind)[n]!.id
  const reading = () => ({ data: { id: 'reading-1', status: 'ready', error: null, knowledge_item_id: 'item-1', document_title: 'Book', page_count: 7, found_values: structuredClone(values), updated_at: '2026-10-28T13:00:00Z' } })
  const decide = (client: never, valueId: string, body: unknown) =>
    decideBrandBookValue(client, { ...base, readingId: 'reading-1', valueId, decision: parseBrandBookDecision(body)!, actorUserId: 'staff' })

  it('accepting a colour sets it in its role, in place in the database', async () => {
    const fake = fakeService({ brand_book_readings: [reading(), { data: [{ id: 'reading-1' }] }] })
    const value = await decide(fake.client, id('colour'), { action: 'accept' })
    expect(fake.rpcs).toEqual([['brand_kit_set_color_override', { p_brand_kit_id: 'kit', p_role: 'primary', p_hex: '#0B2545' }]])
    expect(value).toMatchObject({ decision: { state: 'accepted', by: 'staff' }, colour: { appliedAs: 'primary' } })
    // Saved only over the version read.
    expect(fake.calls.filter((c) => c.table === 'brand_book_readings' && c.op === 'eq').map((c) => c.args)).toContainEqual(['updated_at', '2026-10-28T13:00:00Z'])
  })

  it('an edited colour saves the corrected code; a neutral one needs its role', async () => {
    const edited = fakeService({ brand_book_readings: [reading(), { data: [{ id: 'reading-1' }] }] })
    expect(await decide(edited.client, id('colour', 2), { action: 'edit', hex: '#f2c14e', colourRole: 'accent' })).toMatchObject({ decision: { state: 'edited' }, colour: { hex: '#F2C14E', appliedAs: 'accent' } })
    expect(edited.rpcs[0]![1]).toMatchObject({ p_role: 'accent', p_hex: '#f2c14e' })
    const neutral = fakeService({ brand_book_readings: [reading()] })
    await expect(decide(neutral.client, id('colour', 3), { action: 'edit', hex: '#EEE4D2' })).rejects.toMatchObject({ status: 400 })
    expect(neutral.rpcs).toEqual([])
  })

  it('a colour applied in a role takes the mark off the colour that held it, and stays applied', async () => {
    const found = structuredClone(values)
    found.find((v) => v.id === id('colour'))!.colour!.appliedAs = 'primary'
    found.find((v) => v.id === id('colour'))!.decision = { state: 'accepted', at: '2026-10-28T13:00:00Z' }
    const held = { data: { ...reading().data, found_values: found } }
    const fake = fakeService({ brand_book_readings: [held, { data: [{ id: 'reading-1' }] }] })
    await decide(fake.client, id('colour', 1), { action: 'accept', colourRole: 'primary' })
    const saved = fake.written('brand_book_readings', 'update')[0]!.found_values as BrandBookValue[]
    expect(saved.filter((v) => v.colour?.appliedAs === 'primary').map((v) => v.id)).toEqual([id('colour', 1)])
    const again = fakeService({ brand_book_readings: [{ data: { ...held.data } }] })
    await expect(decide(again.client, id('colour'), { action: 'ignore' })).rejects.toMatchObject({ status: 409 })
  })

  it('accepting a font saves it for its role, from the brand book', async () => {
    const fake = fakeService({ brand_book_readings: [reading(), { data: [{ id: 'reading-1' }] }], brand_kit_font_selections: [{ error: null }] })
    await decide(fake.client, id('font'), { action: 'accept' })
    expect(fake.written('brand_kit_font_selections', 'upsert')[0]).toMatchObject({ role: 'heading', system_font_id: 'cat-playfair', uploaded_font_id: null, detection_metadata: { from: 'brand_book', readingId: 'reading-1', page: 6 } })
  })

  it('a font we do not carry is refused until staff choose one', async () => {
    const values2 = toValues({ fonts: [{ family: 'Harbour Grotesk', role: 'body', page: 6 }] }, { pageCount: 7, fonts: FONTS })
    const fake = fakeService({ brand_book_readings: [{ data: { ...reading().data, found_values: values2 } }] })
    await expect(decide(fake.client, values2[0]!.id, { action: 'accept' })).rejects.toMatchObject({ status: 409 })
  })

  it('tone is left to the House Lens review, and can only be ignored here', async () => {
    const fake = fakeService({ brand_book_readings: [reading()] })
    await expect(decide(fake.client, id('tone'), { action: 'accept' })).rejects.toMatchObject({ status: 400, message: expect.stringContaining('House Lens') })
    const ignored = fakeService({ brand_book_readings: [reading(), { data: [{ id: 'reading-1' }] }] })
    expect(await decide(ignored.client, id('tone'), { action: 'ignore' })).toMatchObject({ decision: { state: 'ignored' } })
  })

  it('refuses when someone else changed the reading first', async () => {
    const fake = fakeService({ brand_book_readings: [reading(), { data: [] }] })
    await expect(decide(fake.client, id('logo_dont'), { action: 'accept' })).rejects.toMatchObject({ status: 409 })
  })
})
