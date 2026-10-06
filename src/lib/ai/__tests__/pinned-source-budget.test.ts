/**
 * ENG-176 U4 — the pinned cited set and the derived evidence budget.
 *
 * Two properties carry this unit, and both are the kind that break silently:
 *
 *  1. AT 1–5 CITED SOURCES NOTHING CHANGED. The allowance is still `EXCERPT_MAX_CHARS`, the excerpt
 *     objects are returned by identity, and the persisted string is the writer's string. A regression
 *     here silently rewrites every existing factual piece, which is why the equality is asserted
 *     explicitly rather than inferred from "the tests still pass".
 *
 *  2. NOTHING IS A LITERAL. The ceiling and the allowance are arithmetic over
 *     `MAX_CITED_SOURCES` / `EXCERPT_MAX_CHARS` / `MIN_EXCERPT_CHARS`, so the tests exercise the
 *     DERIVATION with substituted caps (AE7). A test that asserted `expect(ceiling).toBe(10)` would
 *     keep passing while the caps moved underneath it — the exact stale-constant shape KTD12 rejects.
 */
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'

import {
  MAX_CITED_SOURCES,
  EXCERPT_MAX_CHARS,
  MIN_EXCERPT_CHARS,
  TOTAL_EXCERPT_BUDGET,
  MAX_PINNED_SOURCES,
  MAX_CITED_SET_SIZE,
  PINNED_EXCERPT_MAX_CHARS,
  derivePinnedCeiling,
  perSourceExcerptAllowance,
  pinnedExcerptAllowances,
  waterFillAllowances,
} from '@/lib/content/source-budget'
import { selectCitedSurvivors, buildSynthesisInput, buildCorroborationQuery, pinnedSubject } from '@/lib/ai/research-topic'
import type { WebSource } from '@/lib/ai/research-topic'
import { isPlatformLabelTitle } from '@/lib/ai/read-operator-url'
import type { VerifiedSource } from '@/lib/ai/verify-sources'
import { selectRelevantExcerpt } from '@/lib/ai/verify-sources'
import { normalizeSources } from '@/lib/content/sources'
import { buildVerifiedSet } from '@/lib/content/claim-check'
import { MAX_MULTI_SOURCE_BODY_LENGTH } from '@/lib/ai/grounded-judge'

/**
 * A body of EXACTLY `chars` characters that never ends in whitespace — the shape a real excerpt has,
 * because `selectRelevantExcerpt` trims at its cap boundary. A fixture ending in a space would fail
 * the parity assertion for a reason that has nothing to do with the budget (`sanitizeForPrompt`
 * trims the wrapped block), and would hide the property being tested.
 */
function body(chars: number, marker: string): string {
  let out = `${marker} `
  let i = 0
  while (out.length < chars) out += `sentence${i++} of ordinary article prose. `
  const sliced = out.slice(0, chars)
  return /\s$/.test(sliced) ? sliced.slice(0, -1) + 'x' : sliced
}

function survivor(i: number, opts: { excerpt?: string; pinned?: boolean } = {}): VerifiedSource {
  const excerpt = opts.excerpt ?? body(EXCERPT_MAX_CHARS, `SRC${i}`)
  const kind = opts.pinned ? 'pinned' : 'searched'
  const candidate: WebSource = {
    title: `${kind} story ${i}`,
    url: `https://${kind}${i}.example/story`,
    source_name: `${kind}${i}.example`,
  }
  return {
    candidate,
    finalUrl: candidate.url,
    excerpt,
    excerptHash: createHash('sha256').update(excerpt).digest('hex'),
    excerptVersion: 2,
    score: opts.pinned ? 10 : 8,
    headSlice: excerpt,
  }
}

const pinnedSet = (n: number) => Array.from({ length: n }, (_, i) => survivor(i + 1, { pinned: true }))
const searchedSet = (n: number) => Array.from({ length: n }, (_, i) => survivor(i + 1))

// ── The derivation itself (AE7) ──────────────────────────────────────────────────────────────────

