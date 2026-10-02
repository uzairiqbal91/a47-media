import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  articleLengthPhrase,
  articleWordBand,
  suggestedArticleWordBand,
  HOUSE_RESOLVED_CONSTRAINTS,
  PLAUSIBLE_ARTICLE_WORDS,
} from '@/lib/lens/writer-constraints'
import {
  resolveWriterConstraints,
  WRITER_CONSTRAINT_COLUMNS,
} from '@/lib/clients/lens-writer-constraints'
import { specNameStatesLength } from '@/lib/automation/pipeline'

/**
 * Article length as a lens fact.
 *
 * Before this, NOTHING stated how long an article should be — the lens covers sentences and
 * paragraphs, and the guideline's §5 format mix was deleted by ENG-241. The storyboard's
 * `Target Length:` field therefore received whatever string was nearest (a prose description, or a
 * format spec literally named "Custom Text") and the model invented a number to fill it: run
 * fb69fb36 shipped 621 words for a publication whose own samples average 198.
 */

/** Every column the resolver demands be present, so a fixture row is never silently house-defaulted. */
function lensRow(overrides: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = { id: 'v1', version_number: 3 }
  for (const column of WRITER_CONSTRAINT_COLUMNS) row[column] = null
  return { ...row, ...overrides }
}

const CONFIRMED = {
  writer_max_sentence_words: 20,
  writer_max_paragraph_sentences: 4,
  writer_max_paragraph_words: 60,
  writer_forbid_body_questions: true,
  writer_forbid_body_exclamations: true,
  writer_opening_summary_enabled: false,
  writer_opening_summary_bullet_count: 3,
  writer_opening_summary_max_words_per_bullet: 20,
  writer_research_posture: 'evergreen',
  writer_constraints_confirmed_at: '2026-08-07T14:41:32.164Z',
  writer_constraints_confirmed_by: 'user-1',
  writer_constraints_confirmed_by_name: 'pengu',
}

describe('articleWordBand / articleLengthPhrase', () => {
  it('turns a measured average into the range a publication actually writes to', () => {
    // xyz-2's six onboarding samples average 198 words. ±25% gives 148-248 — within two words of
    // what that client's own (now-deleted) §5 stated for its dominant format, 150-250. The
    // measurement and the client's written policy agree independently, which is the strongest
    // available evidence that the band is the right shape.
    expect(articleWordBand(198)).toEqual({ min: 148, max: 248 })
    expect(articleLengthPhrase(198)).toBe('about 148-248 words')
  })

  it('states NO length for every shape that is not a usable number', () => {
    // Absent and null must mean the same thing, or callers acquire a third state to get wrong.
    expect(articleLengthPhrase(null)).toBeNull()
    expect(articleLengthPhrase(undefined)).toBeNull()
    expect(articleLengthPhrase(0)).toBeNull()
    expect(articleLengthPhrase(-5)).toBeNull()
    expect(articleLengthPhrase(Number.NaN)).toBeNull()
    // A band object present but empty is the same answer as no band at all — check nothing.
    expect(articleLengthPhrase(null, { min: null, max: null })).toBeNull()
  })
})

describe('suggestedArticleWordBand — the band an operator is offered to confirm', () => {
  it('is target ±15% rounded to the nearest 25 (AE2)', () => {
    // 700 ±15% is 595-805; an operator confirms 600 to 800. The one real client band on record —
    // Daman's 600-800 around a 700 target — is exactly this, which is why ±15% and not wider.
    expect(suggestedArticleWordBand(700)).toEqual({ min: 600, max: 800 })
  })

  it('rounds a bound landing exactly between two multiples of 25 upward, not arbitrarily', () => {
    // 250 is the smallest target whose lower bound lands on a perfect .5 of a 25-step: 212.5 and
    // 287.5. Ties must resolve one stated way or two readers of the same target disagree.
    expect(suggestedArticleWordBand(250)).toEqual({ min: 225, max: 300 })
  })

  it('clamps to the band fields’ own validity bounds, so a suggestion is never refused on save', () => {
    // 80 ±15% would suggest 75, which the route, the card and the DB CHECK all reject. Offering a
    // value the save refuses is worse than offering none: the operator clicks Apply and then reads
    // an error naming a number they never typed.
    const tiny = suggestedArticleWordBand(PLAUSIBLE_ARTICLE_WORDS.min)
    expect(tiny!.min).toBe(PLAUSIBLE_ARTICLE_WORDS.min)
    expect(tiny!.min).toBeGreaterThanOrEqual(PLAUSIBLE_ARTICLE_WORDS.min)
    const huge = suggestedArticleWordBand(PLAUSIBLE_ARTICLE_WORDS.max)
    expect(huge!.max).toBe(PLAUSIBLE_ARTICLE_WORDS.max)
  })

  it('suggests NOTHING without a target (AE5)', () => {
    // A workspace whose seed was skipped has no number to derive from. A suggestion built on a
    // guess is the invented-figure behaviour this whole column exists to remove.
    expect(suggestedArticleWordBand(null)).toBeNull()
    expect(suggestedArticleWordBand(undefined)).toBeNull()
    expect(suggestedArticleWordBand(0)).toBeNull()
    expect(suggestedArticleWordBand(-5)).toBeNull()
    expect(suggestedArticleWordBand(Number.NaN)).toBeNull()
  })

  it('is TIGHTER than the prompt band — the two derivations do different jobs', () => {
    // Mutation that kills this: making the suggestion call `articleWordBand`. The prompt band is
    // generous on purpose (nothing counts the result); this one seeds a band that COUNTS.
    const prompt = articleWordBand(700)
    const suggested = suggestedArticleWordBand(700)!
    expect(suggested.min).toBeGreaterThan(prompt.min)
    expect(suggested.max).toBeLessThan(prompt.max)
  })
})

