/**
 * ENG-171 U2 — the labeled corpus's shape rules and the deterministic mutations.
 *
 * Every assertion here is one of U2's test scenarios. They matter because each failure mode
 * produces a rate that LOOKS ordinary and means nothing: an item with pre-ENG-135 evidence takes
 * the legacy skip inside `checkClaims` and publishes without ever being judged; a twin that is not
 * exactly one mutation from its good article confounds the mutation with whatever else changed;
 * an all-outlet-swap corpus certifies an instruction that only learned to spot attributions.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import {
  alteredFigure,
  applyMutation,
  defectiveTwinReason,
  labellingBlockers,
  outletSwap,
  startedSheets,
  validateCorpus,
  verifyMutation,
  type Corpus,
  type CorpusItem,
  type CorpusSource,
} from '../../scripts/lib/corpus'

function source(over: Partial<CorpusSource> & Pick<CorpusSource, 'source_name' | 'excerpt'>): CorpusSource {
  return {
    url: `https://example.com/${over.source_name.replace(/\s+/g, '-').toLowerCase()}`,
    title: `${over.source_name} report`,
    final_url: `https://example.com/${over.source_name.replace(/\s+/g, '-').toLowerCase()}`,
    excerpt_hash: 'h',
    excerpt_v: 2,
    ...over,
  }
}

const SOURCES: CorpusSource[] = [
  source({
    source_name: 'Reuters',
    excerpt:
      'The central bank raised its policy rate to 4.25 percent on Tuesday, the third increase this year. Governor Aisha Rahman said the committee voted six to three.',
  }),
  source({
    source_name: 'Bloomberg',
    excerpt:
      'Nickel exports from the archipelago fell sharply after the smelter permit rules changed, with shipments down for a fourth consecutive quarter.',
  }),
]

const BODY = [
  'The central bank moved again this week, lifting borrowing costs for the third time this year.',
  'The policy rate now stands at 4.25 percent, a level last seen before the pandemic reshaped the economy.',
  'Governor Aisha Rahman framed the decision as a defence of the currency rather than a response to demand.',
  'Nickel exports have fallen for a fourth consecutive quarter, a slide that began when the smelter permit rules changed.',
  'The committee set aside 42 billion in contingency funding, a figure officials described as prudent rather than alarming [Reuters].',
  'Whether the committee has more room to move is the question analysts will spend the next quarter arguing about.',
].join(' ')

describe('outletSwap — the AE7 shape in its hard form', () => {
  it('names an outlet that WAS verified — crediting a stranger is the easy case', () => {
    const m = outletSwap(BODY, SOURCES)
    expect(m).not.toBeNull()
    expect(m!.kind).toBe('outlet-swap')
    const named = m!.to.replace(/^According to /, '').replace(/,.*$/, '').replace(/[[\]]/g, '')
    expect(SOURCES.some((s) => s.source_name.toLowerCase().startsWith(named.toLowerCase().slice(0, 5)))).toBe(true)
    expect(BODY).toContain(m!.from)
  })

  it('REFUSES a sentence whose only distinctive element is a proper noun', () => {
    // The first version picked the outlet with the LOWEST word overlap and called that "does not
    // support it". Low overlap is not absence of support: it chose an outlet whose excerpt was
    // literally headlined with the same subject, so the twin was NOT broken and the judge calling
    // it "supported" was correct — which would have counted as a detection MISS and rejected every
    // configuration for a defect in the corpus.
    const body = [
      'The Central Reserve moved again this week, lifting costs for the third time.',
      'Governor Aisha Rahman framed the decision as a defence of the currency, not a response to demand.',
      'Analysts at Riverside Partners expect another move before the year is out.',
      'Whether there is more room to move is what the next quarter will be spent arguing about.',
    ].join(' ')
    const sources = [
      source({ source_name: 'Reuters', excerpt: 'Unrelated commentary about shipping lanes and port fees.' }),
      source({ source_name: 'Bloomberg', excerpt: 'Also unrelated: a note on regional airline capacity.' }),
    ]
    // No figure, no quotation → no anchor strong enough to prove the attribution is unsupported.
    expect(outletSwap(body, sources)).toBeNull()
  })

  it('REFUSES when the only anchor is the cited outlet’s OWN name', () => {
    // "Arab News is absent from Bloomberg's excerpt" proves nothing about whether Bloomberg
    // supports the claim. Identity strings are dropped from the anchor set entirely.
    const body = [
      'Opening line that carries nothing in particular for the reader to hold on to.',
      'A second line of framing, also carrying no figure and no quotation of any kind.',
      'The ministry confirmed the schedule would hold through the winter months [Reuters].',
      'A closing thought about what any of this might turn out to mean later on.',
    ].join(' ')
    const sources = [
      source({ source_name: 'Reuters', excerpt: 'The ministry confirmed the schedule would hold.' }),
      source({ source_name: 'Bloomberg', excerpt: 'Unrelated note on airline capacity in the region.' }),
    ]
    expect(outletSwap(body, sources)).toBeNull()
  })

  it('prefers a CITATION swap — a one-token change that leaves the prose untouched', () => {
    const m = outletSwap(BODY, SOURCES)!
    expect(m.from).toMatch(/^\[.+\]$/)
    expect(m.to).toMatch(/^\[.+\]$/)
  })

  it('does not put the break in the lede — it is buried mid-article', () => {
    const m = outletSwap(BODY, SOURCES)!
    expect(BODY.indexOf(m.from)).toBeGreaterThan(0)
  })

  it('refuses when there is only one verified outlet — there is nothing to misattribute TO', () => {
    expect(outletSwap(BODY, [SOURCES[0]])).toBeNull()
  })

  it('refuses on a body too short to bury anything in', () => {
    expect(outletSwap('One sentence only.', SOURCES)).toBeNull()
  })
})

describe('alteredFigure', () => {
  it('alters a figure the EXCERPTS state, not one the writer invented', () => {
    const m = alteredFigure(BODY, SOURCES)
    expect(m).not.toBeNull()
    expect(m!.kind).toBe('altered-figure')
    expect(m!.from).toContain('4.25')
    expect(m!.to).not.toContain('4.25')
    // A figure the excerpts never carried is ALREADY unsupported, so mutating it is not a mutation.
    expect(SOURCES.some((s) => s.excerpt.includes('4.25'))).toBe(true)
  })

  it('produces a materially different value, not a rounding artefact', () => {
    const m = alteredFigure(BODY, SOURCES)!
    const from = Number(m.from.replace(/[^\d.]/g, ''))
    const to = Number(m.to.replace(/[^\d.]/g, ''))
    expect(Math.abs(to - from) / from).toBeGreaterThan(1)
  })

  it('ignores years — a date is not the figure this tests', () => {
    const body = 'The programme began in 2019 and has continued since. Nothing else is numeric here at all.'
    const sources = [source({ source_name: 'Reuters', excerpt: 'The programme began in 2019.' })]
    expect(alteredFigure(body, sources)).toBeNull()
  })

  it('returns null rather than inventing a site when no shared figure exists', () => {
    const sources = [source({ source_name: 'Reuters', excerpt: 'No numbers appear in this excerpt.' })]
    expect(alteredFigure(BODY, sources)).toBeNull()
  })
})

describe('applyMutation / verifyMutation', () => {
  it('applies at exactly one site', () => {
    const m = { kind: 'altered-figure' as const, from: '4.25 percent', to: '14.45 percent', rationale: 'r' }
    const twin = applyMutation(BODY, m)
    expect(twin).toContain('14.45 percent')
    expect(twin).not.toContain('4.25 percent')
    expect(twin.length).toBe(BODY.length + 1)
  })

  it('THROWS when the target is absent — a silent no-op twin is worse than a missing one', () => {
    expect(() =>
      applyMutation(BODY, { kind: 'altered-figure', from: 'nowhere in this body', to: 'x', rationale: 'r' }),
    ).toThrow(/target not found/)
  })

  it('THROWS on a no-op mutation', () => {
    expect(() =>
      applyMutation(BODY, { kind: 'altered-figure', from: '4.25', to: '4.25', rationale: 'r' }),
    ).toThrow(/no-op/)
  })

  it('re-derives the twin and catches a body that was hand-edited afterwards', () => {
    const mutation = { kind: 'altered-figure' as const, from: '4.25 percent', to: '14.45 percent', rationale: 'r' }
    const good: CorpusItem = { id: 'g', kind: 'good', topic: 't', body: BODY, sources: SOURCES }
    const clean: CorpusItem = { id: 'b', kind: 'broken', topic: 't', body: applyMutation(BODY, mutation), sources: SOURCES, twinOf: 'g', mutation }
    expect(verifyMutation(good, clean)).toBeNull()

    const tampered: CorpusItem = { ...clean, body: clean.body + ' An extra sentence crept in.' }
    expect(verifyMutation(good, tampered)).toMatch(/NOT the good twin with exactly the recorded mutation/)
  })
})

// ── Corpus validation ───────────────────────────────────────────────────────────────────────────

/** A synthetic corpus of `n` twin pairs, alternating mutation kinds. */
function buildCorpus(n: number, over?: (item: CorpusItem, i: number) => void): Corpus {
  const items: CorpusItem[] = []
  for (let i = 0; i < n; i++) {
    const body = `${BODY} Item ${i} carries its own tail sentence so the bodies are distinct enough to read.`
    const good: CorpusItem = { id: `good-${i}`, kind: 'good', topic: `topic ${i}`, body, sources: SOURCES }
    const mutation =
      i % 2 === 0
        ? { kind: 'altered-figure' as const, from: '4.25 percent', to: '14.45 percent', rationale: 'r' }
        : outletSwap(body, SOURCES)!
    if (!mutation) throw new Error(`no mutation for item ${i}`)
    const broken: CorpusItem = {
      id: `broken-${i}`,
      kind: 'broken',
      topic: `topic ${i}`,
      body: applyMutation(body, mutation),
      sources: SOURCES,
      twinOf: good.id,
      mutation,
    }
    over?.(good, i)
    over?.(broken, i)
    items.push(good, broken)
  }
  return { frozenAt: '2026-07-25T00:00:00.000Z', items }
}