describe('U4 — the budget is derived, never written down', () => {
  it('the total is the product of the two caps, not a constant someone typed', () => {
    expect(TOTAL_EXCERPT_BUDGET).toBe(MAX_CITED_SOURCES * EXCERPT_MAX_CHARS)
  })

  it('Covers AE7. the pinned ceiling MOVES when the per-source cap changes', () => {
    expect(MAX_PINNED_SOURCES).toBe(
      derivePinnedCeiling(MAX_CITED_SOURCES, EXCERPT_MAX_CHARS, MIN_EXCERPT_CHARS),
    )
    // Double the per-source cap and the ceiling doubles — a hardcoded 10 would not have moved.
    expect(derivePinnedCeiling(MAX_CITED_SOURCES, EXCERPT_MAX_CHARS * 2, MIN_EXCERPT_CHARS)).toBe(
      MAX_PINNED_SOURCES * 2,
    )
  })

  it('Covers AE7. the pinned ceiling MOVES when the minimum-useful floor changes', () => {
    expect(derivePinnedCeiling(MAX_CITED_SOURCES, EXCERPT_MAX_CHARS, MIN_EXCERPT_CHARS * 2)).toBe(
      Math.floor(MAX_PINNED_SOURCES / 2),
    )
    // A floor equal to the per-source cap collapses the ceiling to the searched cap: no room to pin
    // more than the budget already funded.
    expect(derivePinnedCeiling(MAX_CITED_SOURCES, EXCERPT_MAX_CHARS, EXCERPT_MAX_CHARS)).toBe(
      MAX_CITED_SOURCES,
    )
  })

  it('the per-source allowance is the full cap up to the searched cap, then shrinks', () => {
    for (let n = 1; n <= MAX_CITED_SOURCES; n++) {
      expect(perSourceExcerptAllowance(n)).toBe(EXCERPT_MAX_CHARS)
    }
    for (let n = MAX_CITED_SOURCES + 1; n <= MAX_PINNED_SOURCES; n++) {
      expect(perSourceExcerptAllowance(n)).toBeLessThan(EXCERPT_MAX_CHARS)
      expect(perSourceExcerptAllowance(n)).toBeGreaterThanOrEqual(MIN_EXCERPT_CHARS)
    }
    // At the ceiling the share is exactly the floor — that is what the ceiling MEANS.
    expect(perSourceExcerptAllowance(MAX_PINNED_SOURCES)).toBe(MIN_EXCERPT_CHARS)
  })

  it('the total budget is never exceeded at any admissible set size', () => {
    for (let n = 1; n <= MAX_CITED_SET_SIZE; n++) {
      expect(perSourceExcerptAllowance(n) * n).toBeLessThanOrEqual(TOTAL_EXCERPT_BUDGET)
    }
  })
})

// ── Property 1: n ≤ 5 is byte-identical to pre-ENG-176 ───────────────────────────────────────────

describe('U4 — one through five cited sources are byte-identical to today', () => {
  it('the allowance is the full cap and the survivor objects pass through by identity', () => {
    for (let n = 1; n <= MAX_CITED_SOURCES; n++) {
      const pinned = pinnedSet(n)
      const cited = selectCitedSurvivors([], pinned)
      expect(cited).toHaveLength(n)
      cited.forEach((sv, i) => {
        // Identity, not deep equality: no re-slice and no re-hash happened at all.
        expect(sv).toBe(pinned[i])
        expect(sv.excerpt).toHaveLength(EXCERPT_MAX_CHARS)
      })
    }
  })

  it('the pre-ENG-176 single-argument call shape is unchanged', () => {
    const searched = searchedSet(8)
    const cited = selectCitedSurvivors(searched)
    expect(cited).toHaveLength(MAX_CITED_SOURCES)
    cited.forEach((sv, i) => expect(sv).toBe(searched[i]))
  })

  it('a survivor with no citable url or title is still dropped, pinned or searched', () => {
    const bad = survivor(9, { pinned: true })
    bad.candidate = { ...bad.candidate, title: '' }
    const cited = selectCitedSurvivors(searchedSet(1), [bad, ...pinnedSet(1)])
    expect(cited.map((s) => s.candidate.title)).toEqual(['pinned story 1', 'searched story 1'])
  })
})

// ── Property 2: pinned sources are never displaced ───────────────────────────────────────────────

