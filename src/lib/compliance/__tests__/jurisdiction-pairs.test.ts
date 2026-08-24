/**
 * ENG-404 U4 — only APPROVED, current, baseline rulebooks are selectable (R5, R6; KTD3).
 *
 * Each filter gets its own case. Together they are the difference between "an operator can pick a
 * regime" and "an operator can pick a regime whose rules do not exist" — the state that broke the
 * one regulated client in production.
 */
import { describe, it, expect, vi } from 'vitest'
import {
  listSelectableJurisdictionPairs,
  findPair,
  countryName,
} from '@/lib/compliance/jurisdiction-pairs'

type Row = {
  jurisdiction: string
  country_code: string | null
  regulator_code: string | null
  regulator_name: string | null
}

/** Records the filters applied, so a dropped filter fails a test instead of silently widening. */
function fakeClient(rows: Row[]) {
  const filters: Record<string, unknown> = {}
  const builder: Record<string, unknown> = {
    select: () => builder,
    is: (col: string, val: unknown) => {
      filters[`is:${col}`] = val
      return builder
    },
    eq: (col: string, val: unknown) => {
      filters[`eq:${col}`] = val
      return builder
    },
    order: () => builder,
    then: undefined,
  }
  // The final `.order()` is awaited, so make the builder thenable at that point.
  ;(builder as { order: () => unknown }).order = () => ({
    ...builder,
    order: () => Promise.resolve({ data: rows, error: null }),
  })
  return { client: { from: () => builder } as never, filters }
}

const DFSA: Row = {
  jurisdiction: 'AE-DFSA',
  country_code: 'AE',
  regulator_code: 'DFSA',
  regulator_name: 'Dubai Financial Services Authority',
}
// The UAE's federal mainland regulator. The Securities and Commodities Authority (SCA) it replaced
// was dissolved on 1 January 2026, so a fixture named SCA would teach the wrong market structure to
// whoever reads this file next.
const CMA: Row = {
  jurisdiction: 'AE-CMA',
  country_code: 'AE',
  regulator_code: 'CMA',
  regulator_name: 'Capital Market Authority',
}
const MAS: Row = {
  jurisdiction: 'SG-MAS',
  country_code: 'SG',
  regulator_code: 'MAS',
  regulator_name: 'Monetary Authority of Singapore',
}

