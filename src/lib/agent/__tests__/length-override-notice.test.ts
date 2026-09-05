import { describe, expect, it } from 'vitest'

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describeBand, lengthOverrideFields, lengthOverrideFromReceipt, lengthOverrideNote } from '../length-override-notice'
import { TOOL_OUTPUT_SCHEMAS, TOOL_SAFE_OUTPUT_CONTRACTS } from '../tool-output-contracts'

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


describe('lengthOverrideFromReceipt', () => {
  it('reads the STRUCTURED field, not the human sentence', () => {
    const receipt = {
      overridden: ['article_length'],
      lengthOverride: { requested: 400, confirmedMin: 600, confirmedMax: 800 },
      arrivals: [{ what: 'article_length', status: 'overridden', detail: 'operator asked for 400 words; client confirmed 600-800 words' }],
    }
    expect(lengthOverrideFromReceipt(receipt)).toEqual({ requested: 400, confirmedMin: 600, confirmedMax: 800 })
  })

  it('returns nothing for a receipt with no override, or a malformed one', () => {
    expect(lengthOverrideFromReceipt({ overridden: [], arrivals: [] })).toBeUndefined()
    expect(lengthOverrideFromReceipt(null)).toBeUndefined()
    expect(lengthOverrideFromReceipt({ lengthOverride: { requested: '400' } })).toBeUndefined()
  })

  it('does NOT fall back to parsing the detail sentence', () => {
    // A notice built by regexing prose breaks the first time the wording changes.
    const detailOnly = {
      overridden: ['article_length'],
      arrivals: [{ what: 'article_length', status: 'overridden', detail: 'operator asked for 400 words; client confirmed 600-800 words' }],
    }
    expect(lengthOverrideFromReceipt(detailOnly)).toBeUndefined()
  })
})

describe('BOTH producers of the pipeline tool result emit the notice', () => {
  // THE REGRESSION TEST FOR WHAT THE SMOKE TEST CAUGHT.
  //
  // This result has two producers: `executeGenerateFullPipeline` (direct calls) and the durable
  // finalize effect (LIVE CHAT). The first version of this feature wired only the direct one, so
  // the receipt correctly recorded an override and the operator in chat was told nothing —
  // exactly the silence the ticket exists to end.
  //
  // `graphic-queued-honesty.ts` warns about this in its own header, and the durable handler says
  // "Live chat is external_effect → this finalize, NOT executeGenerateFullPipeline". Both were
  // read and neither was acted on, so this asserts it mechanically instead.
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

  it('the direct executor emits it', () => {
    expect(read('src/lib/agent/agent-tools.ts')).toContain('lengthOverrideFields(')
  })

  it('the DURABLE finalize effect emits it — the path live chat actually takes', () => {
    expect(read('src/lib/agent/effects/handlers/content.ts')).toContain('lengthOverrideFields(')
  })

  it('both producers of the queued-graphic markers also produce this one', () => {
    // Keyed to the sibling marker rather than to a file list: whenever a THIRD producer of this
    // result appears, it will emit the graphic markers, and this test then demands the notice too.
    for (const rel of ['src/lib/agent/agent-tools.ts', 'src/lib/agent/effects/handlers/content.ts']) {
      const src = read(rel)
      if (!src.includes('graphicQueuedHonestyFields(')) continue
      expect(src, `${rel} produces the tool result and must emit the length-override notice`)
        .toContain('lengthOverrideFields(')
    }
  })
})


describe('BOTH output-contract layers keep the field', () => {
  // THE SECOND REGRESSION TEST FROM THE SMOKE TEST. `lengthOverride` was declared only in
  // TOOL_OUTPUT_SCHEMAS, so the safe layer deleted it: the operator still got the `note` (declared
  // in both) and the model never saw the FIELD. The wrong half to lose — the field exists because a
  // model compresses prose into the shape it already knows, and prose is what gets compressed away.
  //
  // `tool-output-contracts.ts` states the rule in its own comment: "a field declared in only one of
  // the two is still deleted before the model sees it."
  const payload = {
    runId: 'r1',
    format: 'text',
    reviewStatus: 'pending_review',
    article: 'Article',
    gatedForApproval: false,
    ...lengthOverrideFields({ requested: 400, confirmedMin: 600, confirmedMax: 800 }),
  }

  it('layer 1 (TOOL_OUTPUT_SCHEMAS) keeps it', () => {
    const parsed = TOOL_OUTPUT_SCHEMAS.generate_full_pipeline.parse({ success: true, data: payload }) as { data: Record<string, unknown> }
    expect(parsed.data.lengthOverride).toEqual({ requested: 400, confirmedBand: '600-800 words' })
  })

  it('layer 2 — the PROJECTION pass keeps it', () => {
    const contract = TOOL_SAFE_OUTPUT_CONTRACTS.generate_full_pipeline
    const projected = contract.projectionSchema.parse({ success: true, data: payload }) as { data: Record<string, unknown> }
    expect(projected.data.lengthOverride).toEqual({ requested: 400, confirmedBand: '600-800 words' })
    expect(projected.data.note).toContain('600-800 words')
  })

  it('layer 2 — the STRICT re-validation keeps it', () => {
    // The projection strips, then this re-validates. A field surviving one and not the other is
    // still gone by the time the model reads it.
    const contract = TOOL_SAFE_OUTPUT_CONTRACTS.generate_full_pipeline
    const parsed = contract.safeOutputSchema.safeParse({ success: true, data: payload })
    expect(parsed.success, 'the safe contract must accept the notice').toBe(true)
    const data = (parsed as { data: { data: Record<string, unknown> } }).data.data
    expect(data.lengthOverride).toEqual({ requested: 400, confirmedBand: '600-800 words' })
  })
})