describe('U4 — retrieval may add to the cited set but never remove from it (KTD2 / R7)', () => {
  it('Covers AE5. six pinned URLs all survive and searched corroboration contributes nothing', () => {
    const pinned = pinnedSet(6)
    const cited = selectCitedSurvivors(searchedSet(8), pinned)
    expect(cited).toHaveLength(6)
    expect(cited.map((s) => s.candidate.url)).toEqual(pinned.map((s) => s.candidate.url))
    expect(cited.some((s) => s.candidate.url.includes('searched'))).toBe(false)
  })

  it('searched sources fill only the REMAINING slots, in paste-then-rank order', () => {
    const cited = selectCitedSurvivors(searchedSet(8), pinnedSet(2))
    expect(cited).toHaveLength(MAX_CITED_SOURCES)
    expect(cited.slice(0, 2).every((s) => s.candidate.url.includes('pinned'))).toBe(true)
    expect(cited.slice(2).every((s) => s.candidate.url.includes('searched'))).toBe(true)
  })

  it('a pinned source is not displaced by a higher-scoring searched one', () => {
    const pinned = [survivor(1, { pinned: true })]
    pinned[0].score = 1 // the lowest possible support score
    const searched = searchedSet(8).map((s) => ({ ...s, score: 10 }))
    const cited = selectCitedSurvivors(searched, pinned)
    expect(cited[0].candidate.url).toBe(pinned[0].candidate.url)
  })

  it('at six or more cited sources every excerpt is sliced to the shrunken allowance and re-hashed', () => {
    const cited = selectCitedSurvivors([], pinnedSet(6))
    const allowance = perSourceExcerptAllowance(6)
    expect(allowance).toBeLessThan(EXCERPT_MAX_CHARS)
    // ENG-1023 — pinned shares are water-filled, so the floor's rounding remainder can land on the last
    // one or two (3,333 vs 3,334); the total, not each share, is what the budget binds.
    expect(cited.reduce((sum, sv) => sum + sv.excerpt.length, 0)).toBeLessThanOrEqual(TOTAL_EXCERPT_BUDGET)
    for (const sv of cited) {
      expect(sv.excerpt.length).toBeLessThanOrEqual(allowance + 1)
      expect(sv.excerpt.length).toBeGreaterThan(allowance - 2) // trimmed at most one trailing space
      // A slice that landed on whitespace must not persist it: `sanitizeForPrompt` trims the wrapped
      // block, so a trailing space would break byte-for-byte parity with the writer's corpus.
      expect(sv.excerpt).toBe(sv.excerpt.trim())
      // The hash must describe the text we actually stored, not the text before the slice.
      expect(sv.excerptHash).toBe(createHash('sha256').update(sv.excerpt).digest('hex'))
    }
  })

  it('a short excerpt is not padded, and is returned by identity', () => {
    const short = survivor(1, { pinned: true, excerpt: 'a brief wire note.' })
    const cited = selectCitedSurvivors([], [short, ...pinnedSet(6)])
    expect(cited[0]).toBe(short)
    expect(cited[0].excerpt).toBe('a brief wire note.')
  })
})

// ── The corpus contract survives the widening (ENG-170 R2, at every n) ──────────────────────────

describe('U4 — the writer reads the string persistence stores, at every set size', () => {
  /** The corpus is everything after the FIRST `Summary: ` in a block — the ENG-170 parity reader. */
  function corpora(input: string): string[] {
    return input
      .split('### Source ')
      .slice(1)
      .map((block) => {
        const at = block.indexOf('Summary: ')
        return block.slice(at + 'Summary: '.length).split('\n</web_source>')[0]
      })
  }

  it('holds for one through the pinned ceiling', () => {
    for (let n = 1; n <= MAX_PINNED_SOURCES; n++) {
      const cited = selectCitedSurvivors([], pinnedSet(n))
      expect(cited).toHaveLength(n)
      const written = corpora(buildSynthesisInput('a topic', cited))
      expect(written).toHaveLength(n)
      written.forEach((corpus, i) => {
        // Byte-for-byte: what the writer reads IS what `news.sources[i].excerpt` will hold.
        expect(corpus).toBe(cited[i].excerpt)
      })
    }
  })

  it('the copy hop into content_outputs.sources preserves EVERY pinned source and its carriage', () => {
    const cited = selectCitedSurvivors([], pinnedSet(MAX_PINNED_SOURCES))
    const persisted = cited.map((sv) => ({
      url: sv.finalUrl || sv.candidate.url,
      title: sv.candidate.title,
      source_name: sv.candidate.source_name,
      excerpt: sv.excerpt,
      excerpt_hash: sv.excerptHash,
      excerpt_v: sv.excerptVersion,
      final_url: sv.finalUrl,
    }))
    const normalized = normalizeSources(persisted)
    // A flat cap of 5 here would have dropped half of them on the hop — the silent-drop class
    // ENG-170 closed one call earlier.
    expect(normalized).toHaveLength(MAX_PINNED_SOURCES)
    expect(normalized.map((s) => s.url)).toEqual(persisted.map((s) => s.url))
    for (const s of normalized) {
      expect(s.excerpt).toBeTruthy()
      expect(s.excerpt_hash).toBeTruthy()
      expect(s.excerpt_v).toBe(2)
      expect(s.final_url).toBeTruthy()
    }
  })

  it('normalizeSources still bounds an unbounded input', () => {
    const many = Array.from({ length: MAX_CITED_SET_SIZE + 7 }, (_, i) => ({
      url: `https://n${i}.example/a`,
    }))
    expect(normalizeSources(many)).toHaveLength(MAX_CITED_SET_SIZE)
  })
})

