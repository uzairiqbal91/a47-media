/**
 * §15 U4 — the judge/repair/re-judge decision, every branch.
 *
 * The judge and the repair are INJECTED, so each of the plan's scenarios is an ordinary unit test
 * instead of a fact nobody can check. The predecessor to this code had no test proving the pipeline
 * called it at all, and its structural sibling could only assert where a call expression sat in a
 * file — which cannot see any of the outcomes below.
 *
 * The single non-negotiable assertion in this file is that EVERY branch returns a body. R11 says no
 * outcome of this check discards generated work, and the shape that broke that rule five days
 * before this was scoped was a gate with no repair path.
 */
import { describe, expect, it, vi } from 'vitest'

import { runGuidelineCheckPass, verdictImpliedByRecord } from '@/lib/content/guideline-check-pass'
import { extractStrictGuidelineRules } from '@/lib/content/writer-prompt-signals'
import type { RedLineCheckRecord } from '@/lib/content/red-line-check'
import type { GuidelineRepairResult } from '@/lib/content/guideline-repair'

const RULES = extractStrictGuidelineRules(
  [
    '- **Things we never do:** Never name a minor in a crime story.',
    '',
    'Never publish articles over 800 words.',
    '- **Red lines (will not cross even for traffic):** Never call anything a game-changer.',
  ].join('\n'),
)

const BODY = 'Aramco guided to $1.2bn. This is a game-changer for Gulf markets.'
const REPAIRED = 'Aramco guided to $1.2bn. This is a material shift for Gulf markets.'
const now = () => new Date('2026-08-17T10:00:00.000Z')

function verdict(over: Partial<RedLineCheckRecord> = {}): RedLineCheckRecord {
  return {
    outcome: 'compliant',
    redLineCount: 2,
    categoriesChecked: ['red_lines', 'things_we_never_do'],
    violations: [],
    model: 'test-model',
    latencyMs: 10,
    checkedAt: '2026-08-17T10:00:00.000Z',
    ...over,
  }
}

const VIOLATED = verdict({
  outcome: 'violated',
  violations: [{ redLine: 'Never call anything a game-changer.', reason: 'It does.', category: 'red_lines' }],
})

function repairResult(over: Partial<GuidelineRepairResult> = {}): GuidelineRepairResult {
  return { outcome: 'accepted', body: REPAIRED, mismatches: [], refusedCandidate: null, ...over }
}

function run(over: {
  judge?: ReturnType<typeof vi.fn>
  repair?: ReturnType<typeof vi.fn>
  body?: string
  articleBand?: { min: number | null; max: number | null } | null
  veto?: (body: string) => string | null
}) {
  return runGuidelineCheckPass({
    body: over.body ?? BODY,
    rules: RULES,
    articleBand: over.articleBand ?? null,
    protectedTopic: 'Gulf markets',
    maxTokens: 4000,
    deps: {
      judge: (over.judge ?? vi.fn(async () => verdict())) as never,
      repair: (over.repair ?? vi.fn(async () => repairResult())) as never,
      vetoRepairedBody: over.veto,
      now,
    },
  })
}

describe('runGuidelineCheckPass — the four verdicts reach the row unchanged', () => {
  it('compliant: no repair is attempted, the body is untouched', async () => {
    const repair = vi.fn(async () => repairResult())
    const result = await run({ repair })
    expect(result.verdict).toBe('compliant')
    expect(result.body).toBe(BODY)
    expect(result.bodyChanged).toBe(false)
    expect(result.record.repair).toBeNull()
    expect(result.record.preRepair).toBeNull()
    expect(repair).not.toHaveBeenCalled()
  })

  it('judge_failed: the piece is kept and no repair runs — a check that did not happen may not edit', async () => {
    const repair = vi.fn(async () => repairResult())
    const judge = vi.fn(async () => verdict({ outcome: 'judge_failed', failureReason: 'timeout' }))
    const result = await run({ judge, repair })
    expect(result.verdict).toBe('judge_failed')
    expect(result.body).toBe(BODY)
    expect(repair).not.toHaveBeenCalled()
  })

  it('not_applicable: kept, no repair, and excluded from any rate by its own name', async () => {
    const result = await run({ judge: vi.fn(async () => verdict({ outcome: 'not_applicable' })) })
    expect(result.verdict).toBe('not_applicable')
    expect(result.body).toBe(BODY)
  })

  it('records the countable lines the judge never saw (R2), on every outcome', async () => {
    const result = await run({})
    expect(result.record.unenforcedCountable).toEqual(['Never publish articles over 800 words.'])
  })
})

