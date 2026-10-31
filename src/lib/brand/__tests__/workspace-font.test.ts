import { describe, expect, it, vi } from 'vitest'
import { chooseExactFontRow, chooseWorkspaceFontRow, loadWorkspaceFont } from '../workspace-font'

const rows = [
  { family_name: 'Inter', family_key: 'inter', storage_path: 'inter.ttf', mime_type: 'font/ttf', font_weight: 400, validation_metadata: { role: 'heading' } },
  { family_name: 'Bebas Neue', family_key: 'bebasneue', detected_aliases: ['BebasNeue-Regular'], storage_path: 'bebas.ttf', mime_type: 'font/ttf', font_weight: 400 },
  { family_name: 'Bebas Neue', family_key: 'bebasneue', detected_aliases: ['BebasNeue-Bold'], storage_path: 'bebas-bold.ttf', mime_type: 'font/ttf', font_weight: 700 },
]

describe('chooseWorkspaceFontRow', () => {
  it('prefers an exact requested family or alias over the role fallback', () => {
    expect(chooseWorkspaceFontRow(rows, 'Bebas Neue, sans-serif')?.family_name).toBe('Bebas Neue')
  })

  it('uses the explicit heading fallback when detection is only a generic stack', () => {
    expect(chooseWorkspaceFontRow(rows, 'Arial, Helvetica, sans-serif')?.family_name).toBe('Inter')
  })

  it('chooses the closest real face weight within a matched family', () => {
    expect(chooseWorkspaceFontRow(rows, 'Bebas Neue', 'heading', 700)?.storage_path).toBe('bebas-bold.ttf')
  })

  it('does not treat a role fallback as an exact family match', () => {
    expect(chooseExactFontRow(rows, 'Arial, Helvetica, sans-serif')).toBeNull()
  })
})

type FontFixtureRow = {
  id?: string
  family_name: string
  family_key: string
  storage_path: string
  mime_type: string
  font_weight: number
  status?: string
  detected_aliases?: string[]
  validation_metadata?: { role?: string }
}

function fontClient(catalogRows: FontFixtureRow[], selection: Record<string, unknown> | null = null) {
  const from = vi.fn((table: string) => {
    const filters = new Map<string, unknown>()
    const inFilters = new Map<string, unknown[]>()
    const filtered = () => table === 'system_font_catalog'
      ? catalogRows.filter((row) =>
          [...filters.entries()].every(([key, value]) => (row as Record<string, unknown>)[key] === value) &&
          [...inFilters.entries()].every(([key, values]) => values.includes((row as Record<string, unknown>)[key])),
        )
      : []
    const query: Record<string, unknown> = {}
    query.select = vi.fn(() => query)
    query.eq = vi.fn((key: string, value: unknown) => { filters.set(key, value); return query })
    query.in = vi.fn((key: string, values: unknown[]) => { inFilters.set(key, values); return query })
    query.order = vi.fn(async () => ({ data: filtered(), error: null }))
    query.maybeSingle = vi.fn(async () => ({
      data: table === 'brand_kit_font_selections' ? selection : table === 'system_font_catalog' ? filtered()[0] ?? null : null,
      error: null,
    }))
    query.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve({ data: filtered(), error: null }).then(resolve, reject)
    return query
  })
  return {
    from,
    storage: {
      from: vi.fn(() => ({
        download: vi.fn(async () => ({ data: new Blob(['font-bytes'], { type: 'font/ttf' }), error: null })),
      })),
    },
  }
}

describe('loadWorkspaceFont automatic system catalogue resolution', () => {
  const catalog = [
    { family_name: 'Saira SemiCondensed', family_key: 'sairasemicondensed', storage_path: '_catalog/saira-700.ttf', mime_type: 'font/ttf', font_weight: 700, status: 'active' },
    { family_name: 'Saira SemiCondensed', family_key: 'sairasemicondensed', storage_path: '_catalog/saira-800.ttf', mime_type: 'font/ttf', font_weight: 800, status: 'active' },
  ]

  it('downloads an exact detected family from the licensed catalogue automatically', async () => {
    const client = fontClient(catalog)
    const font = await loadWorkspaceFont(client as never, 'workspace-1', 'heading', 'Saira SemiCondensed', 800)

    expect(font).toMatchObject({
      family: 'Saira SemiCondensed',
      file: '_catalog/saira-800.ttf',
      source: 'system_catalog',
      selectionSource: 'detector',
      confidence: 1,
      exact: true,
      weight: 800,
    })
    expect(font?.fallbackReason).toBeUndefined()
    expect(font?.dataUrl).toMatch(/^data:font\/ttf;base64,/)
  })

  it('ENG-1796: a font picked in the finder is the brand\'s chosen font; a detected guess is not', async () => {
    const fraunces = { id: 'cat-fraunces', family_name: 'Fraunces', family_key: 'fraunces', storage_path: '_catalog/fraunces-800.ttf', mime_type: 'font/ttf', font_weight: 800, status: 'active' }
    const picked = await loadWorkspaceFont(
      fontClient([...catalog, fraunces], { system_font_id: 'cat-fraunces', uploaded_font_id: null, selection_source: 'detector', match_confidence: 0.33 }) as never,
      'workspace-1', 'heading', 'Saira SemiCondensed', 800,
    )
    expect(picked).toMatchObject({ family: 'Fraunces', selectionSource: 'detector', confidence: 0.33, chosen: true })

    const guessed = await loadWorkspaceFont(fontClient(catalog) as never, 'workspace-1', 'heading', 'Saira SemiCondensed', 800)
    expect(guessed?.chosen).toBeUndefined()
  })

  it('uses the category family when detection only produced a generic stack', async () => {
    const client = fontClient(catalog)
    const font = await loadWorkspaceFont(
      client as never,
      'workspace-1',
      'heading',
      'Arial Black, Impact, sans-serif',
      800,
      { catalogFallbackFamily: 'Saira SemiCondensed' },
    )

    expect(font).toMatchObject({
      family: 'Saira SemiCondensed',
      source: 'system_catalog',
      selectionSource: 'detector',
      confidence: 0.7,
      exact: false,
      fallbackReason: 'system_catalog_heading_category_fallback',
    })
  })
})