// ── The judge side needs no new budgeting (KTD18) ────────────────────────────────────────────────

describe('U4 / KTD18 — the claim check water-fills across the widened set', () => {
  it('every outlet label survives at the pinned ceiling and no excerpt falls to zero', () => {
    const cited = selectCitedSurvivors([], pinnedSet(MAX_PINNED_SOURCES))
    const set = buildVerifiedSet(
      cited.map((sv) => ({
        url: sv.finalUrl,
        source_name: sv.candidate.source_name,
        title: sv.candidate.title,
        excerpt: sv.excerpt,
        excerpt_hash: sv.excerptHash,
        excerpt_v: sv.excerptVersion,
      })),
      24_000,
    )
    expect(set.count).toBe(MAX_PINNED_SOURCES)
    for (let i = 1; i <= MAX_PINNED_SOURCES; i++) {
      expect(set.text).toContain(`pinned${i}.example`)
    }
    expect(set.excerptChars.every((n) => n > 0)).toBe(true)
    expect(set.hasPostFixEvidence).toBe(true)
  })
})

// ── Review round: the pinned set and the searched set can name the SAME page ─────────────────────

/**
 * An operator pastes an article and describes its topic in the same breath; retrieval on that topic
 * routinely returns the very article they pasted. Undeduped, that collision is not a cosmetic repeat
 * — it is the ENG-170 R2 writer/gate SET divergence wearing a new hat, because `normalizeSources`
 * drops the repeat one hop later (`if (seen.has(url)) continue`) while the writer already drafted
 * from both copies. These tests fail if the dedupe in `selectCitedSurvivors` is removed.
 */
describe('U4 — a URL in BOTH the pinned and searched sets is cited exactly once', () => {
  const shared = 'https://thestar.example/the-one-story'

  function at(url: string, kind: 'pinned' | 'searched', i: number): VerifiedSource {
    const sv = survivor(i, { pinned: kind === 'pinned' })
    return { ...sv, candidate: { ...sv.candidate, url }, finalUrl: url }
  }

  it('the pinned copy wins and the duplicate does not appear twice', () => {
    const cited = selectCitedSurvivors([at(shared, 'searched', 9)], [at(shared, 'pinned', 1)])
    expect(cited).toHaveLength(1)
    // Pinned, not searched — the operator's read is the one that is kept.
    expect(cited[0].score).toBe(10)
  })

  it('the freed slot is refilled by a genuinely distinct source, not wasted', () => {
    const searched = [at(shared, 'searched', 9), ...searchedSet(MAX_CITED_SOURCES)]
    const cited = selectCitedSurvivors(searched, [at(shared, 'pinned', 1)])
    expect(cited).toHaveLength(MAX_CITED_SOURCES)
    expect(new Set(cited.map((sv) => sv.finalUrl)).size).toBe(cited.length)
  })

  it('what the writer reads and what survives the persistence hop are the SAME set', () => {
    const cited = selectCitedSurvivors([at(shared, 'searched', 9), ...searchedSet(3)], [
      at(shared, 'pinned', 1),
    ])
    const persisted = normalizeSources(
      cited.map((sv) => ({
        url: sv.finalUrl || sv.candidate.url,
        title: sv.candidate.title,
        excerpt: sv.excerpt,
        excerpt_hash: sv.excerptHash,
        excerpt_v: sv.excerptVersion,
      })),
    )
    // The property ENG-170 R2 exists to keep: the copy hop removes nothing the writer read.
    expect(persisted).toHaveLength(cited.length)
    expect(persisted.map((s) => s.url)).toEqual(cited.map((sv) => sv.finalUrl || sv.candidate.url))
  })

  it('a repeat WITHIN the searched set alone is also collapsed before the hop', () => {
    const cited = selectCitedSurvivors([at(shared, 'searched', 9), at(shared, 'searched', 8)], [])
    expect(cited).toHaveLength(1)
  })
})