describe('articleLengthPhrase — the confirmed band outranks the target (R8 / KTD5)', () => {
  it('states the confirmed band, not the target-derived range (AE6)', () => {
    // The defect this closes: the writer instructed "about 525-875 words" while the check counts
    // against 600-800. Every piece obeying its own instruction near the edge is a violation nobody
    // asked for.
    expect(articleLengthPhrase(700, { min: 600, max: 800 })).toBe('600-800 words')
    expect(articleLengthPhrase(700)).toBe('about 525-875 words')
  })

  it('names whichever single bound exists rather than falling back to the target', () => {
    // A half-confirmed band is still a rule somebody agreed to. Routing back to the ±25% phrase
    // here would instruct a range that contradicts the one bound being counted.
    expect(articleLengthPhrase(700, { min: 600, max: null })).toBe('at least 600 words')
    expect(articleLengthPhrase(700, { min: null, max: 800 })).toBe('no more than 800 words')
    expect(articleLengthPhrase(null, { min: 600, max: null })).toBe('at least 600 words')
    expect(articleLengthPhrase(null, { min: null, max: 800 })).toBe('no more than 800 words')
  })

  it('keeps the band-less output byte-identical to what shipped before', () => {
    // The ±25% phrasing is pinned against real client data above. A band-less workspace — which is
    // 8 of 9 live clients on the day this ships — must read exactly as it did yesterday.
    expect(articleLengthPhrase(198, null)).toBe('about 148-248 words')
    expect(articleLengthPhrase(198, { min: null, max: null })).toBe('about 148-248 words')
    expect(articleLengthPhrase(198, undefined)).toBe('about 148-248 words')
  })
})

