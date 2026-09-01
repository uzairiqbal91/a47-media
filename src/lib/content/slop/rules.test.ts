/**
 * ENG-126 U1 — the offset-carrying rules (R1, R2, R25, KTD1).
 *
 * The load-bearing property here is not "the rule finds the tell" — it is that every flag's offsets
 * slice back to the text it claims to have matched. The deterministic stage scans a MASKED copy and
 * splices into the ORIGINAL by those offsets (KTD3); a rule that reports the wrong range writes an
 * edit into the wrong characters, silently.
 */
import { describe, expect, it } from 'vitest'

import { CATALOGUE, patternById, patternIdsForSurface, type PatternId } from './catalogue'
import { LIVE_SLOP_CONFIG } from './config'
import { filterText } from './filter'
import { classifyEmDashes, classifyWithinSentence } from './em-dash'
import { RULES, countWords, flagsPerThousandWords, ruleFor, scanText, type SlopFlag } from './rules'
import { splitSentences } from './sentences'

/** Every flag from every rule over a corpus of mixed prose, used for the whole-set invariants. */
const CORPUS = [
  'The minister said the plan — which took two years — was ready. It could potentially possibly work.',
  '## Strategic Negotiations And Global Partnerships\n\nThe strategic negotiations continue. Global partnerships matter.',
  'It is important to note that the data shows growth. Experts say the market will delve into new areas.',
  'The festival features everything from food stalls to live music, in order to draw crowds.',
  'That’s it. That’s the whole thing. And that changes everything.',
  '- **Performance:** it got faster\n- **Security:** it got safer\n',
  'Great question! I hope this helps. Let me know if you need more.',
  'The company utilized a robust framework. The firm boasts 40 staff. The business showcases its work.',
  'Malaysia posted 4.2% growth — its fastest since 2022 — and the ringgit held. Growth is not just a number, it is a signal.',
]

function allFlags(): SlopFlag[] {
  return CORPUS.flatMap((text) => scanText(text).map((f) => ({ ...f, _text: text }) as SlopFlag))
}

describe('flag offsets are honest (KTD1, KTD3)', () => {
  it('every flag slices back to its own match, in every rule, over the whole corpus', () => {
    for (const text of CORPUS) {
      for (const flag of scanText(text)) {
        expect(text.slice(flag.start, flag.end), `${flag.patternId} @${flag.start}`).toBe(flag.match)
        expect(flag.end).toBeGreaterThan(flag.start)
      }
    }
  })

  it('reports two disjoint ranges for a rule matching twice, each slicing back to its match', () => {
    const text = 'The team utilized one tool and then utilized another.'
    const flags = ruleFor('banned-vocabulary').scan(text)
    expect(flags).toHaveLength(2)
    expect(flags[0]!.end).toBeLessThanOrEqual(flags[1]!.start)
    expect(text.slice(flags[0]!.start, flags[0]!.end)).toBe('utilized')
    expect(text.slice(flags[1]!.start, flags[1]!.end)).toBe('utilized')
  })

  it('terminates on a zero-width-capable pattern rather than looping', () => {
    // The emoji rule's character class can produce an empty match on some inputs; the compliance
    // scanner's `lastIndex` guard is what stops that becoming an infinite loop.
    const text = `# ${'‍'.repeat(40)} Heading Words Here\n\nbody heading words here`
    const start = Date.now()
    const flags = scanText(text)
    expect(Date.now() - start).toBeLessThan(2000)
    expect(Array.isArray(flags)).toBe(true)
  })

  it('returns flags sorted by start offset', () => {
    for (const text of CORPUS) {
      const flags = scanText(text)
      const sorted = [...flags].sort((a, b) => a.start - b.start || a.end - b.end)
      expect(flags).toEqual(sorted)
    }
  })
})