// ═══ 2026-07-26 — corroboration searches for what was PASTED, not what the model called it ═══

describe('buildCorroborationQuery', () => {
  function pinnedWith(excerpt: string, title = 'Thariq'): VerifiedSource {
    return {
      candidate: { title, url: 'https://x.com/trq212/status/1', source_name: '@trq212' },
      finalUrl: 'https://x.com/trq212/status/1',
      excerpt,
      excerptHash: 'h',
      excerptVersion: 2,
      score: 10,
      headSlice: excerpt,
    }
  }

  it('a plain topic run is UNCHANGED — nothing pinned, nothing to derive from', () => {
    expect(buildCorroborationQuery('Malaysia budget housing', [])).toBe('Malaysia budget housing')
  })

  it('searches the POST\'s own words, not the label the model invented for it', () => {
    // Measured 2026-07-26: the model described the pasted post as "X/Twitter post content about
    // practical instructions or guide". Searching that found nothing, so a piece that could have
    // been corroborated stayed single-sourced and unverified for want of a usable query.
    const post = 'We removed ~80% of the Claude Code system prompt for our newest models, this is what we have learned.'
    const q = buildCorroborationQuery('X/Twitter post content about practical instructions or guide', [
      pinnedWith(post),
    ])
    expect(q).toContain('Claude Code system prompt')
    expect(q).not.toContain('X/Twitter post content')
  })

  it('strips URLs — a t.co link is noise in a search query', () => {
    const q = buildCorroborationQuery('t', [pinnedWith('Ministry confirms the cut https://t.co/6DZwSrZjE9 today')])
    expect(q).not.toContain('t.co')
    expect(q).toContain('Ministry confirms the cut')
  })

  it('falls back to the topic when the excerpt is too thin to search on', () => {
    expect(buildCorroborationQuery('the real topic', [pinnedWith('hi')])).toBe('the real topic')
  })

  it('is bounded — a full 4,000-char excerpt does not become the query', () => {
    const q = buildCorroborationQuery('t', [pinnedWith(body(4_000, 'LEDE'))])
    expect(q.length).toBeLessThanOrEqual(200)
  })

  it('prepends a distinct page headline to sharpen the query', () => {
    const q = buildCorroborationQuery('t', [
      pinnedWith('Officials said the measure takes effect in October.', 'Ministry confirms ringgit intervention'),
    ])
    expect(q).toContain('Ministry confirms ringgit intervention')
    expect(q).toContain('Officials said')
  })
})


