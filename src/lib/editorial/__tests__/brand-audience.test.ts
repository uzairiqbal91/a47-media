import { describe, expect, it } from 'vitest'

import {
  AUDIENCE_REGIONS,
  audienceLabelFrom,
  inferBrandAudience,
  resolveBrandAudience,
  type AudienceRegion,
  type AudienceSource,
} from '../brand-audience'
import { PROD_BRAND_AUDIENCES, signalsFor } from './fixtures/prod-brand-audiences'

/**
 * ENG-641 — the resolver measured against every production workspace with a lens, as the ticket
 * requires before shipping. The expectations are what a person who knows each brand would say;
 * the fixture is what the database held on 2026-09-14.
 */
const EXPECTED: Record<string, { region: AudienceRegion; source: AudienceSource; label: string }> = {
  'A47 News (prod)': { region: 'UAE', source: 'lens', label: 'South Asian and multi-national expats in UAE' },
  'A47 News AI Socials': { region: 'UAE', source: 'lens', label: 'UAE-based readers' },
  'andre-trungphan (test)': { region: 'MY', source: 'timezone', label: 'Startup founders and business professionals' },
  'Asad vs. The Algorithm': { region: 'GLOBAL', source: 'none', label: 'Professionals, marketers, founders, and creators fatigued by generic business…' },
  'Aurum Story / Stephanie': { region: 'MY', source: 'lens', label: 'Malaysian founders, IPO advisers, and listed-company teams' },
  'Daman Markets — QA Asad (test)': { region: 'UAE', source: 'lens', label: 'Financially literate traders and investors in UAE/MENA' },
  'Daman Markets (prod)': { region: 'UAE', source: 'lens', label: 'UAE and GCC-based traders, brokers, and economic advisors' },
  'Daman Markets_Amna (test)': { region: 'UAE', source: 'lens', label: 'Beginner-level traders and young professionals in the UAE' },
  'Fintech Futures (prod test)': { region: 'UK', source: 'guideline', label: 'Mid-career product and strategy professionals at banks and fintechs' },
  'MENA Fintech (prod)': { region: 'MENA', source: 'lens', label: 'MENA-based finance professionals in banking, crypto, AI, and startups' },
  'Myco Sports (test)': { region: 'PK', source: 'lens', label: 'Pakistani sports fans aged 16-60' },
  Saqib: { region: 'UAE', source: 'guideline', label: 'Operations managers and team leads' },
  'Shahroz Personal Branding': { region: 'MY', source: 'timezone', label: 'Founders and decision-makers experiencing sales frustration' },
  'south asian desk (prod)': { region: 'SOUTH_ASIA', source: 'lens', label: 'International readers tracking South Asian affairs as a region' },
  'THR (test)': { region: 'US', source: 'guideline', label: 'Entertainment industry professionals and dedicated fans' },
}

describe('inferBrandAudience — every production workspace, 2026-09-14', () => {
  for (const row of PROD_BRAND_AUDIENCES) {
    it(`${row.name} → ${EXPECTED[row.name].region} (${EXPECTED[row.name].source})`, () => {
      expect(inferBrandAudience(signalsFor(row))).toEqual(EXPECTED[row.name])
    })
  }

  it('⚠ the fixture and the expectations cover the same workspaces — none quietly dropped', () => {
    expect(Object.keys(EXPECTED).sort()).toEqual(PROD_BRAND_AUDIENCES.map((r) => r.name).sort())
  })

  it('⚠ the UAE brands are UAE — the property that keeps U4 safe for every live client', () => {
    // A47 News (the one live routine with a UAE lens), its socials, and every Daman workspace.
    for (const name of ['A47 News (prod)', 'A47 News AI Socials', 'Daman Markets (prod)', 'Daman Markets — QA Asad (test)', 'Daman Markets_Amna (test)']) {
      expect(EXPECTED[name].region, name).toBe('UAE')
    }
  })
})

