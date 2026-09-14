/**
 * ENG-641 — every production workspace with a lens, as read on 2026-09-14: the compact audience
 * phrase and summary from the definitive current lens version, the guideline's tier-1 sources, and
 * the routine's time zone where one exists. The resolver is measured against THESE, not against
 * shapes guessed from the code — the ticket's condition for shipping.
 *
 * ⚠ The tier-1 texts are COMPLETE, not trimmed. The first version of this file cut them at 400
 * characters, which hid "Companies House (UK)" and "SEC EDGAR — US public company filings" from
 * Fintech Futures' entry — and the resolver passed its tests while production read "United States".
 */
export interface ProdBrandAudienceFixture {
  name: string
  test: boolean
  routine: boolean
  timezone: string | null
  audience: string | null
  summary: string | null
  topics: string | null
  tier1: string | null
}

export const PROD_BRAND_AUDIENCES: readonly ProdBrandAudienceFixture[] = [
  {
    name: 'A47 News (prod)', test: false, routine: true, timezone: 'Asia/Dubai',
    audience: 'South Asian and multi-national expats in UAE, 20-50, commuting 30-60 min daily, juggling remittances and visa updates',
    summary: 'The group chat friend who lives in the UAE, deals with the same commute and remittance math, and happens to have the facts straight. Credibility through strict sourcing, voice through lived experience.',
    topics: '["UAE expat life", "Money (remittances, gold)", "Cultural events (cricket, football)", "Daily logistics (visa, commute, rent)"]',
    tier1: 'UAE/GCC: Gulf News, Khaleej Times, The National, WAM (Emirates News Agency), Arab News, Bloomberg Middle East\nGlobal wire services (always tier-1): Reuters, Associated Press, Agence France-Presse, Bloomberg',
  },
  {
    name: 'A47 News AI Socials', test: false, routine: false, timezone: null,
    audience: 'UAE-based readers consuming news in short bursts on social platforms, often in English as a second language',
    summary: 'Smart, reliable newsroom delivering verified UAE and global stories optimized for social media consumption—clear, fast, and accessible without sacrificing editorial accuracy.',
    topics: '["UAE Practical Updates", "Global News", "Business & Tech", "Lifestyle"]',
    tier1: 'UAE: The National, Gulf News, Khaleej Times, WAM (Emirates News Agency)\nGlobal wires: Reuters, Associated Press, Agence France-Presse, BBC\n\nSocial media only when information comes from official verified accounts.',
  },
  {
    name: 'andre-trungphan (test)', test: true, routine: true, timezone: 'Asia/Kuala_Lumpur',
    audience: 'Startup founders and business professionals seeking accessible explanations of complex topics',
    summary: 'Rigorous simplification of business and technology topics through conversational voice, targeting non-technical readers who want to understand how systems work without cognitive overload.',
    topics: '["Business models", "Tech platforms", "Consumer psychology", "Cultural trends through business lens"]',
    tier1: null,
  },
  {
    name: 'Asad vs. The Algorithm', test: true, routine: false, timezone: null,
    audience: 'Professionals, marketers, founders, and creators fatigued by generic business content',
    summary: "A personal voice challenging formulaic content advice with practical principles grounded in Vonnegut's clarity and respect for reader time.",
    topics: '["Content creation", "Digital marketing", "Web3 & AI", "Writing craft"]',
    tier1: null,
  },
  {
    name: 'Aurum Story / Stephanie', test: false, routine: false, timezone: null,
    audience: 'Malaysian founders, IPO advisers, and listed-company teams who want plain answers without sales pitches',
    summary: "The definitive professional voice for Malaysia's IPO and capital-markets ecosystem, explaining the people, process, and disclosed public-market information behind listings with insider credibility and accessible clarity.",
    topics: '["Malaysian IPO Process", "Adviser Ecosystem", "Post-Listing Reality", "Capital Markets Education"]',
    tier1: 'Malaysia:\n- Bursa Malaysia (official exchange announcements, prospectuses, quarterly reports, annual reports)\n- Securities Commission Malaysia (regulatory guidance, enforcement actions, policy statements)\n- The Edge Malaysia (corporate/investment/economic reporting)\n- BFM 89.9 (business interviews and policy coverage)\n- Official company announcements filed with Bursa Malaysia\n- Audited financial statements in prospectuses and annual reports\n\nSoutheast Asia (future expansion):\n- Stock exchanges: SGX, SET, IDX, PSE, HOSE\n- Regional securities regulators\n- Regional business press (The Straits Times, Bangkok Post business section, Jakarta Post business section)\n\nGlobal (for cross-border capital-markets context only):\n- Bloomberg, Reuters (for Malaysian IPO/capital-markets coverage)\n- Financial Times (for Malaysian/ASEAN capital-markets coverage)',
  },
  {
    name: 'Daman Markets — QA Asad (test)', test: true, routine: false, timezone: null,
    audience: 'Financially literate traders and investors in UAE/MENA seeking market context',
    summary: 'Professional market education focused on multi-factor analysis of global financial markets, delivered with institutional neutrality and evidence-based caution for UAE/MENA audience.',
    topics: '["Forex & Currencies", "Commodities & Gold", "Central Bank Policy", "Global Markets"]',
    tier1: null,
  },
  {
    name: 'Daman Markets (prod)', test: false, routine: false, timezone: null,
    audience: 'UAE and GCC-based traders, brokers, and economic advisors who already work with markets, plus newer traders building fluency — served through clarity rather than simplification, have interest in this subject',
    summary: 'An economist walking through a model, in simple language, rather than a reporter breaking news. Explains how markets interpret geopolitical events through oil, inflation, and risk pricing mechanisms relevant to Gulf-based portfolios.',
    topics: '["Geopolitical Risk", "Oil Markets", "Inflation Transmission", "GCC Macro Policy", "Mechanism explainer"]',
    tier1: 'UAE: WAM (Emirates News Agency), U.AE (Official Portal of the UAE Government), UAE Ministry of Investment, Federal Competitiveness and Statistics Centre, Central Bank of the UAE\nGCC/Regional: Government of Dubai (Invest Dubai), Aletihad News Center\nGlobal economic data: U.S. Energy Information Administration (EIA), International Monetary Fund (IMF), Federal Reserve (including regional banks: St. Louis Fed/FRED, New York Fed), U.S. Bureau of Economic Analysis, U.S. Bureau of Labor Statistics, World Gold Council',
  },
  {
    name: 'Daman Markets_Amna (test)', test: true, routine: false, timezone: null,
    audience: 'Beginner-level traders and young professionals in the UAE, primarily Arabic-speaking, building foundational market literacy',
    summary: 'A compliance-bound educational publication that walks beginner and intermediate Gulf-based readers through global macro signals and their regional transmission, using short sentences, definitional openers, and citation-heavy explanations to build market literacy without offering trading advice or pe',
    topics: '["Macro market mechanisms", "FX & rates", "Commodities", "Credit signals", "Gulf transmission channels"]',
    tier1: null,
  },
  {
    name: 'Fintech Futures (prod test)', test: true, routine: true, timezone: 'Asia/Kuala_Lumpur',
    audience: 'Mid-career product and strategy professionals at banks and fintechs',
    summary: 'Rapid intelligence feed for fintech practitioners who need regulatory and balance-sheet analysis stripped of hype, written by a former FCA supervisor for readers who verify claims against filings.',
    topics: '["Payments", "Banking licences", "Buy-now-pay-later", "Stablecoins", "Regulatory frameworks"]',
    tier1: 'Financial Conduct Authority (FCA) — regulatory filings and enforcement actions\nPrudential Regulation Authority (PRA) — licensing decisions and supervisory statements\nEuropean Banking Authority (EBA) — MiCA regime guidance and regulatory technical standards\nOffice of the Comptroller of the Currency (OCC) — US bank charter decisions\nMonetary Authority of Singapore (MAS) — fintech licensing and regulatory frameworks\nCompanies House (UK) — corporate filings and accounts\nSEC EDGAR — US public company filings',
  },
  {
    name: 'MENA Fintech (prod)', test: false, routine: false, timezone: null,
    audience: 'MENA-based finance professionals in banking, crypto, AI, and startups seeking daily ecosystem intelligence',
    summary: 'MENA FinTech News serves as the central intelligence hub for the Middle East fintech ecosystem, delivering verified news, regulatory updates, and funding announcements that inform business decisions while actively facilitating connections between companies, regulators, and industry professionals.',
    topics: '["Funding & Investment", "Regulatory Developments", "Digital Assets & Blockchain", "AI in Financial Services", "Open Banking & Payments"]',
    tier1: 'https://www.thenationalnews.com/ ',
  },
  {
    name: 'Myco Sports (test)', test: true, routine: true, timezone: 'Asia/Kuala_Lumpur',
    audience: 'Pakistani sports fans aged 16-60, primarily male, seeking quick updates or deeper match analysis',
    summary: "Myco Sports is the lead generation engine for a streaming service, delivering match recaps, player profiles, and controversy coverage that positions the publication as Pakistan's go-to cricket information source while driving readers toward free HD streaming on myco.",
    topics: '["Cricket", "Football (Soccer)", "Pakistani Athletes", "Combat Sports"]',
    tier1: 'Pakistan: Dawn, The Express Tribune, Geo News, ARY News, Cricinfo Pakistan, Pakistan Cricket Board official communications\n\nIndia: Cricinfo, Cricbuzz, Times of India (sports), Indian Express (sports), BCCI official communications\n\nUK/International Football: BBC Sport, Sky Sports, The Guardian (sport), ESPN, official Premier League communications\n\nInternational Cricket: ICC official communications, ESPN Cricinfo, Wisden, Reuters (cricket)\n\nCombat Sports: UFC official, ONE Championship official, Karate Combat official, ESPN MMA\n\nWire services (always tier-1): Reuters, Associated Press, Agence France-Presse',
  },
  {
    name: 'Saqib', test: true, routine: true, timezone: 'Asia/Dubai',
    audience: 'Operations managers and team leads who keep a chatbot tab open but use 5% of its capability',
    summary: 'A colleague who tested the tool this morning reports what actually breaks and provides the two-minute fix. No credentials claimed, no hype repeated, no filler.',
    topics: '["AI tool failure modes", "Practical prompts", "Team adoption", "Data hygiene"]',
    tier1: "Primary source first: the vendor's own documentation, model card, changelog, pricing page, system card or filing. A company's own words about its own product outrank any write-up of them. Then: MIT Technology Review, Ars Technica, The Verge, Reuters, Financial Times, Bloomberg, Stanford HAI, arXiv and the NIST AI publications. UAE and GCC: WAM, Khaleej Times, Gulf News, The National, AGBI, Wamda, and the UAE Government portal (u.ae) or the regulator's own site for anything about rules. Not authoritative on their own: LinkedIn posts, X threads, vendor blogs about competitors, press releases restating a launch, and any outlet aggregating one of the above.",
  },
  {
    name: 'Shahroz Personal Branding', test: true, routine: true, timezone: 'Asia/Kuala_Lumpur',
    audience: 'Founders and decision-makers experiencing sales frustration, technically fluent, positioned to authorize spending',
    summary: 'A practitioner\'s guide to sales, AI-enabled execution, and operational efficiency, written by someone who solved these problems first and teaches from hands-on experience rather than theory.',
    topics: '["Sales Execution", "AI Workflows", "Cross-Functional Operations", "Management Principles"]',
    tier1: null,
  },
  {
    name: 'south asian desk (prod)', test: false, routine: false, timezone: null,
    audience: 'International readers tracking South Asian affairs as a region, not country-specific nationals',
    summary: 'Regional news aggregator covering South Asia through neutral multi-source verification, prioritizing internationally relevant stories over hyper-local news.',
    topics: '["South Asian Geopolitics", "Regional Economics", "Bilateral Diplomacy", "Cross-Border Sports"]',
    tier1: 'Pakistan: Dawn, Reuters Pakistan, Geo News, Tribune, Press Trust of India (for Pakistan coverage), Bloomberg Pakistan\nIndia: The Hindu, Hindustan Times, Indian Express, Mint, Business Standard, Reuters India, Bloomberg India, Press Trust of India\nBangladesh: Dhaka Tribune, The Daily Star, Reuters Bangladesh',
  },
  {
    name: 'THR (test)', test: true, routine: true, timezone: 'Asia/Kuala_Lumpur',
    audience: 'Entertainment industry professionals and dedicated fans who track trades',
    summary: 'THR delivers authoritative, attribution-heavy entertainment industry news with trade reporter discipline — factual, insider-fluent, personality-neutral coverage serving decision-makers and superfans equally.',
    topics: '["Film & TV Business", "Box Office", "Casting & Production", "Industry Controversies"]',
    tier1: 'United States: Wall Street Journal, New York Times, Bloomberg, Reuters, Associated Press, Washington Post, Variety, Deadline Hollywood\n\nUnited Kingdom: Financial Times, BBC, The Guardian, Reuters, The Economist, Screen International\n\nGlobal Entertainment Trade: Variety, Deadline, Box Office Mojo, IMDb Pro\n\nBox Office Data: Rentrak (primary), Box Office Mojo, The Numbers\n\nWire Services (always tier-1): Reuters, Associated Press, Agence France-Presse, Bloomberg',
  },
]

/** The payload shapes the resolver reads, rebuilt from one fixture row. */
export function signalsFor(row: ProdBrandAudienceFixture) {
  return {
    lensPayload: {
      card_summary: { audience: row.audience, summary: row.summary, topics: row.topics },
    },
    guidelinePayload: row.tier1
      ? { sections: { section_9: { fields: { 'section_9.region_specific_tier1_sources': { value: row.tier1 } } } } }
      : null,
    timezone: row.timezone,
  }
}
