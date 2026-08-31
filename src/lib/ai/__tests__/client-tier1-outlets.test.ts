/**
 * ENG-339 — the declared-outlet gate and matcher.
 *
 * The prose fixtures are COPIED VERBATIM from production guidelines on 2026-08-31 (Daman Markets,
 * berita ks, Myco Sports), because the thing most likely to break this is real formatting: region
 * headers, parentheticals, markdown bold, mixed separators. A hand-written fixture would be a test
 * of prose I invented.
 *
 * The markers are NOT copied. Every one of those lists carries `INFERRED` in production, so a
 * verbatim fixture would test only that the gate refuses everything — which is one of the tests
 * below, deliberately, and cannot be the only one.
 */
import { describe, expect, it } from 'vitest'

import {
  confirmedTier1TokensFromPayload,
  hostToken,
  isClientDeclaredOutlet,
} from '@/lib/ai/client-tier1-outlets'

/** Production prose, Daman Markets, 2026-08-31. */
const DAMAN = `GCC / UAE: Khaleej Times, Gulf News, The National, Arab News, Bloomberg Middle East, Reuters Middle East, WAM (Emirates News Agency), Federal Competitiveness and Statistics Centre, UAE Ministry of Investment, Central Bank of the UAE

Global wire services (tier-1 globally): Reuters, Associated Press, Bloomberg`

/** Production prose, berita ks, 2026-08-31 — bulleted rather than comma-separated. */
const BERITA = `Malaysia tier-1 sources:
- Bernama (Malaysian National News Agency)
- The Star
- New Straits Times
- Malaysiakini
- Free Malaysia Today
- Malay Mail`

/** Production prose, Myco Sports, 2026-08-31. */
const MYCO = `Pakistan: Dawn, The Express Tribune, Geo News, ARY News, Cricinfo Pakistan, Pakistan Cricket Board official communications`

const payload = (value: string, marker: string) => ({
  sections: {
    section_9: {
      fields: { 'section_9.region_specific_tier1_sources': { value, marker } },
    },
  },
})

describe('the marker gate', () => {
  it('refuses INFERRED — which is every list in production today', () => {
    expect(confirmedTier1TokensFromPayload(payload(DAMAN, 'INFERRED')).size).toBe(0)
  })

  it.each(['DEFAULT_APPLIED', 'NEEDS_INTERVIEW', 'INFERRED_NEEDS_VALIDATION', 'NEEDS_TECH'])(
    'refuses %s — a pre-fill is not an agreement',
    (marker) => {
      expect(confirmedTier1TokensFromPayload(payload(DAMAN, marker)).size).toBe(0)
    },
  )

  it.each(['confirmed by AM', 'confirmed by interview'])('accepts %s', (marker) => {
    expect(confirmedTier1TokensFromPayload(payload(DAMAN, marker)).size).toBeGreaterThan(0)
  })

  it('returns empty rather than throwing on every malformed shape', () => {
    for (const bad of [null, undefined, 42, 'string', {}, { sections: 1 }, { sections: {} }]) {
      expect(confirmedTier1TokensFromPayload(bad).size).toBe(0)
    }
  })
})

describe('hostToken', () => {
  it.each([
    ['https://www.khaleejtimes.com/business/x', 'khaleejtimes'],
    ['https://thestar.com.my/news/2026/x', 'thestar'],
    ['https://www.dawn.com/news/1', 'dawn'],
    ['https://sports.thestar.com.my/a', 'thestar'],
    ['https://www.thenationalnews.com/uae/x', 'thenationalnews'],
    ['not a url', ''],
  ])('%s -> %s', (url, expected) => {
    expect(hostToken(url)).toBe(expected)
  })
})