describe('listSelectableJurisdictionPairs', () => {
  it('groups approved regulators under their country', async () => {
    const { client } = fakeClient([CMA, DFSA, MAS])
    const pairs = await listSelectableJurisdictionPairs(client)

    expect(pairs.map((c) => c.countryName)).toEqual(['Singapore', 'United Arab Emirates'])
    const uae = pairs.find((c) => c.countryCode === 'AE')!
    expect(uae.regulators.map((r) => r.jurisdictionKey)).toEqual(['AE-CMA', 'AE-DFSA'])
    expect(uae.regulators.map((r) => r.regulatorName)).toEqual([
      'Capital Market Authority',
      'Dubai Financial Services Authority',
    ])
  })

  it('asks the database for baseline + current + approved only', async () => {
    // Each of these three is load-bearing; a dropped one puts an unusable regime in the dropdown.
    const { client, filters } = fakeClient([DFSA])
    await listSelectableJurisdictionPairs(client)

    expect(filters['is:client_workspace_id']).toBeNull()
    expect(filters['eq:is_current']).toBe(true)
    expect(filters['eq:is_approved']).toBe(true)
  })

  it('returns an empty list when nothing is approved — the rollout state', async () => {
    const { client } = fakeClient([])
    expect(await listSelectableJurisdictionPairs(client)).toEqual([])
  })

  it('skips a row with an incomplete pair rather than emptying the whole dropdown', async () => {
    const broken: Row = { ...CMA, regulator_name: null }
    const { client } = fakeClient([DFSA, broken])
    const pairs = await listSelectableJurisdictionPairs(client)
    expect(pairs).toHaveLength(1)
    expect(pairs[0].regulators.map((r) => r.jurisdictionKey)).toEqual(['AE-DFSA'])
  })

  it('renders an unmapped country by its raw code rather than hiding it', async () => {
    const { client } = fakeClient([{ ...DFSA, country_code: 'ZZ' }])
    const pairs = await listSelectableJurisdictionPairs(client)
    expect(pairs[0].countryName).toBe('ZZ')
  })

  it('surfaces a query failure instead of returning an empty (selectable-nothing) list', async () => {
    const client = {
      from: () => ({
        select: () => ({
          is: () => ({
            eq: () => ({
              eq: () => ({
                order: () => ({
                  order: () => Promise.resolve({ data: null, error: { message: 'boom' } }),
                }),
              }),
            }),
          }),
        }),
      }),
    } as never
    await expect(listSelectableJurisdictionPairs(client)).rejects.toThrow(/boom/)
  })

  it('keeps the UAE CMA and the Saudi CMA apart — same acronym, different regulators', () => {
    // A real trap: the UAE's federal CMA (successor to the SCA since 1 January 2026) and Saudi
    // Arabia's CMA (under the Capital Market Law) share a code and regulate different markets under
    // different rulebooks. The COUNTRY prefix in the key is what separates them; keying on the bare
    // regulator code would merge two regulators into one rulebook.
    const saudiCma: Row = {
      jurisdiction: 'SA-CMA',
      country_code: 'SA',
      regulator_code: 'CMA',
      regulator_name: 'Capital Market Authority',
    }
    const { client } = fakeClient([CMA, saudiCma])
    return listSelectableJurisdictionPairs(client).then((pairs) => {
      expect(pairs.map((c) => c.countryCode)).toEqual(['SA', 'AE'])
      expect(findPair(pairs, 'AE-CMA')?.country.countryCode).toBe('AE')
      expect(findPair(pairs, 'SA-CMA')?.country.countryCode).toBe('SA')
    })
  })

  it('the UAE free zones are their own regimes — the federal CMA does not cover them', async () => {
    // DIFC answers to the DFSA and ADGM to the FSRA; neither is regulated by the mainland CMA. So a
    // UAE country pick must offer all three separately rather than collapsing to one "UAE" rulebook.
    const fsra: Row = {
      jurisdiction: 'AE-FSRA',
      country_code: 'AE',
      regulator_code: 'FSRA',
      regulator_name: 'Financial Services Regulatory Authority (ADGM)',
    }
    const { client } = fakeClient([CMA, DFSA, fsra])
    const pairs = await listSelectableJurisdictionPairs(client)
    expect(pairs).toHaveLength(1)
    expect(pairs[0].regulators.map((r) => r.jurisdictionKey)).toEqual([
      'AE-CMA',
      'AE-DFSA',
      'AE-FSRA',
    ])
  })
})

describe('findPair', () => {
  const pairs = [
    {
      countryCode: 'AE',
      countryName: 'United Arab Emirates',
      regulators: [
        { jurisdictionKey: 'AE-DFSA', regulatorCode: 'DFSA', regulatorName: 'DFSA' },
      ],
    },
  ]

  it('finds a selectable key', () => {
    expect(findPair(pairs, 'AE-DFSA')?.regulator.regulatorCode).toBe('DFSA')
  })

  it('refuses a key that is not currently selectable', () => {
    // The exact shape of the production breakage: a value that is not an approved rulebook key.
    expect(findPair(pairs, 'United Arab Emirates (UAE) Mainland')).toBeNull()
    expect(findPair(pairs, 'AE-CMA')).toBeNull()
  })
})

describe('countryName', () => {
  it('names the launch markets and passes anything else through', () => {
    expect(countryName('MY')).toBe('Malaysia')
    expect(countryName('ae')).toBe('United Arab Emirates')
    expect(countryName('ZZ')).toBe('ZZ')
  })
})

// Guard against an accidental widening of the offered markets: KD5 fixes the launch list at eight.
it('offers names for exactly the eight launch markets', () => {
  const named = ['AE', 'SA', 'QA', 'KW', 'BH', 'OM', 'MY', 'SG']
  for (const code of named) expect(countryName(code)).not.toBe(code)
  expect(countryName('US')).toBe('US')
})

it('does not smuggle in a country the query never returned', async () => {
  // Membership comes from approved rulebooks, never from the display-name map.
  const { client } = fakeClient([])
  const pairs = await listSelectableJurisdictionPairs(client)
  expect(pairs).toHaveLength(0)
  vi.clearAllMocks()
})