describe('disposition is per instance (R25)', () => {
  it('never attaches a replacement to a structurally-classified pattern', () => {
    for (const flag of allFlags()) {
      if (patternById(flag.patternId).repair === 'structural') {
        expect(flag.replacement, flag.patternId).toBeUndefined()
        expect(flag.disposition).toBe('structural')
      }
    }
  })

  /**
   * ENG-447 (KTD6) narrowed this invariant, and the narrowing is the point of the change.
   *
   * The rule used to be: a mechanical pattern with no replacement is AMBIGUOUS — recorded, and only
   * offered to the structural stage when another flag shares its sentence. That is still true of
   * every pattern except the two ENG-447 must drive to zero. An `em-dash` or `title-case-heading`
   * instance with no mechanical repair is `structural`, so it routes on its own; a lone
   * unrepairable `robust` is still ambiguous and still costs nothing.
   */
  const ROUTES_WITHOUT_A_SECOND_FLAG: readonly PatternId[] = ['em-dash', 'title-case-heading']

  it('derives disposition from the presence of a replacement, never from the pattern alone', () => {
    for (const flag of allFlags()) {
      const repair = patternById(flag.patternId).repair
      const unrepairableDisposition = ROUTES_WITHOUT_A_SECOND_FLAG.includes(flag.patternId)
        ? 'structural'
        : 'ambiguous'
      const expected =
        repair === 'structural' ? 'structural' : flag.replacement === undefined ? unrepairableDisposition : 'mechanical'
      expect(flag.disposition, `${flag.patternId} "${flag.match}"`).toBe(expected)
    }
  })

  it('the carve-out is exactly two patterns — everything else still waits for a second flag', () => {
    // Pinned as a set so widening the carve-out is a reviewed edit rather than a side effect: every
    // id added here turns a lone recorded instance into a model call on every short piece.
    const structuralWhenUnrepairable = new Set(
      allFlags()
        .filter((f) => patternById(f.patternId).repair === 'mechanical' && f.replacement === undefined)
        .filter((f) => f.disposition === 'structural')
        .map((f) => f.patternId),
    )
    expect([...structuralWhenUnrepairable].sort()).toEqual([...ROUTES_WITHOUT_A_SECOND_FLAG].sort())
  })

  it('splits banned vocabulary per word: a context-free swap is mechanical, the rest are recorded', () => {
    const flags = ruleFor('banned-vocabulary').scan('The team utilized a robust, groundbreaking approach.')
    const byMatch = new Map(flags.map((f) => [f.match.toLowerCase(), f]))
    expect(byMatch.get('utilized')?.disposition).toBe('mechanical')
    expect(byMatch.get('utilized')?.replacement).toBe('used')
    expect(byMatch.get('robust')?.disposition).toBe('ambiguous')
    expect(byMatch.get('robust')?.replacement).toBeUndefined()
    expect(byMatch.get('groundbreaking')?.disposition).toBe('ambiguous')
  })

  it('transplants the matched word’s case onto its replacement', () => {
    const flags = ruleFor('banned-vocabulary').scan('Utilized correctly, it works.')
    expect(flags[0]!.replacement).toBe('Used')
  })

  it('prefers the longest lexicon term, so "a myriad of" beats "myriad"', () => {
    const flags = ruleFor('banned-vocabulary').scan('There are a myriad of options.')
    expect(flags).toHaveLength(1)
    expect(flags[0]!.match).toBe('a myriad of')
    expect(flags[0]!.replacement).toBe('many')
  })
})

