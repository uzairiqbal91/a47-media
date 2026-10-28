/**
 * ENG-1552 — storing and reading a brand's "find my fonts" run.
 */
import { describe, expect, it, vi } from 'vitest'

const { findBrandFonts, renderInFace } = vi.hoisted(() => ({ findBrandFonts: vi.fn(), renderInFace: vi.fn() }))
vi.mock('@/lib/brand/font-finder', () => ({ findBrandFonts, renderInFace, sheetWords: (t: string) => t }))

import { claimFontSuggestions, readFontSuggestions, runFontSuggestions, suggestedMatch, SUGGESTIONS_STALE_MS } from '../font-suggestions'

type Result = { data?: unknown; error?: { message: string; code?: string } | null }

/** A fake service client: each table answers the queue of results given for it, in order. */
function fakeService(tables: Record<string, Result[]>, signed: string[] = []) {
  const calls: Array<{ table: string; op: string; args: unknown[] }> = []
  const uploaded: string[] = []
  const removed: string[] = []
  const client = {
    from(table: string) {
      const queue = tables[table] ?? []
      const chain: Record<string, unknown> = {}
      for (const op of ['select', 'update', 'insert', 'eq', 'or', 'in', 'order', 'limit']) {
        chain[op] = (...args: unknown[]) => { calls.push({ table, op, args }); return chain }
      }
      chain.maybeSingle = async () => queue.shift() ?? { data: null, error: null }
      chain.then = (resolve: (value: Result) => void) => resolve(queue.shift() ?? { data: null, error: null })
      return chain
    },
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => ({ data: paths.filter((p) => signed.includes(p)).map((path) => ({ path, signedUrl: `https://signed/${path}` })) }),
        upload: async (path: string) => { uploaded.push(path); return { error: null } },
        remove: async (paths: string[]) => { removed.push(...paths); return { error: null } },
      }),
    },
  }
  return { client: client as never, calls, uploaded, removed }
}

const input = { workspaceId: 'ws', brandKitId: 'kit', actorUserId: 'staff' }

describe('claimFontSuggestions', () => {
  it('takes over a finished or abandoned run', async () => {
    const { client, calls } = fakeService({ brand_font_suggestions: [{ data: [{ brand_kit_id: 'kit' }], error: null }] })
    expect(await claimFontSuggestions(client, input)).toBe(true)
    const or = calls.find((call) => call.op === 'or')!.args[0] as string
    expect(or).toMatch(/^status\.neq\.running,updated_at\.lt\.\d{4}-/)
  })

  it('starts the first run, and refuses while another is running', async () => {
    const first = fakeService({ brand_font_suggestions: [{ data: [], error: null }, { error: null }] })
    expect(await claimFontSuggestions(first.client, input)).toBe(true)
    expect(first.calls.some((call) => call.op === 'insert')).toBe(true)
    const busy = fakeService({ brand_font_suggestions: [{ data: [], error: null }, { error: { message: 'duplicate', code: '23505' } }] })
    expect(await claimFontSuggestions(busy.client, input)).toBe(false)
  })
})

const stored = {
  heading: {
    samples: [{ cropPath: 'ws/kit/font-suggestions/r/heading-sample-0.png', text: 'GOLD HITS', from: { kind: 'instagram', label: 'https://instagram.com/p/1', postedAt: '2026-10-27T00:00:00Z' }, assetId: 'asset-1' }],
    matches: [
      { fontId: 'cat-anton', kind: 'catalog', family: 'Anton', category: 'condensed_sans', weight: 400, confidence: 0.89, closeness: 'closest', previewPath: 'ws/kit/font-suggestions/r/heading-match-0.png' },
      { fontId: 'up-1', kind: 'upload', family: 'House Sans', category: 'upload', weight: 700, confidence: 0.5, closeness: 'loose', previewPath: null },
    ],
  },
  body: null,
}

