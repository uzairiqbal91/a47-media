import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  articleLengthPhrase,
  articleWordBand,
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
    for (const name of ['Custom Text', 'Newsletter', 'Text Post', 'LinkedIn Post', 'Infographic', 'Quote Card']) {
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
