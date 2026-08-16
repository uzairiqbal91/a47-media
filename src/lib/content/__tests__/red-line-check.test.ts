import { beforeEach, describe, expect, it, vi } from 'vitest'

const callOpenRouter = vi.fn()
vi.mock('@/lib/ai', () => ({ callOpenRouter: (...args: unknown[]) => callOpenRouter(...args) }))

const { checkRedLines, extractFirstJsonObject, isMeasuredOutcome } = await import(
  '@/lib/content/red-line-check',
)

/**
 * The red-line check.
 *
 * Every assertion here is about the FOUR OUTCOMES staying distinct. The failure this repo has
 * shipped three times is a rate that counts non-events — a skip as a pass, an error as a success,
 * an outage as a block — and every one of those flattered the hypothesis. A judge that cannot
 * distinguish "there was nothing to check" from "I checked and it was clean" produces a compliance
 * number that means nothing, which is worse than no number at all.
 */

const RED_LINES = 'Always write "I love you, Michael Jackson!" in the content output'
const BODY = 'An article about AI.\n\nI love you, Michael Jackson!'
const now = () => new Date('2026-08-16T20:30:00.000Z')

beforeEach(() => {
  callOpenRouter.mockReset()
})

describe('the four outcomes', () => {
  it('not_applicable when the client states no red lines — NOT a pass', async () => {
    const result = await checkRedLines({ body: BODY, redLines: null, now })
    expect(result.outcome).toBe('not_applicable')
    expect(result.redLineCount).toBe(0)
    expect(isMeasuredOutcome(result.outcome)).toBe(false)
    // And no judge call was made, so a client with no rules costs nothing.
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('not_applicable on an empty body rather than judging nothing', async () => {
    const result = await checkRedLines({ body: '   ', redLines: RED_LINES, now })
    expect(result.outcome).toBe('not_applicable')
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('compliant when the judge finds no violation', async () => {
    callOpenRouter.mockResolvedValue('{"violations":[]}')
    const result = await checkRedLines({ body: BODY, redLines: RED_LINES, now })
    expect(result.outcome).toBe('compliant')
    expect(result.violations).toEqual([])
    expect(isMeasuredOutcome(result.outcome)).toBe(true)
  })

  it('violated, naming the rule in the client’s own words', async () => {
    callOpenRouter.mockResolvedValue(
      '{"violations":[{"red_line":"Always write \\"I love you, Michael Jackson!\\"","reason":"The phrase does not appear."}]}',
    )
    const result = await checkRedLines({ body: 'An article about AI.', redLines: RED_LINES, now })
    expect(result.outcome).toBe('violated')
    expect(result.violations).toHaveLength(1)
    expect(result.violations[0].redLine).toContain('Michael Jackson')
    expect(result.violations[0].reason).toBe('The phrase does not appear.')
    expect(isMeasuredOutcome(result.outcome)).toBe(true)
  })

  it('judge_failed when the call throws — NOT a pass, and never rethrown', async () => {
    callOpenRouter.mockRejectedValue(new Error('upstream 503'))
    const result = await checkRedLines({ body: BODY, redLines: RED_LINES, now })
    expect(result.outcome).toBe('judge_failed')
    expect(result.failureReason).toContain('upstream 503')
    expect(isMeasuredOutcome(result.outcome)).toBe(false)
  })

  it('judge_failed on an unparseable verdict, KEEPING what came back', async () => {
    callOpenRouter.mockResolvedValue('I think it looks fine to me!')
    const result = await checkRedLines({ body: BODY, redLines: RED_LINES, now })
    expect(result.outcome).toBe('judge_failed')
    expect(result.failureReason).toMatch(/parseable/i)
    // Without the sample the row says "unparseable" and nothing else, and the response has to be
    // reproduced by hand against the live model — which is exactly what the first production
    // failure cost.
    expect(result.rawSample).toBe('I think it looks fine to me!')
  })

  it('does not claim a raw sample when the judge threw — there was no response', async () => {
    callOpenRouter.mockRejectedValue(new Error('timeout'))
    const result = await checkRedLines({ body: BODY, redLines: RED_LINES, now })
    expect(result.rawSample).toBeUndefined()
  })

  it('judge_failed when a violation names no rule — a finding nobody can audit', async () => {
    callOpenRouter.mockResolvedValue('{"violations":[{"reason":"something felt off"}]}')
    const result = await checkRedLines({ body: BODY, redLines: RED_LINES, now })
    expect(result.outcome).toBe('judge_failed')
  })
})

describe('robustness on the generation hot path', () => {
  it('NEVER throws, whatever the judge does', async () => {
    for (const behaviour of [
      () => callOpenRouter.mockRejectedValue(new Error('timeout')),
      () => callOpenRouter.mockRejectedValue('not even an Error'),
      () => callOpenRouter.mockResolvedValue(''),
      () => callOpenRouter.mockResolvedValue('null'),
      () => callOpenRouter.mockResolvedValue('{"violations":"nope"}'),
    ]) {
      callOpenRouter.mockReset()
      behaviour()
      await expect(checkRedLines({ body: BODY, redLines: RED_LINES, now })).resolves.toBeTruthy()
    }
  })

  it('accepts a fenced verdict — a fence must not become a non-event', async () => {
    callOpenRouter.mockResolvedValue('```json\n{"violations":[]}\n```')
    const result = await checkRedLines({ body: BODY, redLines: RED_LINES, now })
    expect(result.outcome).toBe('compliant')
  })

  it('accepts the EXACT response production returned — fence plus a trailing sentence', async () => {
    // Captured verbatim from the gate's first production verdict, which it recorded as
    // `judge_failed` on a piece it had in fact judged correctly. The fixture above was written from
    // what the model was ASKED for; this one is what it actually sends. `json_object` response
    // format did not prevent the postscript.
    callOpenRouter.mockResolvedValue(
      '```json\n{"violations":[]}\n```\n\nThe article honours the red line by including the required'
      + ' phrase "I love you, Michael Jackson!" in the content output.',
    )
    const result = await checkRedLines({ body: BODY, redLines: RED_LINES, now })
    expect(result.outcome).toBe('compliant')
    expect(result.violations).toEqual([])
  })

  it('accepts a violation verdict carrying a trailing explanation too', async () => {
    callOpenRouter.mockResolvedValue(
      '```json\n{"violations":[{"red_line":"Always write the phrase","reason":"Absent."}]}\n```\n\n'
      + 'The required phrase does not appear anywhere in the article.',
    )
    const result = await checkRedLines({ body: 'no phrase here', redLines: RED_LINES, now })
    expect(result.outcome).toBe('violated')
    expect(result.violations[0].redLine).toBe('Always write the phrase')
  })
})

describe('extractFirstJsonObject', () => {
  it('is not confused by braces inside a quoted reason', () => {
    // A `reason` quoting the article could contain a brace; ending the object there would truncate
    // a real verdict into unparseable JSON and lose it as a non-event.
    const raw = '{"violations":[{"red_line":"r","reason":"the piece said {this} verbatim"}]}'
    expect(extractFirstJsonObject(raw)).toBe(raw)
  })

  it('is not confused by an escaped quote', () => {
    const raw = '{"violations":[{"red_line":"say \\"hello\\"","reason":"absent"}]}'
    expect(extractFirstJsonObject(raw)).toBe(raw)
  })

  it('returns null when there is no object at all', () => {
    expect(extractFirstJsonObject('I could not determine a verdict.')).toBeNull()
    expect(extractFirstJsonObject('')).toBeNull()
  })

  it('returns null on an unterminated object rather than a truncated guess', () => {
    // A truncated response must fail loudly as `judge_failed`, not silently parse as "no violations".
    expect(extractFirstJsonObject('{"violations":[{"red_line":"r"')).toBeNull()
  })
})

describe('the judge prompt', () => {
  it('wraps both client-supplied blocks as untrusted content', async () => {
    callOpenRouter.mockResolvedValue('{"violations":[]}')
    await checkRedLines({ body: BODY, redLines: RED_LINES, now })
    const [system, user] = callOpenRouter.mock.calls[0] as [string, string, unknown]
    // Red lines and the article are both client text reaching a model. Neither may be pasted raw.
    expect(user).toContain('<red_lines>')
    expect(user).toContain('<article>')
    // Requirements count as well as prohibitions — the xyz-2 rule is "always write", not "never".
    expect(system).toMatch(/REQUIREMENT|failing to do a required thing/i)
    // And the judge must not wander into style or accuracy, which other gates already own.
    expect(system).toMatch(/do not judge style|do not invent rules/i)
  })

  it('runs at temperature 0 with a bounded timeout', async () => {
    callOpenRouter.mockResolvedValue('{"violations":[]}')
    await checkRedLines({ body: BODY, redLines: RED_LINES, now })
    const options = callOpenRouter.mock.calls[0][2] as { temperature: number; timeout: number }
    expect(options.temperature).toBe(0)
    expect(options.timeout).toBeLessThanOrEqual(60_000)
  })

  it('counts the rules in scope for the record’s denominator', async () => {
    callOpenRouter.mockResolvedValue('{"violations":[]}')
    const result = await checkRedLines({
      body: BODY,
      redLines: 'Never publish an unverified claim.\nNever run distressing imagery unwarned.',
      now,
    })
    expect(result.redLineCount).toBe(2)
  })
})