describe('ENG-781 — pinnedSubject: what the pasted link says it is about', () => {
  function src(over: Partial<{ title: string; excerpt: string }>): VerifiedSource {
    const excerpt = over.excerpt ?? 'Moon Base: Lunar Landers (August 2026 Update) Firefly Aerospace\'s Blue Ghost lander touched down in March. Voyager Technologies is preparing Griffin-1. Blue Origin\'s Blue Moon Mark 1 follows.'
    return {
      candidate: { title: over.title ?? 'A video on YouTube', url: 'https://www.youtube.com/watch?v=Sempwv5MPMQ', source_name: 'YouTube' },
      finalUrl: 'https://www.youtube.com/watch?v=Sempwv5MPMQ',
      excerpt, excerptHash: 'h', excerptVersion: 2, score: 10, headSlice: excerpt,
    }
  }

  it('nothing pinned → null (the operator topic stays the subject)', () => {
    expect(pinnedSubject([])).toBeNull()
  })

  it('a real headline wins outright', () => {
    expect(pinnedSubject([src({ title: 'NASA lines up five commercial lunar landers' })])).toBe('NASA lines up five commercial lunar landers')
  })

  it('our own platform label is NOT a subject: the opening of the text is, cut at a sentence end', () => {
    const subject = pinnedSubject([src({})])
    expect(subject).toMatch(/^Moon Base: Lunar Landers \(August 2026 Update\)/)
    expect(subject!.length).toBeLessThanOrEqual(140)
    expect(subject!.endsWith('.')).toBe(true)
  })

  it.each(['A video on YouTube', '@nasa on TikTok', '@nasa on Threads', 'A post on Threads', '@NASA on X', 'A post on X', 'A video on Facebook', 'NASA on Facebook', 'NASA - National Aeronautics and Space Administration on Facebook', 'thestar.com.my', 'Web', ''])('%s is a label, not a subject', (title) => {
    expect(isPlatformLabelTitle(title)).toBe(true)
  })

  it.each(['NASA lines up five landers', 'Budget 2026 unveiled', 'Musk on X: the platform that ate the news'])('%s is a real title', (title) => {
    expect(isPlatformLabelTitle(title)).toBe(false)
  })

  it('a Threads post read as a source is about its opening words, not "@nasa on Threads" (staging 2026-09-21)', () => {
    const subject = pinnedSubject([src({
      title: '@nasa on Threads',
      excerpt: 'We brought some Moon Joy to NFL Sunday! Today, Baltimore native and Artemis II Commander Reid Wiseman was the first-ever “Leader of the Uprising” for the Baltimore @Ravens.',
    })])
    expect(subject).toMatch(/^We brought some Moon Joy to NFL Sunday! Today, Baltimore native and Artemis II Commander Reid Wiseman/)
    expect(subject!.length).toBeLessThanOrEqual(140)
  })

  it('a thin read (label title, almost no text) → null, never a two-word subject', () => {
    expect(pinnedSubject([src({ excerpt: 'hi there' })])).toBeNull()
  })

  it('strips URLs and collapses whitespace before taking the lead', () => {
    const subject = pinnedSubject([src({ excerpt: 'Greetings   from astronaut camp! https://t.co/abc123 Meet the 2026 candidates.' })])
    expect(subject).toBe('Greetings from astronaut camp! Meet the 2026 candidates.')
  })

  it('buildCorroborationQuery no longer prefixes a platform label to the search', () => {
    const q = buildCorroborationQuery('t', [src({})])
    expect(q).not.toContain('A video on YouTube')
    expect(q).toContain('Moon Base')
  })
})

// ── ENG-1023: a pinned source may use what the searched half leaves of the total budget ──────────