describe('matching real declared lists against real hosts', () => {
  const daman = confirmedTier1TokensFromPayload(payload(DAMAN, 'confirmed by AM'))
  const berita = confirmedTier1TokensFromPayload(payload(BERITA, 'confirmed by AM'))
  const myco = confirmedTier1TokensFromPayload(payload(MYCO, 'confirmed by interview'))

  it('matches a comma-separated declaration', () => {
    expect(isClientDeclaredOutlet('https://www.khaleejtimes.com/business/x', daman)).toBe(true)
    expect(isClientDeclaredOutlet('https://gulfnews.com/uae/x', daman)).toBe(true)
  })

  it('matches a bulleted declaration, and a multi-part country suffix', () => {
    expect(isClientDeclaredOutlet('https://www.thestar.com.my/news/x', berita)).toBe(true)
    expect(isClientDeclaredOutlet('https://www.malaysiakini.com/news/1', berita)).toBe(true)
  })

  it('carries a declared name onto a host that elaborates on it', () => {
    // "The National" -> thenational, host thenationalnews.com -> thenationalnews.
    // Exact matching alone loses this, which is why the prefix rule exists.
    expect(isClientDeclaredOutlet('https://www.thenationalnews.com/uae/x', daman)).toBe(true)
  })

  it('does NOT let a short declared name capture an unrelated host', () => {
    // Myco declared "Dawn" (4 chars). dawn.com is the outlet; dawnfoods.com is not.
    expect(isClientDeclaredOutlet('https://www.dawn.com/news/1', myco)).toBe(true)
    expect(isClientDeclaredOutlet('https://www.dawnfoods.com/products', myco)).toBe(false)
  })

  it('does not match an outlet the client never declared', () => {
    expect(isClientDeclaredOutlet('https://economictimes.indiatimes.com/x', daman)).toBe(false)
    expect(isClientDeclaredOutlet('https://www.khaleejtimes.com/x', berita)).toBe(false)
  })

  it('region headers become tokens that match nothing', () => {
    // "GCC / UAE:" and "Global wire services (tier-1 globally)" tokenise, and must stay inert.
    expect(isClientDeclaredOutlet('https://gccuae.com/x', daman)).toBe(false)
    expect(isClientDeclaredOutlet('https://pakistan.com/x', myco)).toBe(false)
  })
})

describe('URLs, because that is what people actually paste', () => {
  // VERBATIM from MENA Fintech (prod), the first list ever confirmed by a human — 2026-08-31,
  // by Andre, minutes after the field went live. He pasted a URL. The parser was written for
  // display names and produced `wwwthenationalnewscom`, which matches no host on earth, so the
  // confirmation counted and did nothing.
  //
  // A field labelled "tier-1 sources" gets URLs pasted into it. That is not misuse.
  const MENA_REAL = 'https://www.thenationalnews.com/ '

  it("matches the outlet a pasted URL names — the MENA Fintech regression", () => {
    const tokens = confirmedTier1TokensFromPayload(payload(MENA_REAL, 'confirmed by AM'))
    expect(isClientDeclaredOutlet('https://www.thenationalnews.com/business/x', tokens)).toBe(true)
    expect(isClientDeclaredOutlet('https://thenationalnews.com/uae/y', tokens)).toBe(true)
    expect(isClientDeclaredOutlet('https://www.khaleejtimes.com/z', tokens)).toBe(false)
  })

  it.each([
    ['https://www.khaleejtimes.com/business', 'https://www.khaleejtimes.com/x', true],
    ['www.thestar.com.my', 'https://thestar.com.my/news/1', true],
    ['dawn.com', 'https://www.dawn.com/news/1', true],
    ['http://gulfnews.com/', 'https://gulfnews.com/uae/x', true],
    ['dawn.com', 'https://www.dawnfoods.com/x', false],
  ])('%s declared -> %s is %s', (declared, url, expected) => {
    const tokens = confirmedTier1TokensFromPayload(payload(declared, 'confirmed by AM'))
    expect(isClientDeclaredOutlet(url, tokens)).toBe(expected)
  })

  it('handles names and URLs mixed on one line, which is how a real list grows', () => {
    const mixed = 'GCC: Khaleej Times, https://gulfnews.com/, The National'
    const tokens = confirmedTier1TokensFromPayload(payload(mixed, 'confirmed by AM'))
    for (const url of [
      'https://www.khaleejtimes.com/x',
      'https://gulfnews.com/uae/y',
      'https://www.thenationalnews.com/z',
    ]) {
      expect(isClientDeclaredOutlet(url, tokens), url).toBe(true)
    }
    expect(isClientDeclaredOutlet('https://economictimes.indiatimes.com/x', tokens)).toBe(false)
  })
})

describe('fail-neutral', () => {
  it('an empty declared set never matches anything — the 100% case in production today', () => {
    const none: ReadonlySet<string> = new Set()
    for (const url of [
      'https://www.khaleejtimes.com/x',
      'https://www.reuters.com/x',
      'https://anything.example/x',
    ]) {
      expect(isClientDeclaredOutlet(url, none)).toBe(false)
    }
  })
})

