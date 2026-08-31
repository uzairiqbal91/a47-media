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