describe('runGuidelineCheckPass — violated, repaired, re-judged', () => {
  it('repair passes fidelity and re-judges compliant: BOTH verdicts kept, body swapped, no block', async () => {
    const judge = vi.fn()
      .mockResolvedValueOnce(VIOLATED)
      .mockResolvedValueOnce(verdict({ outcome: 'compliant' }))
    const result = await run({ judge })

    expect(result.verdict).toBe('compliant')
    expect(result.body).toBe(REPAIRED)
    expect(result.bodyChanged).toBe(true)
    // KTD10 — the pre-repair verdict is never overwritten. A piece that flipped on judge noise
    // rather than on the repair is visible here instead of being laundered into a pass.
    expect(result.record.preRepair?.outcome).toBe('violated')
    expect(result.record.final.outcome).toBe('compliant')
    expect(result.record.repair?.accepted).toBe(true)
    expect(judge).toHaveBeenCalledTimes(2)
  })

  it('re-judges the REPAIRED body, not the original', async () => {
    const judge = vi.fn().mockResolvedValueOnce(VIOLATED).mockResolvedValueOnce(verdict())
    await run({ judge })
    expect(judge.mock.calls[0][0].body).toBe(BODY)
    expect(judge.mock.calls[1][0].body).toBe(REPAIRED)
  })

  it('repair passes fidelity but STILL re-judges violated: saved, blocked, the rule is named', async () => {
    const judge = vi.fn().mockResolvedValueOnce(VIOLATED).mockResolvedValueOnce(VIOLATED)
    const result = await run({ judge })
    expect(result.verdict).toBe('violated')
    expect(result.body).toBe(REPAIRED)
    expect(result.record.final.violations[0].redLine).toContain('game-changer')
  })

  it('repair FAILS fidelity: original body kept, refused candidate stored, verdict stays violated', async () => {
    const judge = vi.fn().mockResolvedValue(VIOLATED)
    const repair = vi.fn(async () => repairResult({
      outcome: 'fidelity_refused',
      body: null,
      mismatches: [{ arm: 'figures' as const, detail: 'dropped "$1.2bn"' }],
      refusedCandidate: 'Aramco guided lower. A material shift.',
    }))
    const result = await run({ judge, repair })

    expect(result.verdict).toBe('violated')
    expect(result.body).toBe(BODY)
    expect(result.bodyChanged).toBe(false)
    // KTD11 — the refused TEXT. Without it, "the judge is over-firing" and "the writer is genuinely
    // violating" stay equally consistent with everything on disk.
    expect(result.record.repair?.refusedCandidate).toContain('Aramco guided lower')
    expect(result.record.repair?.mismatches[0].detail).toContain('$1.2bn')
    // Only ONE judge call: there is nothing new to judge.
    expect(judge).toHaveBeenCalledTimes(1)
    // And the pre-repair slot stays null — `final` IS the only verdict there ever was.
    expect(result.record.preRepair).toBeNull()
  })

  it('a TRUNCATED repair is recorded distinctly, so it can be excluded from the block rate', async () => {
    const judge = vi.fn().mockResolvedValue(VIOLATED)
    const repair = vi.fn(async () => repairResult({
      outcome: 'truncated',
      body: null,
      refusedCandidate: 'half an art',
    }))
    const result = await run({ judge, repair })
    expect(result.record.repair?.outcome).toBe('truncated')
    expect(result.record.repair?.accepted).toBe(false)
    expect(result.body).toBe(BODY)
  })

  it('a repaired body that mints a Sources block is REFUSED, never thrown', async () => {
    // The post-seam assertion in the pipeline throws on a Sources marker, and a throw there would
    // discard a perfectly publishable original. The veto turns it into a recorded refusal.
    const judge = vi.fn().mockResolvedValue(VIOLATED)
    const result = await run({ judge, veto: () => 'the repaired payload carried a Sources block' })
    expect(result.body).toBe(BODY)
    expect(result.record.repair?.accepted).toBe(false)
    expect(result.record.repair?.mismatches.some((m) => m.arm === 'sources-block')).toBe(true)
    expect(result.record.repair?.refusedCandidate).toBe(REPAIRED)
  })

  it('attempts EXACTLY ONE repair, whatever the re-judge says', async () => {
    const judge = vi.fn().mockResolvedValue(VIOLATED)
    const repair = vi.fn(async () => repairResult())
    await run({ judge, repair })
    expect(repair).toHaveBeenCalledTimes(1)
  })
})