describe('em dash classification (KTD4, R25)', () => {
  const dense = (sentence: string) => `${sentence} A—B and C—D follow.`

  /**
   * ENG-447 (R7, KTD6) — THE RATE GATE IS GONE. Rewritten rather than deleted, so the change of
   * policy is visible in the diff at the exact assertions that used to state the old one.
   *
   * The pilot's gate reported nothing below 3 dashes AND 0.004 density, on the reading that a
   * single em dash is punctuation and only clusters are a tell. Andre's decision is that every em
   * dash goes: the 30-day measurement found 622 dashes across 93 articles, and a rule that reported
   * none of the ones below its own floor could never reach the zero the tile has to show.
   */
  it('fires on a LONE dash now — the pilot’s rate gate is deleted (AE1)', () => {
    const single = classifyEmDashes('The budget passed — a signal to markets.')
    expect(single).toHaveLength(1)
    expect(single[0]!.subclass).toBe('appositive')
    // The span absorbed both surrounding spaces, so the replacement restores exactly one.
    expect(single[0]!.replacement).toBe(', ')

    // Two dashes in one long sentence: under the old gate, 2 < EM_DASH_MIN_COUNT reported nothing.
    const two = classifyEmDashes('A single dash — like this — is fine in a long passage of prose.')
    expect(two).toHaveLength(2)
  })

  const classifyOne = (sentence: string) => {
    const spans = splitSentences(sentence)
    return classifyWithinSentence(sentence, spans[0]!)
  }

  it('gives a single dash introducing an appositive an unambiguous comma', () => {
    const text = 'The budget passed — a signal to markets.'
    const [flag] = classifyOne(text)
    expect(flag!.subclass).toBe('appositive')
    // The span absorbed both surrounding spaces, so the replacement restores exactly one.
    expect(text.slice(0, flag!.start) + flag!.replacement + text.slice(flag!.end)).toBe(
      'The budget passed, a signal to markets.',
    )
  })

  it('refuses a dash joining two independent clauses — a comma there is a splice', () => {
    const [flag] = classifyOne('The budget passed — the clinics had already closed.')
    expect(flag!.subclass).toBe('independent-clause')
    expect(flag!.replacement).toBeUndefined()
  })

  it('refuses paired dashes whose enclosed span contains a comma', () => {
    const flags = classifyOne('The plan — long, contested — finally passed.')
    expect(flags.map((f) => f.subclass)).toEqual(['paired-with-comma', 'paired-with-comma'])
    expect(flags.every((f) => f.replacement === undefined)).toBe(true)
  })

  it('refuses paired dashes even with no comma inside, per R25’s "only"', () => {
    const flags = classifyOne('The plan — two years in the making — finally passed.')
    expect(flags.map((f) => f.subclass)).toEqual(['paired-no-comma', 'paired-no-comma'])
    expect(flags.every((f) => f.replacement === undefined)).toBe(true)
  })

  // Every string below was classified `appositive` by the first version of this detector, over the
  // real frozen sample. Each substitution it would have shipped is a comma splice — a grammar
  // change, which the surface-form-only decision forbids.
  it.each([
    ['—the reallocation suggests the fund prioritized projects meeting both criteria.', 'a subject with a lexical verb'],
    ['—ports and industrial facilities produce near-term returns while others do not.', 'a plural subject with a bare present verb'],
    ['—Yamal maintained top-tier status in the same tournament environment.', 'a proper-noun subject with a past verb'],
    ['—and that tells us something about what audiences want now.', 'a coordinated clause, not an appositive'],
    ['—two wins, one of them a demolition that sent a message to the tournament.', 'a tail carrying its own comma'],
  ])('never calls %s an appositive (%s)', (tail) => {
    const [flag] = classifyOne(`The point stands${tail}`)
    expect(flag!.subclass).not.toBe('appositive')
    expect(flag!.replacement).toBeUndefined()
  })

  // The SECOND round of the same defect. The shape test replaced two verb lexicons and was recorded
  // as having closed this — it had not. `-ed`/`-s` cannot see an irregular preterite, and
  // `hasFiniteVerb` returned false at the first clause licenser, discarding the main verb after it.
  // All three were measured shipping comma splices at full aggression.
  it.each([
    ['the company withdrew.', 'an irregular past-tense verb the -ed/-s shape cannot see'],
    ['sentiment sank.', 'another irregular preterite'],
    ['demand for chips that firms stockpiled outpaced supply.', 'a main verb AFTER a relative clause'],
  ])('never calls "%s" an appositive (%s)', (tail) => {
    const [flag] = classifyOne(`The lesson is simple — ${tail}`)
    expect(flag!.subclass).toBe('independent-clause')
    expect(flag!.replacement).toBeUndefined()
  })

  // The other direction — the licence must still be SPENT, not ignored. If a licenser stopped
  // consuming a verb these would become 'independent-clause' and a correct free repair would be
  // refused, which is how the fix could over-correct.
  it.each([
    ['a penalty that hit Forest.', 'the relative clause verb is licensed, nothing else follows'],
    ['a signal to markets.', 'a plain noun phrase'],
    ['a milestone for the sector.', 'a noun phrase with a prepositional tail'],
  ])('still calls "%s" an appositive (%s)', (tail) => {
    const [flag] = classifyOne(`Reforms stalled — ${tail}`)
    expect(flag!.subclass).toBe('appositive')
    expect(flag!.replacement).toBe(', ')
  })

  it('still reads a noun/verb homograph after a determiner as a noun', () => {
    // "a signal" is a noun phrase; an over-eager verb list read it as the verb "signal" and
    // refused a repair that is correct.
    const [flag] = classifyOne('The budget passed — a signal to markets.')
    expect(flag!.subclass).toBe('appositive')
  })

  it('refuses a dash standing in for a colon', () => {
    const [flag] = classifyOne('The package covers three areas — health, transport, and housing.')
    expect(flag!.subclass).toBe('colon-substitute')
    expect(flag!.replacement).toBeUndefined()
  })

  it('never edits a dash between figures', () => {
    // ENG-447 (KTD6) — a numeric range now has a mechanical repair: the en dash it should always
    // have been. It is the one non-appositive sub-class with a substitution that cannot change a
    // clause's grammar, because there is no clause — and leaving it ambiguous would have parked a
    // whole sub-class permanently in the tile's "left in, unsafe to fix" column for the sake of a
    // character swap typography already has an answer for.
    const [flag] = classifyOne('Revenue rose over 2020—2024 across the group.')
    expect(flag!.subclass).toBe('numeric-range')
    expect(flag!.replacement).toBe('–')
  })

  it('classifies every dash in a cluster as ambiguous', () => {
    const flags = classifyOne('It was fast — cheap — and simple — somehow.')
    expect(flags).toHaveLength(3)
    expect(flags.every((f) => f.subclass === 'cluster' && f.replacement === undefined)).toBe(true)
  })

  it('carries the surrounding spaces into the span so a comma substitution does not leave " , "', () => {
    const text = dense('The budget passed — a signal.')
    const flags = classifyEmDashes(text).filter((f) => f.subclass === 'appositive')
    expect(flags.length).toBeGreaterThan(0)
    const flag = flags[0]!
    const spliced = text.slice(0, flag.start) + flag.replacement + text.slice(flag.end)
    expect(spliced).toContain('passed, a signal')
    expect(spliced).not.toContain(' , ')
  })
})

