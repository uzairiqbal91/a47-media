import { describe, expect, it } from 'vitest'

import { publicationsFromTier1Note } from '../tier1-publications'

/**
 * ENG-638 — the fixtures are the REAL `section_9.region_specific_tier1_sources` values read from
 * production on 2026-09-14, not shapes guessed from the parser. The one that started the ticket is
 * Fintech Futures: seven regulators, printed under "Your brand notes mention … they are not feeds".
 */

const FINTECH_FUTURES =
  'Financial Conduct Authority (FCA) — regulatory filings and enforcement actions\n' +
  'Prudential Regulation Authority (PRA) — licensing decisions and supervisory statements\n' +
  'European Banking Authority (EBA) — MiCA regime guidance and regulatory technical standards\n' +
  'Office of the Comptroller of the Currency (OCC) — US bank charter decisions\n' +
  'Monetary Authority of Singapore (MAS) — fintech licensing and regulatory frameworks\n' +
  'Companies House (UK) — corporate filings and accounts\n' +
  'SEC EDGAR — US public company filings'

const THR =
  'United States: Wall Street Journal, New York Times, Bloomberg, Reuters, Associated Press, Washington Post, Variety, Deadline Hollywood\n\n' +
  'United Kingdom: Financial Times, BBC, The Guardian, Reuters, The Economist, Screen International\n\n' +
  'Global Entertainment Trade: Variety, Deadline, Box Office Mojo, IMDb Pro\n\n' +
  'Box Office Data: Rentrak (primary), Box Office Mojo, The Numbers\n\n' +
  'Wire Services (always tier-1): Reuters, Associated Press, Agence France-Presse, Bloomberg'

const DAMAN =
  'UAE: WAM (Emirates News Agency), U.AE (Official Portal of the UAE Government), UAE Ministry of Investment, Federal Competitiveness and Statistics Centre, Central Bank of the UAE\n' +
  'GCC/Regional: Government of Dubai (Invest Dubai), Aletihad News Center\n' +
  'Global economic data: U.S. Energy Information Administration (EIA), International Monetary Fund (IMF), Federal Reserve (including regional banks: St. Louis Fed/FRED, New York Fed), U.S. Bureau of Economic Analysis, U.S. Bureau of Labor Statistics, World Gold Council'

const AURUM =
  'Malaysia:\n' +
  '- Bursa Malaysia (official exchange announcements, prospectuses, quarterly reports, annual reports)\n' +
  '- Securities Commission Malaysia (regulatory guidance, enforcement actions, policy statements)\n' +
  '- The Edge Malaysia (corporate/investment/economic reporting)\n' +
  '- BFM 89.9 (business interviews and policy coverage)\n' +
  '- Official company announcements filed with Bursa Malaysia\n' +
  '- Audited financial statements in prospectuses and annual reports\n\n' +
  'Southeast Asia (future expansion):\n' +
  '- Stock exchanges: SGX, SET, IDX, PSE, HOSE\n' +
  '- Regional securities regulators\n' +
  '- Regional business press (The Straits Times, Bangkok Post business section, Jakarta Post business section)\n\n' +
  'Global (for cross-border capital-markets context only):\n' +
  '- Bloomberg, Reuters (for Malaysian IPO/capital-markets coverage)\n' +
  '- Financial Times (for Malaysian/ASEAN capital-markets coverage)'

const SAQIB =
  "Primary source first: the vendor's own documentation, model card, changelog, pricing page, system card or filing. " +
  "A company's own words about its own product outrank any write-up of them. Then: MIT Technology Review, Ars Technica, " +
  'The Verge, Reuters, Financial Times, Bloomberg, Stanford HAI, arXiv and the NIST AI publications. UAE and GCC: WAM, ' +
  "Khaleej Times, Gulf News, The National, AGBI, Wamda, and the UAE Government portal (u.ae) or the regulator's own site " +
  'for anything about rules. Not authoritative on their own: LinkedIn posts, X threads, vendor blogs about competitors, ' +
  'press releases restating a launch, and any outlet aggregating one of the above.'

describe('publicationsFromTier1Note', () => {
  it('⚠ Fintech Futures lists regulators, so the block is hidden', () => {
    expect(publicationsFromTier1Note(FINTECH_FUTURES)).toEqual([])
  })

  it('THR names its trades, cleaned of the region labels, in order, once each', () => {
    const names = publicationsFromTier1Note(THR)
    expect(names.slice(0, 4)).toEqual([
      'Wall Street Journal',
      'New York Times',
      'Bloomberg',
      'Reuters',
    ])
    expect(names).toContain('Variety')
    expect(names).toContain('Deadline Hollywood')
    expect(names).toContain('Screen International')
    // "Variety" and "Reuters" appear in three groups of the book; the client is told once.
    expect(names.filter((name) => name === 'Variety')).toHaveLength(1)
    expect(names.filter((name) => name === 'Reuters')).toHaveLength(1)
    // A region label is never a name.
    expect(names.some((name) => /^United/.test(name))).toBe(false)
  })

  it('keeps the news agencies and drops the ministries, banks and statistics bureaus', () => {
    expect(publicationsFromTier1Note(DAMAN)).toEqual([
      'WAM',
      'Aletihad News Center',
    ])
  })

  it('reads bullet lists: keeps the papers, drops the exchange, the regulator and the filings', () => {
    const names = publicationsFromTier1Note(AURUM)
    expect(names).toContain('The Edge Malaysia')
    expect(names).toContain('BFM 89.9')
    expect(names).toContain('Bangkok Post business section')
    expect(names).toContain('Bloomberg')
    expect(names).toContain('Financial Times')
    expect(names.some((name) => /Bursa|Securities Commission|prospectus|announcement|regulator/i.test(name))).toBe(false)
  })

  it('reads prose: names the outlets and leaves out documentation, blogs and press releases', () => {
    const names = publicationsFromTier1Note(SAQIB)
    expect(names).toEqual(
      expect.arrayContaining(['MIT Technology Review', 'Ars Technica', 'The Verge', 'Reuters', 'Financial Times', 'Bloomberg', 'WAM', 'Khaleej Times', 'Gulf News', 'The National', 'AGBI', 'Wamda']),
    )
    expect(names.some((name) => /documentation|blog|release|LinkedIn|threads/i.test(name))).toBe(false)
  })

  it('reads a bare URL as its host', () => {
    expect(publicationsFromTier1Note('https://www.thenationalnews.com/ ')).toEqual(['thenationalnews.com'])
  })

  it('reads markdown headings and a plain comma list', () => {
    expect(publicationsFromTier1Note('**UAE / GCC:** Khaleej Times, Gulf News')).toEqual(['Khaleej Times', 'Gulf News'])
    expect(publicationsFromTier1Note('  The National  ')).toEqual(['The National'])
  })

  it('answers nothing for nothing', () => {
    expect(publicationsFromTier1Note(null)).toEqual([])
    expect(publicationsFromTier1Note('')).toEqual([])
    expect(publicationsFromTier1Note('   \n  ')).toEqual([])
  })
})
