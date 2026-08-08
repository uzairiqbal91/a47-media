/**
 * ENG-270 — `parseAIResponse` must not THROW on a null model response.
 *
 * Found by measurement, not by reading: the ENG-270 claim-check re-measurement saw 14 of 40 real
 * judgements die on `Cannot read properties of null (reading 'trim')`. The chain is:
 *
 *   callOpenRouter returns `data.choices[0].message.content` verbatim
 *     → a reasoning model can answer with content: null (reasoning only, or a refusal)
 *       → parseAIResponse(null) did `null.trim()` and threw a TypeError
 *         → in grounded-judge.ts the parse sits OUTSIDE the try/catch around the model call,
 *           so the throw escaped judgeGrounded entirely
 *           → checkClaims recorded `judgeFailed: true` and blocked the piece NON-OVERRIDABLY.
 *
 * The publish stayed blocked, which is the safe direction — but a handled outage was reported as
 * an exception, and `overridable: false` meant an operator could not even acknowledge it.
 *
 * The function's own docblock already promised the behaviour asserted here: "Returns null instead
 * of throwing on truly invalid input."
 */
import { describe, expect, it } from 'vitest'

import { parseAIResponse } from '../openrouter'

describe('parseAIResponse on a non-string response (ENG-270)', () => {
  it('returns null for a null response instead of throwing', () => {
    // Mutation that kills this: delete the `typeof response !== 'string'` guard.
    expect(() => parseAIResponse(null as unknown as string)).not.toThrow()
    expect(parseAIResponse(null as unknown as string)).toBeNull()
  })

  it('returns null for undefined, and for the other shapes a provider can hand back', () => {
    expect(parseAIResponse(undefined as unknown as string)).toBeNull()
    // Some providers return content as an array of parts rather than a string.
    expect(parseAIResponse([{ type: 'text', text: '{"a":1}' }] as unknown as string)).toBeNull()
    expect(parseAIResponse({} as unknown as string)).toBeNull()
  })

  it('still parses every valid shape it did before — the guard is a widening, not a narrowing', () => {
    expect(parseAIResponse<{ a: number }>('{"a":1}')).toEqual({ a: 1 })
    expect(parseAIResponse<{ a: number }>('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    // Layer 3 (jsonrepair) still recovers a truncated object.
    expect(parseAIResponse<{ a: number }>('{"a":1')).toEqual({ a: 1 })
    // Bare prose comes back as a STRING rather than null — jsonrepair quotes it. That is
    // pre-existing behaviour, asserted here because it surprised me while writing this test and
    // because it is what makes the `typeof parsed.body === 'string'` checks at the call sites
    // load-bearing: a caller that trusted a non-null return to be an OBJECT would be wrong.
    expect(parseAIResponse('not json at all')).toBe('not json at all')
  })
})