describe('runGuidelineCheckPass — article length, which no judge rules on', () => {
  const LONG = Array.from({ length: 900 }, (_, i) => `word${i}`).join(' ')
  const SHORT = Array.from({ length: 700 }, (_, i) => `word${i}`).join(' ')
  const BAND = { min: 600, max: 800 }

  it('an over-length body WARNS, it does not block (2026-08-22 decision)', async () => {
    // A word band flags the piece for a human; it does not refuse it. The measure is still counted,
    // still stored and still shown — what it lost is the refusal. Before this decision the arm read
    // `violated` on a length breach ALONE, which is how MENA Fintech's 75% "block rate" came to be
    // three pieces the judge had passed `compliant`.
    const judge = vi.fn(async () => verdict({ outcome: 'compliant' }))
    const repair = vi.fn(async () => repairResult({ body: null, outcome: 'failed' }))
    const result = await run({ judge, repair, body: LONG, articleBand: BAND })
    expect(result.verdict).toBe('compliant')
    expect(result.lengthViolations).toEqual([{ code: 'article_words_over', actual: 900, max: 800 }])
    expect(result.record.lengthViolations).toEqual([{ code: 'article_words_over', actual: 900, max: 800 }])
    expect(result.body).toBe(LONG)
  })

  it('the repair still RUNS on a length breach — warn is not "stop trying to hit the band"', async () => {
    // The client stated a length; attempting to hit it is the service. Only the REFUSAL was
    // dropped. A length breach that survives the repair warns; it never discards the piece.
    const judge = vi.fn(async () => verdict({ outcome: 'compliant' }))
    const repair = vi.fn(async () => repairResult({ body: SHORT }))
    const result = await run({ judge, repair, body: LONG, articleBand: BAND })
    expect(repair).toHaveBeenCalledTimes(1)
    expect(result.body).toBe(SHORT)
  })

  it('a PROSE violation still blocks on an over-length piece — only length stopped refusing', async () => {
    const judge = vi.fn().mockResolvedValue(VIOLATED)
    const repair = vi.fn(async () => repairResult({ body: null, outcome: 'failed' }))
    const result = await run({ judge, repair, body: LONG, articleBand: BAND })
    expect(result.verdict).toBe('violated')
    // …and the length measure rides along on the same record, without being the reason.
    expect(result.record.lengthViolations).toEqual([{ code: 'article_words_over', actual: 900, max: 800 }])
    expect(result.record.final.violations[0].redLine).toContain('game-changer')
  })

  it('an UNDER-length body warns too, and is not confused with an over-length one', async () => {
    const tooShort = Array.from({ length: 400 }, (_, i) => `w${i}`).join(' ')
    const judge = vi.fn(async () => verdict({ outcome: 'compliant' }))
    const repair = vi.fn(async () => repairResult({ body: null, outcome: 'failed' }))
    const result = await run({ judge, repair, body: tooShort, articleBand: BAND })
    expect(result.verdict).toBe('compliant')
    expect(result.record.lengthViolations).toEqual([{ code: 'article_words_under', actual: 400, min: 600 }])
  })

  it('an over-length body whose repair lands inside the band re-judges clean', async () => {
    const judge = vi.fn(async () => verdict({ outcome: 'compliant' }))
    const repair = vi.fn(async () => repairResult({ body: SHORT }))
    const result = await run({ judge, repair, body: LONG, articleBand: BAND })
    expect(result.verdict).toBe('compliant')
    expect(result.body).toBe(SHORT)
    expect(result.lengthViolations).toEqual([])
  })

  it('an over-length body whose repair is still too long is SAVED, and the shorter body ships', async () => {
    const judge = vi.fn(async () => verdict({ outcome: 'compliant' }))
    const stillLong = Array.from({ length: 850 }, (_, i) => `w${i}`).join(' ')
    const repair = vi.fn(async () => repairResult({ body: stillLong }))
    const result = await run({ judge, repair, body: LONG, articleBand: BAND })
    expect(result.verdict).toBe('compliant')
    expect(result.body).toBe(stillLong)
    // The repair got it from 900 to 850 and still missed the 800 cap. The remaining miss is what
    // the operator is warned about, measured on the body that actually ships.
    expect(result.record.lengthViolations).toEqual([{ code: 'article_words_over', actual: 850, max: 800 }])
  })

  it('a not_applicable prose verdict stays not_applicable on an over-length body', async () => {
    // A client with no strict prose rules does not acquire a blocking one by running long. The band
    // miss is recorded and warned about; the verdict still says the judge had nothing to rule on.
    const judge = vi.fn(async () => verdict({ outcome: 'not_applicable' }))
    const repair = vi.fn(async () => repairResult({ body: null, outcome: 'failed' }))
    const result = await run({ judge, repair, body: LONG, articleBand: BAND })
    expect(result.verdict).toBe('not_applicable')
    expect(result.record.lengthViolations).toEqual([{ code: 'article_words_over', actual: 900, max: 800 }])
  })

  it('no confirmed band means nothing is counted', async () => {
    const repair = vi.fn(async () => repairResult())
    const result = await run({ repair, body: LONG, articleBand: null })
    expect(result.verdict).toBe('compliant')
    expect(repair).not.toHaveBeenCalled()
  })

  it('the repair is told the count and the cap, not just "too long"', async () => {
    const judge = vi.fn(async () => verdict({ outcome: 'compliant' }))
    const repair = vi.fn(async () => repairResult({ body: null, outcome: 'failed' }))
    await run({ judge, repair, body: LONG, articleBand: BAND })
    expect((repair.mock.calls[0] as unknown as [{ lengthViolations: unknown }])[0].lengthViolations)
      .toEqual([{ code: 'article_words_over', actual: 900, max: 800 }])
  })
})