describe('the ported pilot rules keep firing (R2)', () => {
  it('negative parallelism', () => {
    expect(ruleFor('negative-parallelism').scan('It is not just a cut, it’s a signal.').length).toBeGreaterThan(0)
  })
  it('superficial -ing', () => {
    expect(ruleFor('superficial-ing').scan('The bill passed, highlighting the urgency.').length).toBe(1)
  })
  it('vague attribution', () => {
    expect(ruleFor('vague-attribution').scan('Analysts say the market will move.').length).toBe(1)
  })
  it('generic conclusion', () => {
    expect(ruleFor('generic-conclusion').scan('Only time will tell.').length).toBe(1)
  })
  it('curly quotes map to their straight equivalents', () => {
    const flags = ruleFor('curly-quotes').scan('“Yes,” he said. It’s done.')
    expect(flags.map((f) => f.replacement)).toEqual(['"', '"', "'"])
  })
  it('emoji in heading deletes the emoji and its trailing space', () => {
    const text = '# 🚀 Launch phase\n'
    const flag = ruleFor('emoji-in-heading').scan(text)[0]!
    expect(text.slice(0, flag.start) + flag.replacement + text.slice(flag.end)).toBe('# Launch phase\n')
  })
  it('mid-sentence bold strips only the markers', () => {
    const text = 'The result was a **significant** change.'
    const flag = ruleFor('mid-sentence-bold').scan(text)[0]!
    expect(text.slice(0, flag.start) + flag.replacement + text.slice(flag.end)).toBe(
      'The result was a significant change.',
    )
  })
  it('copula avoidance restores the copula where the substitute is closed', () => {
    const flags = ruleFor('copula-avoidance').scan('The port serves as a hub. It emerges as a rival.')
    expect(flags[0]!.replacement).toBe('is')
    expect(flags[1]!.replacement).toBeUndefined()
  })
})