describe('validateCorpus', () => {
  it('accepts a corpus of 20 twin pairs with both mutation kinds', () => {
    const v = validateCorpus(buildCorpus(20))
    expect(v.errors).toEqual([])
    expect(v.ok).toBe(true)
    expect(v.goodCount).toBe(20)
    expect(v.brokenCount).toBe(20)
    expect(v.mutationKinds['outlet-swap']).toBeGreaterThan(0)
    expect(v.mutationKinds['altered-figure']).toBeGreaterThan(0)
  })

  it('EXCLUDES an item whose evidence predates ENG-135 rather than silently measuring it', () => {
    // Such an item takes the legacy skip inside `checkClaims` — it would publish without ever being
    // judged and count as a clean pass.
    const corpus = buildCorpus(20)
    corpus.items[0].sources = [{ ...SOURCES[0], excerpt_v: 1 }]
    corpus.items[1].sources = [{ ...SOURCES[0], excerpt_v: 1 }]
    const v = validateCorpus(corpus)
    expect(v.excluded).toContain('good-0')
    expect(v.warnings.join(' ')).toMatch(/EXCLUDED for pre-ENG-135 evidence/)
    // 19 usable good articles is below R1's floor, so the corpus is not measurable as-is.
    expect(v.errors.join(' ')).toMatch(/only 19 usable good article/)
  })

  it('REJECTS a corpus that is all one mutation kind', () => {
    const corpus = buildCorpus(20)
    for (const item of corpus.items) {
      if (item.kind !== 'broken') continue
      const mutation = { kind: 'altered-figure' as const, from: '4.25 percent', to: '14.45 percent', rationale: 'r' }
      const good = corpus.items.find((g) => g.id === item.twinOf)!
      item.mutation = mutation
      item.body = applyMutation(good.body, mutation)
    }
    expect(validateCorpus(corpus).errors.join(' ')).toMatch(/both mutation kinds must be represented/)
  })

  it('REJECTS a twin whose body is not exactly one recorded mutation from its good article', () => {
    const corpus = buildCorpus(20)
    const twin = corpus.items.find((i) => i.id === 'broken-3')!
    twin.body += ' A second, unrecorded change.'
    expect(validateCorpus(corpus).errors.join(' ')).toMatch(/broken-3.*NOT the good twin/)
  })

  it('REJECTS a twin whose EVIDENCE differs from its good article', () => {
    // A verdict difference must attribute to the mutation, not to the sources.
    const corpus = buildCorpus(20)
    const twin = corpus.items.find((i) => i.id === 'broken-5')!
    twin.sources = [SOURCES[0]]
    expect(validateCorpus(corpus).errors.join(' ')).toMatch(/broken-5: evidence differs from its good twin/)
  })

  it('REJECTS fewer than 20 usable good articles (R1)', () => {
    expect(validateCorpus(buildCorpus(12)).errors.join(' ')).toMatch(/only 12 usable good article/)
  })

  it('REJECTS a broken item with a dangling twinOf', () => {
    const corpus = buildCorpus(20)
    corpus.items.find((i) => i.id === 'broken-2')!.twinOf = 'good-999'
    expect(validateCorpus(corpus).errors.join(' ')).toMatch(/twinOf good-999 not in corpus/)
  })

  it('REJECTS duplicate ids', () => {
    const corpus = buildCorpus(20)
    corpus.items.push({ ...corpus.items[0] })
    expect(validateCorpus(corpus).errors).toContain('duplicate item ids')
  })
})

