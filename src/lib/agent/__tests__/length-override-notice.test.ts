import { describe, expect, it } from 'vitest'

import { describeBand, lengthOverrideFields, lengthOverrideNote } from '../length-override-notice'
import { TOOL_OUTPUT_SCHEMAS } from '../tool-output-contracts'

/**
 * ENG-548. The whole point of this notice is that it SURVIVES to the operator. Two things can eat
 * it — the output contract stripping an undeclared key, and the model compressing a two-part result
 * into "generated a 400-word article". The first is tested here; the second is why it is a field.
 */

describe('lengthOverrideFields', () => {
  it('emits the field and a note when a confirmed band was replaced', () => {
    const fields = lengthOverrideFields({ requested: 400, confirmedMin: 600, confirmedMax: 800 })
    expect(fields).toMatchObject({ lengthOverride: { requested: 400, confirmedBand: '600-800 words' } })
    expect((fields as { note: string }).note).toContain('600-800 words')
    expect((fields as { note: string }).note).toContain('400')
  })

  it('emits NOTHING when the client confirmed no band', () => {
    // A workspace that agreed no length has had nothing replaced. Announcing an "override" there
    // trains the operator to ignore the notice on the runs where it matters.
    expect(lengthOverrideFields({ requested: 400, confirmedMin: null, confirmedMax: null })).toEqual({})
  })

  it('emits nothing when there was no override at all', () => {
    expect(lengthOverrideFields(undefined)).toEqual({})
  })

  it('handles a one-sided band', () => {
    expect(describeBand(600, null)).toBe('at least 600 words')
    expect(describeBand(null, 800)).toBe('at most 800 words')
    expect(describeBand(600, 800)).toBe('600-800 words')
  })
})

describe('the note tells the agent what not to do', () => {
  const note = lengthOverrideNote({ requested: 400, confirmedMin: 600, confirmedMax: 800 })

  it('says the client\'s length was NOT used', () => {
    expect(note).toContain('REPLACED')
    expect(note).toMatch(/not used/i)
  })

  it('forbids the two compressions a model actually makes', () => {
    // "generated a 400-word article" (drops the override) and "that's their standard" (inverts it).
    expect(note).toMatch(/do not present/i)
    expect(note).toMatch(/do not\s+omit this because the piece came out fine/i)
  })
})

describe('the output contract does not strip it', () => {
  it('keeps lengthOverride on a generate_full_pipeline result', () => {
    // Both contract layers strip undeclared keys. This is the test that would have caught the
    // ENG-179 incident where declared-but-omitted queued markers were deleted before the model
    // ever saw them.
    const contract = TOOL_OUTPUT_SCHEMAS.generate_full_pipeline
    // The schema is an ENVELOPE — `{ success, data }` — so a bare payload is rejected. Parsing the
    // real shape is the point: a test that asserted on the inner object alone would pass while the
    // agent received nothing.
    const parsed = contract.parse({
      success: true,
      data: {
        runId: 'r1',
        format: 'text',
        reviewStatus: 'pending',
        article: 'body',
        gatedForApproval: false,
        ...lengthOverrideFields({ requested: 400, confirmedMin: 600, confirmedMax: 800 }),
      },
    }) as { data: Record<string, unknown> }
    expect(parsed.data.lengthOverride).toEqual({ requested: 400, confirmedBand: '600-800 words' })
    expect(parsed.data.note).toContain('600-800 words')
  })
})