describe('title case (R8 — a repair must not damage an entity)', () => {
  it('down-cases a heading whose every word the body itself uses lowercase', () => {
    const text =
      '## Strategic Negotiations And Global Partnerships\n\nThe strategic negotiations and the global partnerships continue.'
    const flag = ruleFor('title-case-heading').scan(text)[0]!
    expect(flag.replacement).toBe('Strategic negotiations and global partnerships')
  })

  it('records rather than guesses when no word appears lowercase in the body', () => {
    const text = '## Bank Negara Raises Rates\n\nपाठ.'
    const flag = ruleFor('title-case-heading').scan(text)[0]!
    // ENG-447 (R8, KTD6): still not guessed at mechanically — but no longer left alone either. It
    // routes to sentence repair, which can settle a heading the body's own evidence cannot.
    expect(flag.disposition).toBe('structural')
    expect(flag.replacement).toBeUndefined()
  })

  // Measured on a real generated article: the per-word version produced
  // "The Licensing Constraint Nobody Talks About" -> "The licensing constraint Nobody Talks about",
  // which is neither title case nor sentence case and is worse than the input.
  it('refuses a PARTIAL conversion — half a repair is worse than none', () => {
    const text =
      '## The Licensing Constraint Nobody Talks About\n\nThe licensing constraint is real and the rules are strict.'
    const flag = ruleFor('title-case-heading').scan(text)[0]!
    expect(flag.disposition).toBe('structural')
    expect(flag.replacement).toBeUndefined()
  })

  it('never emits a replacement that still contains an inner capitalised word', () => {
    const bodies = [
      '## The Licensing Constraint Nobody Talks About\n\nThe licensing constraint is real.',
      '## How BYD Made It Work: The Numbers Behind the Access\n\nThe numbers behind it work.',
      '## What Didn\'t Get Solved\n\nWhat was solved is listed below.',
    ]
    for (const text of bodies) {
      for (const flag of ruleFor('title-case-heading').scan(text)) {
        if (flag.replacement === undefined) continue
        const inner = flag.replacement.split(/\s+/).slice(1).filter((w) => /^[A-Z][a-z]/.test(w))
        expect(inner, `${flag.replacement} still carries inner capitals`).toEqual([])
      }
    }
  })
})

describe('the 15 previously-unimplemented patterns (R2)', () => {
  const fires = (id: Parameters<typeof ruleFor>[0], text: string) =>
    expect(ruleFor(id).scan(text).length, id).toBeGreaterThan(0)

  it('rhetorical / trope openers', () => fires('rhetorical-trope-opener', 'What if I told you the budget already passed?'))
  it('faux-insight setups', () => fires('faux-insight-setup', 'Here’s what nobody tells you about the levy.'))
  it('colon reveals', () => fires('colon-reveal', 'The detail that makes it work: a separate agent grades it.'))
  it('dramatic fragmentation', () => fires('dramatic-fragmentation', 'That’s it. That’s all. Nothing more.'))
  it('fake-profound kickers', () => fires('fake-profound-kicker', 'The levy rose. And that changes everything.'))
  it('rule of three', () => fires('rule-of-three', 'The event features talks, panels, and networking.'))
  it('often-empty adverbs', () => fires('often-empty-adverbs', 'It is literally the first time.'))
  it('false ranges', () => fires('false-ranges', 'It covers everything from tax policy to street food.'))
  it('inline-header vertical lists', () =>
    fires('inline-header-vertical-list', '- **Speed:** it is faster\n- **Safety:** it is safer\n'))
  it('synonym cycling', () =>
    fires(
      'synonym-cycling',
      'The company filed. The firm expanded. The business now leads the market and the group grew.',
    ))
  it('excessive hedging', () => fires('excessive-hedging', 'It could potentially possibly be argued that it works.'))
  it('sycophantic tone', () => fires('sycophantic-tone', 'Great question! The levy rose.'))
  it('chatbot artifacts', () => fires('chatbot-artifacts', 'The levy rose. I hope this helps!'))
  it('knowledge-cutoff disclaimers', () =>
    fires('knowledge-cutoff-disclaimer', 'While specific details are limited, it launched in the 1990s.'))
  it('formulaic challenges sections', () =>
    fires('challenges-future-prospects', 'Despite these challenges, the town continues to thrive.'))

  it('keeps a hedge and deletes only the stacked ones, so the claim keeps its qualification', () => {
    const text = 'It could potentially possibly be argued that the policy works.'
    let out = text
    for (const flag of [...ruleFor('excessive-hedging').scan(text)].reverse()) {
      out = out.slice(0, flag.start) + flag.replacement + out.slice(flag.end)
    }
    expect(out).toBe('It could be argued that the policy works.')
  })

  it('leaves a lone hedge alone — a single qualification is not a tell', () => {
    expect(ruleFor('excessive-hedging').scan('The policy could affect outcomes.')).toEqual([])
  })

  it('carries both sides of a false range through verbatim, figures included', () => {
    const text = 'The programme covers everything from RM10bn in grants to 4,000 new places.'
    const flag = ruleFor('false-ranges').scan(text)[0]!
    const spliced = text.slice(0, flag.start) + flag.replacement + text.slice(flag.end)
    expect(spliced).toBe('The programme covers RM10bn in grants and 4,000 new places.')
    expect(spliced).toContain('RM10bn')
    expect(spliced).toContain('4,000')
  })

  it('leaves a genuine numeric range alone', () => {
    expect(ruleFor('false-ranges').scan('Prices ranging from RM10 to RM50 held steady.')).toEqual([])
  })

  it('does not fire the inline-header list rule on a single bolded bullet', () => {
    expect(ruleFor('inline-header-vertical-list').scan('- **Speed:** it is faster\n')).toEqual([])
  })
})