describe('readFontSuggestions', () => {
  it('says none before the first run', async () => {
    const { client } = fakeService({})
    expect(await readFontSuggestions(client, input)).toMatchObject({ status: 'none', roles: { heading: null, body: null } })
  })

  it('reports a run that stopped without finishing as failed', async () => {
    const old = new Date(Date.now() - SUGGESTIONS_STALE_MS - 1000).toISOString()
    const { client } = fakeService({ brand_font_suggestions: [{ data: { status: 'running', error: null, pictures_read: 2, result: {}, updated_at: old } }] })
    expect(await readFontSuggestions(client, input)).toMatchObject({ status: 'failed', error: expect.stringContaining('stopped'), picturesRead: 2 })
  })

  it('gives each sample and match a signed picture, and the font chosen today', async () => {
    const { client } = fakeService({
      brand_font_suggestions: [{ data: { status: 'ready', error: null, pictures_read: 6, result: stored, updated_at: '2026-10-28T12:00:00Z' } }],
      brand_kit_font_selections: [{ data: [{ role: 'heading', system_font_id: 'cat-anton', uploaded_font_id: null, selection_source: 'detector' }] }],
      system_font_catalog: [{ data: [{ id: 'cat-anton', family_name: 'Anton' }] }],
    }, ['ws/kit/font-suggestions/r/heading-sample-0.png', 'ws/kit/font-suggestions/r/heading-match-0.png'])
    const view = await readFontSuggestions(client, input)
    expect(view.status).toBe('ready')
    expect(view.roles.heading?.samples).toEqual([{ imageUrl: 'https://signed/ws/kit/font-suggestions/r/heading-sample-0.png', text: 'GOLD HITS', from: stored.heading.samples[0]!.from }])
    expect(view.roles.heading?.matches.map((m) => [m.family, m.closeness, m.previewUrl])).toEqual([
      ['Anton', 'closest', 'https://signed/ws/kit/font-suggestions/r/heading-match-0.png'],
      ['House Sans', 'loose', null],
    ])
    expect(view.roles.heading?.matches[0]).not.toHaveProperty('previewPath')
    expect(view.roles.heading?.current).toEqual({ fontId: 'cat-anton', kind: 'catalog', family: 'Anton', source: 'detector' })
    expect(view.roles.body).toBeNull()
  })
})

describe('suggestedMatch', () => {
  it('finds a suggested font with its rank and the samples behind it', async () => {
    const { client } = fakeService({ brand_font_suggestions: [{ data: { status: 'ready', result: stored } }] })
    expect(await suggestedMatch(client, { ...input, role: 'heading', fontId: 'up-1' })).toEqual({ match: stored.heading.matches[1], rank: 2, samples: ['asset-1'] })
  })

  it('refuses a font not suggested for that role, or a run that is not ready', async () => {
    const ready = () => fakeService({ brand_font_suggestions: [{ data: { status: 'ready', result: stored } }] }).client
    expect(await suggestedMatch(ready(), { ...input, role: 'heading', fontId: 'cat-inter' })).toBeNull()
    expect(await suggestedMatch(ready(), { ...input, role: 'body', fontId: 'cat-anton' })).toBeNull()
    const running = fakeService({ brand_font_suggestions: [{ data: { status: 'running', result: stored } }] }).client
    expect(await suggestedMatch(running, { ...input, role: 'heading', fontId: 'cat-anton' })).toBeNull()
  })
})


describe('runFontSuggestions', () => {
  const face = { fontId: 'cat-anton', kind: 'catalog', family: 'Anton', category: 'condensed_sans', weight: 400, data: Buffer.alloc(0) }
  const found = {
    picturesRead: 5,
    roles: {
      heading: {
        samples: [{ role: 'heading', text: 'GOLD HITS', box: { x: 0, y: 0, width: 1, height: 0.1 }, crop: Buffer.from('crop'), picture: { assetId: 'asset-1', storagePath: 'p', from: { kind: 'instagram', label: 'post', postedAt: null } } }],
        matches: [{ face, confidence: 1, closeness: 'closest' }],
      },
      body: null,
    },
  }

  it('stores the crops and previews in a new folder, saves the result, then removes the last run\'s files', async () => {
    findBrandFonts.mockResolvedValue(found)
    renderInFace.mockResolvedValue(Buffer.from('preview'))
    const fake = fakeService({ brand_font_suggestions: [{ data: { result: stored } }, { error: null }] })
    await runFontSuggestions(fake.client, { workspaceId: 'ws', brandKitId: 'kit' })
    expect(fake.uploaded).toHaveLength(2)
    expect(fake.uploaded[0]).toMatch(/^ws\/kit\/font-suggestions\/[0-9a-f-]{36}\/heading-sample-0\.png$/)
    const saved = fake.calls.filter((call) => call.op === 'update').map((call) => call.args[0] as Record<string, unknown>).find((row) => row.status === 'ready')!
    expect(saved).toMatchObject({ pictures_read: 5, result: { heading: { matches: [{ fontId: 'cat-anton', confidence: 1, closeness: 'closest' }] }, body: null } })
    expect(fake.removed).toEqual(['ws/kit/font-suggestions/r/heading-sample-0.png', 'ws/kit/font-suggestions/r/heading-match-0.png'])
    expect(fake.removed.some((path) => fake.uploaded.includes(path))).toBe(false)
  })

  it('records a failed run in plain words and keeps the last run\'s files', async () => {
    findBrandFonts.mockRejectedValue(new Error('vision down'))
    const fake = fakeService({ brand_font_suggestions: [{ data: { result: stored } }, { error: null }] })
    await runFontSuggestions(fake.client, { workspaceId: 'ws', brandKitId: 'kit' })
    const failed = fake.calls.filter((call) => call.op === 'update').map((call) => call.args[0] as Record<string, unknown>).find((row) => row.status === 'failed')!
    expect(failed.error).toMatch(/could not finish/)
    expect(String(failed.error)).not.toContain('vision down')
    expect(fake.removed).toEqual([])
  })
})