describe('both prompt call sites pass the band (R8)', () => {
  // The `pipeline-writer-reads-evidence.test.ts` convention, for its stated reason: a behavioural
  // test of these two functions needs the whole angles → storyboard → AI flow mocked, and the
  // invariant is about what the prompt is BUILT FROM. The shared helper preferring the band is not
  // proof that either caller hands it one — that is the failure mode being pinned.
  const source = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')
  const bodyOf = (name: string) => {
    const start = source.indexOf(`export async function ${name}`)
    expect(start, `${name} must exist in pipeline.ts`).toBeGreaterThan(-1)
    const next = source.indexOf('\nexport ', start + 1)
    return source.slice(start, next === -1 ? source.length : next)
  }

  it('the storyboard prompt hands the resolved band to the phrase', () => {
    const body = bodyOf('generateStoryboardForRun')
    expect(body).toMatch(/articleLengthPhrase\(\s*storyboardConstraints\.targetArticleWords,\s*storyboardConstraints\.articleLength/)
  })

  it('the writer prompt hands the resolved band to the shared builder', () => {
    // ENG-549 moved this out of an inline block and into `buildLengthLine`. The invariant is
    // unchanged — the band the writer is INSTRUCTED on is the band the check JUDGES against — but
    // it now has one implementation instead of one-and-a-missing-one.
    const body = bodyOf('generateContentForRun')
    expect(body).toMatch(/buildLengthLine\(\{[\s\S]*?articleLength: writerConstraints\.articleLength,/)
    // …and it is the SAME object the guideline check judges against, not a second read that could
    // resolve differently.
    // ENG-992 — an operator's short / in-depth choice moves BOTH together: the builder gets the same
    // `lengthChoice` the check reads its band from, and the client's band otherwise.
    expect(body).toMatch(/buildLengthLine\(\{[\s\S]*?lengthChoice,\n/)
    expect(body).toMatch(/articleBand: choiceReplacesClientBand\(lengthChoice\)\s*\? \{ min: lengthChoice\.min, max: lengthChoice\.max \}\s*: writerConstraints\.articleLength \?\? null/)
  })

  it('EVERY text branch STATES a length, even when the answer is "none"', () => {
    // THE ENG-549 REGRESSION TEST, and the shape of it is the whole point.
    //
    // `generateContentForRun` has two text-writer branches. The free-form one built a length line
    // inline; the format-spec one built none at all, so a client who confirmed 600-800 words was
    // told nothing about length on 17 live articles across two real clients. Nobody removed it —
    // it was never there, and nothing compared the branches.
    //
    // The first version of this test counted `buildLengthLine(` calls and demanded two. Review
    // round 2 showed that demand was WRONG, not merely crude: every format the second branch serves
    // states its own hard limit in its own system prompt — "1000 words MAX (count them — strict)",
    // "150 words MAX (strict)", "280 characters HARD MAX — no exceptions" — and appending a client's
    // 600-800 band to those is a contradiction with nothing downstream to arbitrate it. That branch
    // omits the line ON PURPOSE.
    //
    // So the invariant is not "two calls". It is that no branch can omit the length by ACCIDENT,
    // which is now true by construction: `lengthLine` is a REQUIRED field of the spine's input, so
    // a branch that says nothing about length does not compile. This test pins that construction —
    // remove the `readonly` field or make it optional and it fails here, not in production.
    const spine = readFileSync(join(process.cwd(), 'src/lib/content/writer-prompt-spine.ts'), 'utf8')
    expect(spine, 'lengthLine must stay REQUIRED — an optional one restores the silent omission')
      .toMatch(/readonly lengthLine: string(?!\s*\|\s*undefined)/)
    expect(spine).not.toMatch(/lengthLine\?:/)

    // …and every branch in the pipeline states its answer explicitly at the call site.
    const body = bodyOf('generateContentForRun')
    const spineCalls = body.match(/buildWriterPromptSpine\(\{[\s\S]*?\n      \}\)/g) ?? []
    expect(spineCalls.length, 'both text branches build their prompt from the shared spine').toBe(2)
    for (const call of spineCalls) {
      expect(call, 'every spine call states a length, even if empty').toMatch(/lengthLine(,|: )/)
    }
    // Both branches BUILD a line with the shared builder — one unconditionally, one gated on the
    // formats whose output is actually judged against the band.
    const buildCalls = body.match(/buildLengthLine\(\{/g) ?? []
    expect(buildCalls.length, 'both text branches build their line from one builder').toBeGreaterThanOrEqual(2)

    // ⚠ AND THE CARRIER IS SET IN BOTH. Review round 3 caught the version of this test that only
    // checked the spine ARGUMENT: the format-spec branch passed a length to the prompt and never
    // touched `writerLengthLineSent`, so the receipt still read `null` and recorded `absent` on
    // every run of that branch. The fix was inert and its own guard agreed with it.
    const assignments = body.match(/writerLengthLineSent = /g) ?? []
    expect(assignments.length, 'every text branch must tell the receipt what it sent').toBeGreaterThanOrEqual(2)

    // And a branch that decides NOTHING must not inherit a decision. The carrier starts at `null`
    // ("nobody said"), never at `''` ("deliberately none") — the generic writer branch also serves
    // text formats, and a `''` default would certify it clean.
    expect(source).toMatch(/let writerLengthLineSent: string \| null = null/)

    // ⚠ THE GATE THAT SENDS THE BAND AND THE GATE THAT JUDGES IT MUST BE THE SAME PREDICATE.
    //
    // This is the invariant round 4 tried to enforce inside the receipt and round 5 showed could not
    // be: the caller derived both the omission and the "is it judged" flag from one expression, so
    // the check was a tautology. No fact available at receipt time can see this divergence — but the
    // source can, and a divergence should fail a test rather than produce a receipt nobody reads.
    //
    // Diverge them and a client-confirmed band is either withheld from a format that IS graded on it
    // (the ENG-549 defect) or promised to one that is not (the ENG-548 shape).
    expect(body).toMatch(/const formatSpecLengthLine = isArticleTextFormat/)
    expect(body).toMatch(/if \(isArticleTextFormat && !articleRequirementsBodyUnresolved\)/)
    expect(body).toMatch(/: writerConstraints\.articleLength \?\? null/)
  })
})

describe('resolveWriterConstraints — target article words', () => {
  it('reads the stored length on an UNCONFIRMED lens', () => {
    // Length is seeded from samples and has nothing to do with the voice-rule confirmation. Gating
    // it on confirmation would leave every workspace null and change nothing on day one.
    const resolved = resolveWriterConstraints(lensRow({ writer_target_article_words: 198 }))
    expect(resolved.provenance).toBe('house')
    expect(resolved.targetArticleWords).toBe(198)
  })

  it('reads it on a confirmed lens too', () => {
    const resolved = resolveWriterConstraints(
      lensRow({ ...CONFIRMED, writer_target_article_words: 442 }),
    )
    expect(resolved.provenance).toBe('confirmed')
    expect(resolved.targetArticleWords).toBe(442)
  })

  it('returns null when the lens states no length', () => {
    expect(resolveWriterConstraints(lensRow()).targetArticleWords ?? null).toBeNull()
    expect(resolveWriterConstraints(lensRow(CONFIRMED)).targetArticleWords ?? null).toBeNull()
  })

  it('rejects an out-of-band value on READ, not only on write', () => {
    // A hand-run UPDATE bypasses both the API bound and the CHECK on an older database. This value
    // reaches a prompt, so the band is re-checked where it is consumed.
    expect(resolveWriterConstraints(lensRow({ writer_target_article_words: 40_000 })).targetArticleWords ?? null).toBeNull()
    expect(resolveWriterConstraints(lensRow({ writer_target_article_words: 12 })).targetArticleWords ?? null).toBeNull()
  })

  it('makes no house default — there is no such thing as a house article length', () => {
    // The four voice rules fall back because a sentence cap is a floor of craft. "How long is an
    // article" is editorial identity; a default here would be this system inventing the same number
    // the storyboard was inventing, just earlier and with more authority.
    expect(HOUSE_RESOLVED_CONSTRAINTS.targetArticleWords).toBeNull()
  })

  it('throws when a select omits the column, rather than silently reading no length', () => {
    const row: Record<string, unknown> = { id: 'v1', version_number: 3 }
    for (const column of WRITER_CONSTRAINT_COLUMNS) {
      if (column !== 'writer_target_article_words') row[column] = null
    }
    expect(() => resolveWriterConstraints(row)).toThrow(/writer_target_article_words/)
  })

  it('keeps length OUT of the enforcement constraints object', () => {
    // `constraints` is what the enforcement loop rewrites prose against. Length must never be
    // enforceable — a gate that chops a finished article to fit a word count is a different and
    // much worse product than one that asks the writer for a length up front.
    const resolved = resolveWriterConstraints(
      lensRow({ ...CONFIRMED, writer_target_article_words: 198 }),
    )
    expect(Object.keys(resolved.constraints)).not.toContain('targetArticleWords')
  })
})

describe('specNameStatesLength', () => {
  it('accepts spec names that ARE a brief', () => {
    for (const name of [
      '30-60 second video',
      '1-3 minute video',
      'Podcast (2-person, 5-10 min)',
      'Tweet Thread 12',
      'Blog Post Long',
      'Blog Post Short',
      'Long-form video (> 3 min)',
      'Carousel 7',
    ]) {
      expect(specNameStatesLength(name), name).toBe(true)
    }
  })

  it('rejects the names that taught the storyboard to invent — every one is a real spec', () => {
    for (const name of ['Custom Text', 'Newsletter', 'Text Post', 'LinkedIn Post', 'Quote Card']) {
      expect(specNameStatesLength(name), name).toBe(false)
    }
  })

  it('rejects non-strings rather than coercing them', () => {
    expect(specNameStatesLength(undefined)).toBe(false)
    expect(specNameStatesLength(null)).toBe(false)
    expect(specNameStatesLength(400)).toBe(false)
  })
})

describe('the plausibility band has ONE definition', () => {
  it('matches the CHECK constraint in the migration', () => {
    // A literal in the SQL and a constant in TypeScript are two definitions of "plausible" that
    // nothing keeps in step — the exact drift this repo has shipped before. Pin them equal.
    const sql = readFileSync(
      join(process.cwd(), 'supabase/migrations/20260816_lens_target_article_words.sql'),
      'utf8',
    )
    const match = /writer_target_article_words >= (\d+) and writer_target_article_words <= (\d+)/.exec(sql)
    expect(match, 'migration must state the band as a CHECK').not.toBeNull()
    expect(Number(match![1])).toBe(PLAUSIBLE_ARTICLE_WORDS.min)
    expect(Number(match![2])).toBe(PLAUSIBLE_ARTICLE_WORDS.max)
  })

  it('is also the band the backfill filters on', () => {
    const sql = readFileSync(
      join(process.cwd(), 'supabase/migrations/20260816_lens_target_article_words.sql'),
      'utf8',
    )
    const match = /avg_words between (\d+) and (\d+)/.exec(sql)
    expect(match, 'backfill must skip out-of-band averages rather than clamp them').not.toBeNull()
    expect(Number(match![1])).toBe(PLAUSIBLE_ARTICLE_WORDS.min)
    expect(Number(match![2])).toBe(PLAUSIBLE_ARTICLE_WORDS.max)
  })
})