describe('deletion repairs keep the surrounding prose well-formed', () => {
  const splice = (text: string, flags: SlopFlag[]) => {
    let out = text
    for (const flag of [...flags].reverse()) {
      if (flag.replacement === undefined) continue
      out = out.slice(0, flag.start) + flag.replacement + out.slice(flag.end)
    }
    return out
  }

  it('recases the following word when the deletion starts a sentence', () => {
    const text = 'It is important to note that the data shows growth.'
    expect(splice(text, ruleFor('filler-phrases').scan(text))).toBe('The data shows growth.')
  })

  it('leaves one space when deleting mid-sentence', () => {
    const text = 'This is literally the first time.'
    expect(splice(text, ruleFor('often-empty-adverbs').scan(text))).toBe('This is the first time.')
  })

  it('records rather than deletes an adverb that can be load-bearing', () => {
    const flags = ruleFor('often-empty-adverbs').scan('Only just two survived.')
    expect(flags[0]!.disposition).toBe('ambiguous')
    expect(flags[0]!.replacement).toBeUndefined()
  })

  it('swaps documented filler phrases', () => {
    const text = 'They met in order to sign it, due to the fact that time was short.'
    expect(splice(text, ruleFor('filler-phrases').scan(text))).toBe('They met to sign it, because time was short.')
  })
})

describe('rate helpers', () => {
  it('normalises by length: doubling a piece with unflagged prose halves its rate', () => {
    const body = 'The team utilized a tool. ' + 'Plain sentence here. '.repeat(10)
    // Exactly as many filler words as the body carries, so the padded piece is twice the length
    // with the same single flag.
    const padded = `${body} ${'plain '.repeat(countWords(body)).trim()}`
    expect(countWords(padded)).toBe(countWords(body) * 2)
    const rate = (t: string) => flagsPerThousandWords(scanText(t, ['banned-vocabulary']).length, countWords(t))
    expect(rate(padded)).toBeLessThan(rate(body))
    expect(rate(padded)).toBeCloseTo(rate(body) / 2, 6)
  })

  it('returns zero rather than dividing by zero on empty text', () => {
    expect(flagsPerThousandWords(0, 0)).toBe(0)
  })
})

describe('every rule survives an empty and a whitespace-only input', () => {
  it.each(RULES.map((r) => r.patternId))('%s', (id) => {
    expect(ruleFor(id).scan('')).toEqual([])
    expect(ruleFor(id).scan('   \n\n  ')).toEqual([])
  })
})