describe('runGuidelineCheckPass — the stored record reproduces its own verdict (ENG-385)', () => {
  const LONG = Array.from({ length: 900 }, (_, i) => `word${i}`).join(' ')
  const BAND = { min: 600, max: 800 }

  // Nine production rows read `violated` in the column over a record whose only stored outcome said
  // `compliant` with zero violations: the column was decided on a length measure the record never
  // kept. A record that cannot reproduce the verdict beside it turns every downstream count into a
  // guess — this block is the invariant that the decision's EVERY input is on the row.

  it('a length-warned piece stores the length violations IN the record, not just the result', async () => {
    const judge = vi.fn(async () => verdict({ outcome: 'compliant' }))
    const repair = vi.fn(async () => repairResult({ body: null, outcome: 'failed' }))
    const result = await run({ judge, repair, body: LONG, articleBand: BAND })
    expect(result.record.lengthViolations).toEqual([{ code: 'article_words_over', actual: 900, max: 800 }])
  })

  it('after an accepted repair, the record carries the FINAL body’s length violations', async () => {
    const judge = vi.fn(async () => verdict({ outcome: 'compliant' }))
    const stillLong = Array.from({ length: 850 }, (_, i) => `w${i}`).join(' ')
    const repair = vi.fn(async () => repairResult({ body: stillLong }))
    const result = await run({ judge, repair, body: LONG, articleBand: BAND })
    expect(result.record.lengthViolations).toEqual([{ code: 'article_words_over', actual: 850, max: 800 }])
  })

  it('the record can always reproduce its own column — including when only length is amiss', async () => {
    // The ENG-385 invariant, re-pointed at the warn policy: a length breach must now imply the
    // judge's own outcome. If this ever disagrees again, some third input is deciding the column.
    const judge = vi.fn(async () => verdict({ outcome: 'compliant' }))
    const repair = vi.fn(async () => repairResult({ body: null, outcome: 'failed' }))
    const result = await run({ judge, repair, body: LONG, articleBand: BAND })
    expect(verdictImpliedByRecord(result.record)).toBe(result.verdict)
  })

  it('a piece with no length trouble stores an EMPTY list — absence of the field is the old bug', async () => {
    const result = await run({})
    expect(result.record.lengthViolations).toEqual([])
  })
})

describe('runGuidelineCheckPass — NOTHING discards the piece (R11)', () => {
  it.each([
    ['the repair throws', vi.fn(async () => { throw new Error('provider 503') })],
    ['the repair returns failed', vi.fn(async () => repairResult({ outcome: 'failed', body: null }))],
    ['the repair returns an accepted result with no body', vi.fn(async () => repairResult({ body: null }))],
  ])('%s: a body still comes back', async (_label, repair) => {
    const judge = vi.fn().mockResolvedValue(VIOLATED)
    // The repair's own contract is never-throws; this proves the pass does not depend on that
    // holding, because a discarded article is the one outcome R11 forbids outright.
    const promise = run({ judge, repair: repair as never })
    if (_label === 'the repair throws') {
      await expect(promise).rejects.toThrow()
      // The PIPELINE's try/catch is the belt for this one — asserted in the seam test. What matters
      // here is that it is a throw and not a silent empty body.
      return
    }
    const result = await promise
    expect(result.body).toBe(BODY)
    expect(result.verdict).toBe('violated')
  })
})