describe('ENG-1023 — the pasted link is read in full first; parity with the claim check holds', () => {
  const asPersisted = (cited: VerifiedSource[]) =>
    cited.map((sv) => ({
      url: sv.finalUrl,
      source_name: sv.candidate.source_name,
      title: sv.candidate.title,
      excerpt: sv.excerpt,
      excerpt_hash: sv.excerptHash,
      excerpt_v: sv.excerptVersion,
    }))
  const writerCorpora = (input: string) =>
    input
      .split('### Source ')
      .slice(1)
      .map((block) => block.slice(block.indexOf('Summary: ') + 'Summary: '.length).split('\n</web_source>')[0])

  it('a lone pinned source keeps the whole budget: writer, persistence and judge all see every character', () => {
    const whole = survivor(1, { pinned: true, excerpt: body(PINNED_EXCERPT_MAX_CHARS, 'GUIDE') })
    const cited = selectCitedSurvivors([], [whole])
    expect(cited[0]).toBe(whole)
    expect(writerCorpora(buildSynthesisInput('a topic', cited))).toEqual([whole.excerpt])
    const set = buildVerifiedSet(asPersisted(cited), MAX_MULTI_SOURCE_BODY_LENGTH)
    expect(set.trimmed).toBe(false)
    expect(set.excerptChars).toEqual([whole.excerpt.length])
  })

  it('the pasted link is read in full FIRST; searched sources share what it leaves (the 5 Oct prod case)', () => {
    // Production, 5 Oct: the Khaleej Times guide (7,233 chars after extraction) plus four searched
    // pages of 4,000 / 3,407 / 4,000 / 4,000. The old searched-first order left the guide 4,592 and
    // the car and taxi prices fell outside it.
    const guide = survivor(1, { pinned: true, excerpt: body(7_233, 'GUIDE') })
    const searched = [
      survivor(1, { excerpt: body(4_000, 'S1') }),
      survivor(2, { excerpt: body(3_407, 'S2') }),
      survivor(3, { excerpt: body(4_000, 'S3') }),
      survivor(4, { excerpt: body(4_000, 'S4') }),
    ]
    const cited = selectCitedSurvivors(searched, [guide])
    expect(cited[0]).toBe(guide) // whole, untouched
    // All four corroborating pages stay, sharing the 12,767 left.
    expect(cited).toHaveLength(5)
    cited.slice(1).forEach((sv, i) => {
      expect(sv.candidate.url).toBe(searched[i].candidate.url)
      expect(sv.excerpt.length).toBeGreaterThanOrEqual(MIN_EXCERPT_CHARS)
    })
    expect(cited.reduce((sum, sv) => sum + sv.excerpt.length, 0)).toBeLessThanOrEqual(TOTAL_EXCERPT_BUDGET)
  })

  it('a paste as long as the whole budget still leaves every searched page its minimum share', () => {
    // Review of #1424: without the reserve a 19k paste squeezed the searched half out, so a background
    // part lost its only page (a false background_uncovered 422) and a social-only paste lost its
    // corroboration (saved social_only, blocked at publish).
    const long = survivor(1, { pinned: true, excerpt: body(PINNED_EXCERPT_MAX_CHARS, 'GUIDE') })
    const cited = selectCitedSurvivors(searchedSet(4), [long])
    expect(cited).toHaveLength(5)
    cited.slice(1).forEach((sv) => expect(sv.excerpt.length).toBeGreaterThanOrEqual(MIN_EXCERPT_CHARS))
    expect(cited[0].excerpt.length).toBeGreaterThanOrEqual(TOTAL_EXCERPT_BUDGET - 4 * MIN_EXCERPT_CHARS - 40)
    expect(cited.reduce((sum, sv) => sum + sv.excerpt.length, 0)).toBeLessThanOrEqual(TOTAL_EXCERPT_BUDGET)
  })

  it('one long paste plus one corroborating page: the page keeps its share, the paste gets the rest', () => {
    const long = survivor(1, { pinned: true, excerpt: body(19_000, 'POST') })
    const cited = selectCitedSurvivors(searchedSet(1), [long])
    expect(cited).toHaveLength(2)
    expect(cited[1].excerpt.length).toBeGreaterThanOrEqual(MIN_EXCERPT_CHARS)
    expect(cited[0].excerpt.length).toBeGreaterThan(TOTAL_EXCERPT_BUDGET - EXCERPT_MAX_CHARS - 40)
  })

  it('a short searched page is kept whole and its unused share goes to the others', () => {
    const guide = survivor(1, { pinned: true, excerpt: body(15_000, 'GUIDE') })
    const short = survivor(1, { excerpt: body(1_300, 'SHORT') })
    const cited = selectCitedSurvivors([short, ...searchedSet(3).slice(1)], [guide])
    expect(cited[1]).toBe(short)
  })

  it('with nothing pinned, five searched sources are byte-identical to before', () => {
    const searched = searchedSet(MAX_CITED_SOURCES)
    const cited = selectCitedSurvivors(searched, [])
    cited.forEach((sv, i) => expect(sv).toBe(searched[i]))
  })

  it('waterFillAllowances never spends more than the budget and favours short excerpts', () => {
    expect(waterFillAllowances([4_000, 3_407, 4_000, 4_000], 12_767)).toEqual([3_192, 3_191, 3_192, 3_192])
    expect(waterFillAllowances([500, 9_000], 4_000)).toEqual([500, 3_500])
    expect(waterFillAllowances([1_000], -5)).toEqual([0])
  })

  it('pinned excerpts that must shrink keep their on-topic window, not the page chrome at their head', () => {
    const chrome = 'Home News Sport Weather Subscribe Sign in Menu '.repeat(120)
    const article = 'Taxi fares from Dubai to Abu Dhabi run Dh250 to Dh300 for the trip. '.repeat(60)
    // Five ~9,800-char pages pinned together exceed the 20,000 budget, so each is cut to ~4,000.
    const pages = [1, 2, 3, 4, 5].map((i) => {
      const page = survivor(i, { pinned: true, excerpt: `${chrome}${article}`.trim() })
      page.candidate = { ...page.candidate, title: 'Dubai to Abu Dhabi taxi fares' }
      return page
    })
    const cited = selectCitedSurvivors(searchedSet(2), pages)
    expect(cited).toHaveLength(5) // nothing left for searched pages
    expect(cited[0].excerpt.length).toBeLessThan(pages[0].excerpt.length)
    expect(cited[0].excerpt).toContain('Taxi fares from Dubai')
    expect(cited[0].excerpt.startsWith('Home News')).toBe(false)
    expect(cited[0].excerptHash).toBe(createHash('sha256').update(cited[0].excerpt).digest('hex'))
  })

  it('an untitled page that must shrink keeps its head, not a footer that names its domain', () => {
    const text = `${body(8_000, 'OPENING')} footer pinned1.example copyright pinned1.example`
    const page = survivor(1, { pinned: true, excerpt: text })
    page.candidate = { ...page.candidate, title: 'pinned1.example' } // the host-label fallback
    // Two more long pins push the set past the budget, so this page must shrink.
    const others = [2, 3].map((i) => survivor(i, { pinned: true, excerpt: body(9_000, `P${i}`) }))
    const cited = selectCitedSurvivors(searchedSet(4), [page, ...others])
    expect(cited[0].excerpt.length).toBeLessThan(text.length)
    expect(cited[0].excerpt.startsWith('OPENING')).toBe(true)
  })

  it('the corroboration query is what a 4,000-char read of the same page produced before', () => {
    const chrome = 'Home News Sport Weather Subscribe Sign in Menu '.repeat(200)
    const article = 'Taxi fares from Dubai to Abu Dhabi run Dh250 to Dh300 for the trip. '.repeat(60)
    const title = 'Dubai to Abu Dhabi taxi fares'
    const whole = `${chrome}${article}`.trim()
    const page = survivor(1, { pinned: true, excerpt: whole })
    page.candidate = { ...page.candidate, title }
    const before = { ...page, excerpt: selectRelevantExcerpt(whole, title, EXCERPT_MAX_CHARS) }
    expect(buildCorroborationQuery('a topic', [page])).toBe(buildCorroborationQuery('a topic', [before]))
  })

  it('writer/judge parity and the total budget hold for every pinned/searched mix', () => {
    for (let p = 1; p <= MAX_PINNED_SOURCES; p++) {
      for (let s = 0; s <= Math.max(0, MAX_CITED_SOURCES - p); s++) {
        const pinned = Array.from({ length: p }, (_, i) =>
          survivor(i + 1, { pinned: true, excerpt: body(i % 2 ? 900 : PINNED_EXCERPT_MAX_CHARS, `P${i}`) }),
        )
        const cited = selectCitedSurvivors(searchedSet(s), pinned)
        const total = cited.reduce((sum, sv) => sum + sv.excerpt.length, 0)
        expect(total).toBeLessThanOrEqual(TOTAL_EXCERPT_BUDGET)
        expect(writerCorpora(buildSynthesisInput('a topic', cited))).toEqual(cited.map((sv) => sv.excerpt))
        expect(buildVerifiedSet(asPersisted(cited), MAX_MULTI_SOURCE_BODY_LENGTH).trimmed).toBe(false)
      }
    }
  })

  it('pinnedExcerptAllowances water-fills shortest-first and never spends more than is left', () => {
    expect(pinnedExcerptAllowances([20_000], 0)).toEqual([TOTAL_EXCERPT_BUDGET])
    expect(pinnedExcerptAllowances([20_000], 4 * EXCERPT_MAX_CHARS)).toEqual([EXCERPT_MAX_CHARS])
    // A short excerpt keeps its own length and hands the rest to the long one.
    expect(pinnedExcerptAllowances([20_000, 500], 0)).toEqual([TOTAL_EXCERPT_BUDGET - 500, 500])
    expect(pinnedExcerptAllowances([20_000, 20_000], TOTAL_EXCERPT_BUDGET)).toEqual([0, 0])
  })
})