describe('the catalogue and the rule registry stay in step', () => {
  it('scans with every pattern by default', () => {
    const text = CORPUS.join('\n\n')
    const fired = new Set(scanText(text).map((f) => f.patternId))
    // Not every pattern fires on this corpus; the assertion is that scanning does not throw for
    // any of them and that the default id list is the whole catalogue.
    expect(scanText(text, CATALOGUE.map((p) => p.id))).toEqual(scanText(text))
    expect(fired.size).toBeGreaterThan(8)
  })
})

describe('ENG-447 U2 — the three rules that change when the live config is in force', () => {
  describe('emoji-anywhere (R6, KTD7)', () => {
    it('AE4: strips an emoji and its trailing space from a post body, changing no word', () => {
      const text = '🚀 Big news: the fund closed its second round today.'
      const flags = ruleFor('emoji-anywhere').scan(text)
      expect(flags).toHaveLength(1)
      expect(flags[0]!.replacement).toBe('')
      const out = text.slice(0, flags[0]!.start) + flags[0]!.replacement + text.slice(flags[0]!.end)
      expect(out).toBe('Big news: the fund closed its second round today.')
    })

    it('leaves headings to emoji-in-heading, so one emoji is never counted twice', () => {
      // The two ids PARTITION the text. Overlapping them would double every heading emoji in
      // `fired` and `shippedFired` — the tile's numerator — and hand the deterministic stage two
      // edits for one span, the second of which it would skip as an overlap.
      const text = '## 🚀 The Heading\n\nBody text with 🎯 a target.'
      const anywhere = ruleFor('emoji-anywhere').scan(text)
      const inHeading = ruleFor('emoji-in-heading').scan(text)
      expect(anywhere).toHaveLength(1)
      expect(anywhere[0]!.match).toContain('🎯')
      expect(inHeading).toHaveLength(1)
      expect(inHeading[0]!.match).toContain('🚀')
      // No overlap at all between the two rules' spans.
      expect(anywhere[0]!.start).toBeGreaterThan(inHeading[0]!.end)
    })

    it('is audience-agnostic: a voice engine reads it aloud or garbles it, so it reaches a listener', () => {
      expect(patternById('emoji-anywhere').audience).toBe('audience_agnostic')
      expect(patternById('emoji-anywhere').repair).toBe('mechanical')
      expect(patternIdsForSurface('spoken')).toContain('emoji-anywhere')
      // AE10's other half: the reader-only rules stay absent from the spoken set.
      expect(patternIdsForSurface('spoken')).not.toContain('em-dash')
      expect(patternIdsForSurface('spoken')).not.toContain('title-case-heading')
      expect(patternIdsForSurface('spoken')).not.toContain('emoji-in-heading')
    })

    it('survives inside a code span, and IS removed from a link label', async () => {
      // ENG-447's plan asked for "an emoji inside a markdown link label or a code span is PROTECTED
      // AND RECORDED". Two corrections, both from the code rather than the plan:
      //
      //   1. A fully-protected span is not "recorded" and cannot be. The deterministic stage scans
      //      a MASKED copy, so a rule never sees a protected character at all — there is no flag to
      //      record. Only a match that STRADDLES a protected boundary reaches `skip('protected-
      //      range')`. Recording the inside of a code span would need a second scan of the unmasked
      //      text, which is precisely the leak masking exists to prevent.
      //   2. A link LABEL is not protected, and should not be. `protected-ranges.ts` covers the
      //      `(url)` target and deliberately not the text. Deleting an emoji from a label changes no
      //      destination and no word; protecting link text would exempt a large share of social copy
      //      from every rule in the catalogue.
      const text = 'Use `emoji 🚀 here` in code, and [🎯 read more](https://example.com/a) after.'
      const result = await filterText({
        text,
        surface: 'written',
        language: 'en',
        config: LIVE_SLOP_CONFIG,
        disclaimerTexts: [],
        outletNames: [],
        rewrite: (async () => {
          throw new Error('no rewrite expected')
        }) as never,
      })
      expect(result.text).toBe('Use `emoji 🚀 here` in code, and [read more](https://example.com/a) after.')
      expect(result.record.edits).toHaveLength(1)
      expect(result.record.edits[0]!.before).toBe('🎯 ')
      // And the URL is byte-identical, which is the protection that was actually at stake.
      expect(result.text).toContain('https://example.com/a')
    })

    it('flags a run of emoji as one instance, and several runs separately', () => {
      const flags = ruleFor('emoji-anywhere').scan('Great 🎉🎊 news, and more 🚀 later.')
      expect(flags).toHaveLength(2)
    })
  })

  describe('every em dash is classified now (R7, KTD6)', () => {
    it('a lone independent-clause dash is STRUCTURAL, so it routes on its own (AE2, AE10)', () => {
      // Today a span needs a SECOND flag in its sentence before the structural stage is offered it
      // (R25's cost rule). A dash that must go and has no mechanical repair has to be able to route
      // by itself, or R7's "every em dash is removed" is unreachable for seven of the eight
      // sub-classes.
      const flags = ruleFor('em-dash').scan('Talks collapsed — the company withdrew.')
      expect(flags).toHaveLength(1)
      expect(flags[0]!.subclass).toBe('independent-clause')
      expect(flags[0]!.disposition).toBe('structural')
      expect(flags[0]!.replacement).toBeUndefined()
    })

    it('an appositive dash stays MECHANICAL — a free repair is not sent to a model', () => {
      const text = 'The regulator moved first — a rare step.'
      const flags = ruleFor('em-dash').scan(text)
      expect(flags[0]!.disposition).toBe('mechanical')
      // AE1: the dash becomes a comma and every other character is unchanged.
      expect(text.slice(0, flags[0]!.start) + flags[0]!.replacement + text.slice(flags[0]!.end)).toBe(
        'The regulator moved first, a rare step.',
      )
    })

    it('a numeric range is mechanical and becomes an en dash', () => {
      const text = 'Revenue rose over 2019—2021 across the group.'
      const flags = ruleFor('em-dash').scan(text)
      expect(flags[0]!.disposition).toBe('mechanical')
      const out = text.slice(0, flags[0]!.start) + flags[0]!.replacement + text.slice(flags[0]!.end)
      expect(out).toBe('Revenue rose over 2019–2021 across the group.')
    })

    it.each(['colon-substitute', 'paired-with-comma', 'paired-no-comma', 'cluster'] as const)(
      'the %s sub-class is structural, not ambiguous',
      (subclass) => {
        const samples: Record<string, string> = {
          'colon-substitute': 'The plan had three parts — money, land, and time, all contested.',
          'paired-with-comma': 'The plan — long, contested — finally passed.',
          'paired-no-comma': 'The plan — two years in the making — finally passed.',
          cluster: 'It was fast — cheap — and simple — somehow.',
        }
        const flags = ruleFor('em-dash').scan(samples[subclass]!)
        expect(flags.length).toBeGreaterThan(0)
        expect(flags.every((f) => f.subclass === subclass)).toBe(true)
        expect(flags.every((f) => f.disposition === 'structural')).toBe(true)
      },
    )
  })

  describe('an unsettled Title Case heading routes on its own (R8, KTD6)', () => {
    it('AE3: a heading the body can settle is down-cased mechanically', () => {
      const text =
        '## Why This Transmission Channel Matters\n\nRates move slowly, and this transmission channel matters because it works.'
      const flags = ruleFor('title-case-heading').scan(text)
      expect(flags).toHaveLength(1)
      expect(flags[0]!.disposition).toBe('mechanical')
      expect(flags[0]!.replacement).toBe('Why this transmission channel matters')
    })

    it('AE3: a heading carrying a proper noun the body never lowercases is STRUCTURAL', () => {
      // "Bank Negara Raises Rates" must not become "Bank negara raises rates". The all-or-nothing
      // rule already refuses the partial down-case; ENG-447 changes what happens to the refusal —
      // it becomes a structural candidate that routes to sentence repair, rather than an ambiguous
      // flag that is recorded and left.
      const text = '## Bank Negara Raises Rates\n\nThe central bank moved on Tuesday.'
      const flags = ruleFor('title-case-heading').scan(text)
      expect(flags).toHaveLength(1)
      expect(flags[0]!.disposition).toBe('structural')
      expect(flags[0]!.replacement).toBeUndefined()
    })
  })
})