/**
 * The declared side runs through `hostToken` as of this change, and that is a NEW direction for a
 * function written when only the match side used it. Everything below was RED on the first cut:
 * `sec.gov` declared the whole `.gov` TLD, `example.finance` truncated to `financ` and claimed
 * `financialexpress.com`, `ft.com` produced nothing at all, and a link sitting before a region
 * header ate the colon that separates the header from its outlets.
 */
describe('a pasted URL must declare ONE outlet, never a whole TLD', () => {
  const confirmed = (value: string) =>
    confirmedTier1TokensFromPayload(payload(value, 'confirmed by AM'))

  it('an unlisted TLD is dropped, not kept as the token', () => {
    const tokens = confirmed('https://www.sec.gov/')
    expect([...tokens]).toEqual(['sec'])
    expect(isClientDeclaredOutlet('https://www.sec.gov/edgar', tokens)).toBe(true)
    // The failure this guards: one confirmed link boosting every other host on the same TLD.
    expect(isClientDeclaredOutlet('https://www.whitehouse.gov/x', tokens)).toBe(false)
    expect(isClientDeclaredOutlet('https://www.irs.gov/y', tokens)).toBe(false)
  })

  it('a TLD longer than six characters matches whole rather than truncating', () => {
    const tokens = confirmed('https://example.finance/')
    expect([...tokens]).toEqual(['example'])
    // `financ` — the truncated remainder — is exactly MIN_PREFIX_TOKEN_CHARS long, so it used to
    // switch prefix-matching on and claim an outlet sharing only those six letters.
    expect(isClientDeclaredOutlet('https://www.financialexpress.com/a', tokens)).toBe(false)
  })

  it('a two-letter outlet name survives the length guard', () => {
    for (const [url, token, probe] of [
      ['https://www.ft.com/', 'ft', 'https://www.ft.com/markets'],
      ['https://www.ap.org/', 'ap', 'https://www.ap.org/hub'],
    ] as const) {
      const tokens = confirmed(url)
      expect([...tokens], url).toEqual([token])
      expect(isClientDeclaredOutlet(probe, tokens), probe).toBe(true)
    }
  })

  it('a link before a region header does not swallow the header separator', () => {
    const tokens = confirmed('Tier-1 per https://www.thenationalnews.com/: Khaleej Times, Gulf News')
    expect([...tokens].sort()).toEqual(['gulfnews', 'khaleejtimes', 'thenationalnews'])
    expect(isClientDeclaredOutlet('https://www.khaleejtimes.com/x', tokens)).toBe(true)
  })

  it('a two-part public suffix this list does not carry is stripped whole', () => {
    // `spa.gov.sa` — Saudi Press Agency, a plausible tier-1 for the Gulf publishers this serves.
    // `.sa` strips, `spa.gov` remains, and the last label was `gov`: the unlisted-TLD failure by a
    // different route, declaring every Saudi government host from one confirmed link.
    const tokens = confirmed('https://www.spa.gov.sa/')
    expect([...tokens]).toEqual(['spa'])
    expect(isClientDeclaredOutlet('https://www.spa.gov.sa/n/1', tokens)).toBe(true)
    expect(isClientDeclaredOutlet('https://www.moi.gov.sa/x', tokens)).toBe(false)
  })

  it('leaves a real registrable name that merely SITS beside a suffix label alone', () => {
    for (const [url, token] of [
      ['https://sports.thestar.com.my/', 'thestar'],
      ['https://economictimes.indiatimes.com/', 'indiatimes'],
      ['https://www.bbc.co.uk/news', 'bbc'],
      ['https://www.wam.ae/', 'wam'],
    ] as const) {
      expect(hostToken(url), url).toBe(token)
    }
  })

  it('the case this change was written for: a bare pasted link', () => {
    const tokens = confirmed('https://www.thenationalnews.com/')
    expect(isClientDeclaredOutlet('https://www.thenationalnews.com/uae', tokens)).toBe(true)
  })

  it('hostToken still fails closed on anything that is not a host', () => {
    // The scheme-prepend made `new URL()` accept these; without the unlisted-TLD drop they came
    // back as `reuters` and `foo`, silently ending the contract this function documents.
    for (const junk of ['Reuters', '/foo/bar', 'not a url', '', 'localhost']) {
      expect(hostToken(junk), junk).toBe('')
    }
  })
})