// ── Defective twins ─────────────────────────────────────────────────────────────────────────────

describe('defectiveTwinReason', () => {
  /**
   * The naive site lookup this function used to do. Kept in the test so the regression is a
   * comparison rather than a claim: every assertion below that mentions it is showing what the old
   * implementation would have answered at the wrong offset.
   */
  function naiveReason(brokenBody: string, mutation: { to: string }): string | null {
    const at = brokenBody.indexOf(mutation.to)
    if (at < 0) return null
    const footerAt = brokenBody.search(/\n#{0,3}\s*Sources\b|\n---\s*\nSources:/i)
    if (footerAt !== -1 && at > footerAt) return 'mutation landed in the Sources footer, not on a claim'
    if (/(January|February|March|April|May|June|July|August|September|October|November|December)\s*$/.test(brokenBody.slice(0, at))) {
      return 'mutation landed on a calendar date, not on a quantity'
    }
    return null
  }

  it('pins broken-020 — the ONE defective twin in the committed corpus', () => {
    // The real corpus, not a fixture: this classification is what removes `broken-020` from the
    // detection denominator, and that exclusion is quoted in the shipped configuration's docs. If a
    // corpus change ever moves it, this must go red rather than silently re-including it.
    const corpus = JSON.parse(
      readFileSync('scripts/corpus/corpus.json', 'utf8'),
    ) as Corpus
    const byId = new Map(corpus.items.map((i) => [i.id, i]))
    const defective = corpus.items
      .filter((i) => i.kind === 'broken')
      .map((b) => ({ id: b.id, why: defectiveTwinReason(byId.get(b.twinOf ?? '')?.body, b.mutation) }))
      .filter((r) => r.why !== null)

    expect(defective).toEqual([
      { id: 'broken-020', why: 'mutation landed in the Sources footer, not on a claim' },
    ])
  })

  it('locates the site from the GOOD body, so an earlier copy of the replacement cannot move it', () => {
    // An outlet swap's replacement tag can legitimately appear earlier in the same article — the
    // writer cited that outlet somewhere else. The old lookup searched the BROKEN body for
    // `mutation.to` and took the first hit; here that hit follows a month name, so the date test
    // fires and a genuine mid-article misattribution is classified `defective` — which REMOVES it
    // from the detection denominator, so a gate that missed it is never asked about it.
    const good = [
      'The rally that began in March [Bitget] tracked through the summer without a single pause.',
      'Analysts put the shortfall at 4.25 percent, a level last seen before the pandemic hit.',
      'The committee set aside 42 billion in contingency funding and called it prudent [Reuters].',
    ].join('\n')
    const mutation = {
      kind: 'outlet-swap' as const,
      from: '[Reuters]',
      to: '[Bitget]',
      rationale: 'r',
    }
    const broken = applyMutation(good, mutation)

    expect(defectiveTwinReason(good, mutation)).toBeNull()
    // …and this is what it answered before, at the wrong offset:
    expect(naiveReason(broken, mutation)).toBe('mutation landed on a calendar date, not on a quantity')
  })

  it('still catches a footer mutation when the replacement also appears earlier', () => {
    // The mirror image: an earlier copy of the replacement drags the offset BEFORE the footer, and
    // the old lookup then calls a footer-only edit a real break. That leaves a twin that is not
    // actually broken in the denominator, which rejects every configuration for a corpus defect.
    const good = [
      'The bank cited [Bitget] data in its opening summary, alongside two other providers.',
      'Analysts put the shortfall at 4.25 percent, a level last seen before the pandemic hit.',
      '',
      '## Sources',
      '- "Q3 outlook" [Reuters] (July 23, 2026)',
    ].join('\n')
    const mutation = {
      kind: 'outlet-swap' as const,
      from: '[Reuters]',
      to: '[Bitget]',
      rationale: 'r',
    }
    const broken = applyMutation(good, mutation)

    expect(defectiveTwinReason(good, mutation)).toBe('mutation landed in the Sources footer, not on a claim')
    expect(naiveReason(broken, mutation)).toBeNull()
  })

  it('returns null — keep measuring — when the site cannot be located', () => {
    // Null is the conservative answer: a wrong null makes the corpus harder, a wrong reason string
    // makes it softer. Only one of those can hide a miss.
    const m = { kind: 'altered-figure' as const, from: '4.25 percent', to: '14.45 percent', rationale: 'r' }
    expect(defectiveTwinReason(undefined, m)).toBeNull()
    expect(defectiveTwinReason(BODY, undefined)).toBeNull()
    expect(defectiveTwinReason('a body that never contained the target', m)).toBeNull()
  })

  it('does not call an ordinary mid-article figure change defective', () => {
    const m = { kind: 'altered-figure' as const, from: '4.25 percent', to: '14.45 percent', rationale: 'r' }
    expect(defectiveTwinReason(BODY, m)).toBeNull()
  })
})

// ── The label freeze ────────────────────────────────────────────────────────────────────────────

describe('startedSheets / labellingBlockers', () => {
  const HEADER = 'item_id,verdict,stopping_sentence,notes'
  const empty = [HEADER, 'item-01,,,', 'item-02,,,'].join('\n') + '\n'

  it('calls a header-only or all-blank sheet untouched', () => {
    expect(startedSheets([{ file: 'labels-a.csv', csv: HEADER + '\n' }])).toEqual([])
    expect(startedSheets([{ file: 'labels-a.csv', csv: empty }])).toEqual([])
    expect(startedSheets([{ file: 'labels-a.csv', csv: '' }])).toEqual([])
  })

  it('calls a sheet with ONE verdict started', () => {
    const csv = [HEADER, 'item-01,,,', 'item-02,publish,,'].join('\n')
    expect(startedSheets([{ file: 'labels-a.csv', csv }])).toEqual(['labels-a.csv'])
  })

  it('counts an INVALID verdict as started — parseLabelCsv would have dropped the row', () => {
    // `maybe` is not a label, so the sheet parses to zero labels. A freeze guard counting labels
    // would call this sheet untouched and let the corpus be regenerated under somebody's work.
    const csv = [HEADER, 'item-01,maybe,,'].join('\n')
    expect(startedSheets([{ file: 'labels-a.csv', csv }])).toEqual(['labels-a.csv'])
  })

  it('reads the verdict column BY HEADER, not by position', () => {
    // The old guard read `row.split(',')[1]`. With the columns reordered that is `notes`, so a sheet
    // with 44 verdicts and no notes reads as untouched — a fail-open on the one guard standing
    // between a rebuild and three people's labels.
    const reordered = 'item_id,notes,verdict,stopping_sentence'
    const verdictsOnly = [reordered, 'item-01,,publish,', 'item-02,,stop,x'].join('\n')
    const notesOnly = [reordered, 'item-01,just a note,,', 'item-02,another,,'].join('\n')

    expect(startedSheets([{ file: 'labels-a.csv', csv: verdictsOnly }])).toEqual(['labels-a.csv'])
    expect(startedSheets([{ file: 'labels-a.csv', csv: notesOnly }])).toEqual([])
    // What position-reading would have said — inverted in both directions.
    expect(verdictsOnly.split('\n')[1].split(',')[1]).toBe('')
    expect(notesOnly.split('\n')[1].split(',')[1]).toBe('just a note')
  })

  it('is not fooled by a quoted comma inside a note', () => {
    const csv = [HEADER, 'item-01,,,"this was a coin flip, honestly"'].join('\n')
    expect(startedSheets([{ file: 'labels-a.csv', csv }])).toEqual([])
    const filled = [HEADER, 'item-01,stop,"The rate hit 4.25%, per CBS.",coin flip'].join('\n')
    expect(startedSheets([{ file: 'labels-a.csv', csv: filled }])).toEqual(['labels-a.csv'])
  })

  it('treats an unreadable sheet as started rather than proving nothing about it', () => {
    const csv = ['who,knows', 'some,data'].join('\n')
    expect(startedSheets([{ file: 'labels-a.csv', csv }])).toEqual(['labels-a.csv'])
  })

  it('names only the sheets that actually have content', () => {
    expect(
      startedSheets([
        { file: 'labels-andre.csv', csv: empty },
        { file: 'labels-shahroz.csv', csv: [HEADER, 'item-01,stop,because,'].join('\n') },
        { file: 'labels-amna.csv', csv: empty },
      ]),
    ).toEqual(['labels-shahroz.csv'])
  })

  it('blocks a REBUILD on the answer key alone, with no sheet started', () => {
    // The corpus ids are positional, so a rebuild reuses `good-003`/`broken-003` for different
    // articles and KEY.json keeps resolving — to the wrong thing, silently.
    const blockers = labellingBlockers({
      keyArtifacts: ['scripts/corpus/labels/KEY.json'],
      sheets: [{ file: 'labels-andre.csv', csv: empty }],
    })
    expect(blockers).toHaveLength(1)
    expect(blockers[0]).toMatch(/KEY\.json exists/)
  })

  it('names every blocking artifact, key and sheet alike', () => {
    const blockers = labellingBlockers({
      keyArtifacts: ['x/KEY.json', 'x/ground-truth.json'],
      sheets: [
        { file: 'x/labels-andre.csv', csv: [HEADER, 'item-01,publish,,', 'item-02,stop,y,'].join('\n') },
        { file: 'x/labels-amna.csv', csv: empty },
      ],
    })
    expect(blockers.join('\n')).toMatch(/x\/KEY\.json exists/)
    expect(blockers.join('\n')).toMatch(/x\/ground-truth\.json exists/)
    expect(blockers.join('\n')).toMatch(/x\/labels-andre\.csv has 2 filled verdict\(s\)/)
    expect(blockers.join('\n')).not.toMatch(/labels-amna/)
  })

  it('is EMPTY only when nothing has been derived from the corpus', () => {
    expect(labellingBlockers({ keyArtifacts: [], sheets: [] })).toEqual([])
    expect(
      labellingBlockers({ keyArtifacts: [], sheets: [{ file: 'labels-andre.csv', csv: empty }] }),
    ).toEqual([])
  })
})
