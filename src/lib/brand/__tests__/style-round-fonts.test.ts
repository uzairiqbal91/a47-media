/**
 * ENG-1755 — a round's fonts. Production, 28 Oct: with no font chosen, every round planned
 * Bebas Neue for both headline and body (the first of 30 unordered catalog rows).
 */
import { describe, it, expect } from 'vitest'
import { loadRoundFonts, pickRoundFonts, typographyKind, type CatalogFace } from '../style-round-fonts'

let n = 0
const face = (family: string, category: string, weight = 400, style = 'normal'): CatalogFace => ({
  id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  family_name: family,
  category,
  font_weight: weight,
  font_style: style,
})

// The production catalog's 15 families, a few weights each.
const CATALOG: CatalogFace[] = [
  face('Bebas Neue', 'condensed_sans', 400),
  face('Oswald', 'condensed_sans', 400), face('Oswald', 'condensed_sans', 700),
  face('Anton', 'condensed_sans', 400),
  face('Barlow Condensed', 'condensed_sans', 600),
  face('Roboto Condensed', 'condensed_sans', 700),
  face('Saira SemiCondensed', 'condensed_sans', 600),
  face('Inter', 'sans', 400), face('Inter', 'sans', 700), face('Inter', 'sans', 400, 'italic'),
  face('Montserrat', 'sans', 400), face('Montserrat', 'sans', 800),
  face('Roboto', 'sans', 400),
  face('Open Sans', 'sans', 400),
  face('Archivo', 'sans', 600),
  face('Newsreader', 'serif', 400), face('Newsreader', 'serif', 700),
  face('Source Serif 4', 'serif', 400),
  face('Libre Baskerville', 'serif', 400),
  face('Playfair Display', 'serif', 700),
]
const none = new Map<string, string | null>()
const families = (fonts: ReturnType<typeof pickRoundFonts>) => [fonts?.heading.family_name, fonts?.body.family_name]

describe('pickRoundFonts', () => {
  it('gives a brand with no fonts a headline face and a different, readable body face', () => {
    const fonts = pickRoundFonts({ catalog: CATALOG, selections: none })
    expect(families(fonts)).toEqual(['Bebas Neue', 'Inter'])
    expect(fonts?.body.font_weight).toBe(400)
    expect(fonts?.body.font_style).toBe('normal')
  })

  it('gives the same brand the same pair whatever order the catalog comes back in', () => {
    const shuffled = [...CATALOG].reverse()
    const rotated = [...CATALOG.slice(7), ...CATALOG.slice(0, 7)]
    const first = pickRoundFonts({ catalog: CATALOG, selections: none })
    for (const catalog of [shuffled, rotated]) {
      const again = pickRoundFonts({ catalog, selections: none })
      expect(again?.heading.id).toBe(first?.heading.id)
      expect(again?.body.id).toBe(first?.body.id)
    }
  })

  it('follows the brand description: a family it names, or the kind of type', () => {
    expect(families(pickRoundFonts({ catalog: CATALOG, selections: none, typography: 'Editorial serif headlines, airy' }))).toEqual(['Newsreader', 'Source Serif 4'])
    expect(families(pickRoundFonts({ catalog: CATALOG, selections: none, typography: 'Clean geometric sans-serif, bold weights' }))).toEqual(['Montserrat', 'Inter'])
    expect(families(pickRoundFonts({ catalog: CATALOG, selections: none, typography: 'Big Playfair Display headlines' }))[0]).toBe('Playfair Display')
    // "Inter" inside "interesting" is not a family name.
    expect(families(pickRoundFonts({ catalog: CATALOG, selections: none, typography: 'An interesting, playful look' }))[0]).toBe('Bebas Neue')
  })

  it('reads the description phrase by phrase: headlines from a headline phrase, body from a body phrase', () => {
    const pick = (typography: string) => families(pickRoundFonts({ catalog: CATALOG, selections: none, typography }))
    // The longest name: "Roboto Condensed", not "Roboto".
    expect(pick('Roboto Condensed headlines')).toEqual(['Roboto Condensed', 'Inter'])
    expect(pick('Open Sans body, Oswald headlines')).toEqual(['Oswald', 'Open Sans'])
    expect(pick('Bold sans-serif headlines with serif body copy')).toEqual(['Montserrat', 'Source Serif 4'])
    expect(pick('geometric sans-serif and refined editorial serif')[0]).toBe('Montserrat')
    // Plural too (staging's Preview Smoke Test, 28 Oct): "sans-serifs" is sans, not a serif.
    expect(pick('A versatile mix of clean modern sans-serifs, traditional literary serifs, and casual scripts')[0]).toBe('Montserrat')
    // Not condensed: "narrow tracking" is spacing, and "no condensed fonts" says the opposite.
    expect(pick('Narrow tracking, light weights')[0]).toBe('Bebas Neue')
    expect(pick('No condensed fonts, a modern sans')[0]).toBe('Montserrat')
  })

  it('keeps the fonts the brand chose', () => {
    const playfair = CATALOG.find((row) => row.family_name === 'Playfair Display')!
    const roboto = CATALOG.find((row) => row.family_name === 'Roboto')!
    const fonts = pickRoundFonts({ catalog: CATALOG, selections: new Map([['heading', playfair.id], ['body', roboto.id]]), typography: 'condensed caps' })
    expect([fonts?.heading.id, fonts?.body.id]).toEqual([playfair.id, roboto.id])
  })

  it('never gives the body a condensed display face, even when the catalog lacks the usual ones', () => {
    const thin = CATALOG.filter((row) => !['Inter', 'Roboto', 'Open Sans', 'Montserrat'].includes(row.family_name))
    const fonts = pickRoundFonts({ catalog: thin, selections: none })
    expect(fonts?.heading.family_name).toBe('Bebas Neue')
    expect(['sans', 'serif']).toContain(fonts?.body.category)
  })

  it('reads the kind of type from the brand description', () => {
    expect(typographyKind('modern sans-serif with tight tracking')).toBe('sans')
    expect(typographyKind('classic serif body, condensed caps headlines')).toBe('condensed_sans')
    expect(typographyKind('elegant serif')).toBe('serif')
    expect(typographyKind('')).toBeNull()
  })

  it('has nothing to offer from an empty catalog', () => {
    expect(pickRoundFonts({ catalog: [], selections: none })).toBeNull()
  })
})

describe('loadRoundFonts', () => {
  it('reads every active face and the brand\'s choices, then picks a distinct readable body', async () => {
    const calls: Array<{ table: string; filters: Array<[string, unknown]> }> = []
    const service = {
      from(table: string) {
        const call = { table, filters: [] as Array<[string, unknown]> }
        calls.push(call)
        const rows = table === 'system_font_catalog' ? CATALOG : [{ role: 'body', system_font_id: null }]
        const chain = {
          select: () => chain,
          eq: (column: string, value: unknown) => { call.filters.push([column, value]); return chain },
          order: () => chain,
          limit: () => chain,
          then: (resolve: (value: { data: unknown; error: null }) => void) => resolve({ data: rows, error: null }),
        }
        return chain
      },
    }
    const fonts = await loadRoundFonts(service as never, { brandKitId: 'kit', workspaceId: 'ws', typography: null })
    expect(families(fonts)).toEqual(['Bebas Neue', 'Inter'])
    expect(calls[0]).toMatchObject({ table: 'system_font_catalog', filters: [['status', 'active']] })
    expect(calls[1]).toMatchObject({ table: 'brand_kit_font_selections', filters: [['brand_kit_id', 'kit'], ['client_workspace_id', 'ws']] })
  })
})