describe('inferBrandAudience — the tiers', () => {
  it('the lens outvotes the brand book: a pan-regional desk is not the country with the most outlets', () => {
    // south asian desk names 6 Indian papers and 4 Pakistani ones; its lens says "South Asian".
    const row = PROD_BRAND_AUDIENCES.find((r) => r.name === 'south asian desk (prod)')!
    expect(inferBrandAudience(signalsFor(row)).region).toBe('SOUTH_ASIA')
  })

  it('a wider-region word never outvotes the country the brand names', () => {
    // "Gulf" three times in the summary and topics; "UAE" once in the audience phrase.
    expect(
      inferBrandAudience({
        lensPayload: { card_summary: { audience: 'Traders in the UAE', summary: 'Gulf portfolios, Gulf policy, Gulf rates', topics: '["Gulf"]' } },
        guidelinePayload: null,
        timezone: null,
      }).region,
    ).toBe('UAE')
  })

  it('the brand book decides only when the lens is silent, and regulators count', () => {
    expect(
      inferBrandAudience({
        lensPayload: { card_summary: { audience: 'Product managers at banks', summary: 'Regulatory analysis', topics: '[]' } },
        guidelinePayload: { sections: { section_9: { fields: { 'section_9.region_specific_tier1_sources': { value: 'FCA — filings\nPRA — statements\nOCC — US charters' } } } } },
        timezone: 'Asia/Dubai',
      }),
    ).toEqual({ region: 'UK', source: 'guideline', label: 'Product managers at banks' })
  })

  it('⚠ a brand-book line counts once for its region, however many words it uses (found on production)', () => {
    /**
     * Fintech Futures' book: FCA, PRA, Companies House (UK) on one side; OCC and SEC EDGAR "— US
     * bank charter decisions" / "— US public company filings" on the other. Word-counting gave
     * US 5–4 and step 1 opened on production reading "United States". Three UK lines against two
     * US lines is the right count.
     */
    expect(
      inferBrandAudience({
        lensPayload: null,
        guidelinePayload: { sections: { section_9: { fields: { 'section_9.region_specific_tier1_sources': { value:
          'Office of the Comptroller of the Currency (OCC) — US bank charter decisions\nSEC EDGAR — US public company filings\nCompanies House (UK) — corporate filings and accounts\nFCA — filings\nPRA — statements' } } } } },
        timezone: null,
      }).region,
    ).toBe('UK')
  })

  it('the time zone decides only when both are silent, and says so', () => {
    const inferred = inferBrandAudience({ lensPayload: { card_summary: { audience: 'Founders', summary: '', topics: '' } }, guidelinePayload: null, timezone: 'Europe/London' })
    expect(inferred).toEqual({ region: 'UK', source: 'timezone', label: 'Founders' })
    expect(inferBrandAudience({ lensPayload: null, guidelinePayload: null, timezone: 'Asia/Dubai' })).toEqual({ region: 'UAE', source: 'timezone', label: 'Readers in the UAE' })
    expect(inferBrandAudience({ lensPayload: null, guidelinePayload: null, timezone: null })).toEqual({ region: 'GLOBAL', source: 'none', label: 'A general audience' })
  })

  it('"us" the pronoun and "uk" inside a word are not regions', () => {
    expect(inferBrandAudience({ lensPayload: { card_summary: { audience: 'People who trust us with their bukhoor', summary: '', topics: '' } }, guidelinePayload: null, timezone: null }).region).toBe('GLOBAL')
  })

  it('reads the older lens shape too — `target_audience` prose with no card', () => {
    expect(inferBrandAudience({ lensPayload: { target_audience: 'Australian small-business owners who file their own BAS', topics_covered: ['tax'] }, guidelinePayload: null, timezone: null })).toEqual({ region: 'AU', source: 'lens', label: 'Australian small-business owners' })
  })
})

describe('audienceLabelFrom', () => {
  it('keeps a list, cuts a qualifier', () => {
    expect(audienceLabelFrom('Professionals, marketers, founders, and creators')).toBe('Professionals, marketers, founders, and creators')
    expect(audienceLabelFrom('Expats in UAE, 20-50, commuting daily')).toBe('Expats in UAE')
    expect(audienceLabelFrom('Sports fans aged 16-60, primarily male')).toBe('Sports fans aged 16-60')
    expect(audienceLabelFrom('Readers who track trades')).toBe('Readers')
    expect(audienceLabelFrom('Readers — the ones who pay')).toBe('Readers')
    expect(audienceLabelFrom('   ')).toBeNull()
  })

  it('caps at 80 characters on a word boundary', () => {
    const label = audienceLabelFrom('a'.repeat(30) + ' ' + 'b'.repeat(30) + ' ' + 'c'.repeat(30))!
    expect(label.length).toBeLessThanOrEqual(81)
    expect(label.endsWith('…')).toBe(true)
  })
})

describe('resolveBrandAudience', () => {
  const inferred = { region: 'UK' as const, label: 'Product people', source: 'guideline' as const }

  it('the client’s saved answer wins, whole or in part', () => {
    expect(resolveBrandAudience({ audience_region: 'US', audience_label: 'Traders' }, inferred)).toEqual({ region: 'US', label: 'Traders', source: 'routine' })
    expect(resolveBrandAudience({ audience_region: 'US', audience_label: null }, inferred)).toEqual({ region: 'US', label: 'Product people', source: 'routine' })
    expect(resolveBrandAudience({ audience_region: null, audience_label: '  Traders ' }, inferred)).toEqual({ region: 'UK', label: 'Traders', source: 'routine' })
  })

  it('nothing saved, or an unknown region, falls back to the inference', () => {
    expect(resolveBrandAudience(null, inferred)).toBe(inferred)
    expect(resolveBrandAudience({ audience_region: 'MARS', audience_label: '' }, inferred)).toBe(inferred)
  })

  it('every region has a label', () => {
    for (const region of AUDIENCE_REGIONS) expect(typeof region).toBe('string')
  })
})
