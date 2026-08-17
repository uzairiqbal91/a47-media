import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
  coerceToSchema,
  repairNumericToolInput,
  type JsonSchemaNode,
} from '@/lib/agent/repair-tool-input'

/**
 * The production failure, reproduced from the real schema.
 *
 * `generate_full_pipeline` is a `z.discriminatedUnion('modality', …)`, which serialises to `oneOf` —
 * that union is why the operator's error read "data/target_words must be number" TWICE followed by
 * "data must match exactly one schema in oneOf". A repair that only understood a flat object would
 * not have touched it, so the union shape is the thing worth pinning.
 */
const pipelineShape = {
  article_id: z.string().trim().min(1),
  format_description: z.string().trim().min(1),
  target_words: z.number().optional(),
  target_slides: z.number().optional(),
  target_seconds: z.number().optional(),
  acknowledge_style_count_mismatch: z.boolean().optional(),
  reference_images: z.array(z.string()).max(6).optional(),
}
const pipelineSchema = z.discriminatedUnion('modality', [
  z.object({
    ...pipelineShape,
    modality: z.literal('text'),
    text_kind: z.enum(['article', 'non_article']),
  }),
  z.object({
    ...pipelineShape,
    modality: z.enum(['carousel', 'audio', 'image']),
    text_kind: z.enum(['article', 'non_article']).optional(),
  }),
])

// zod's own converter — the same direction the AI SDK takes to build the AJV schema, so the
// `oneOf` this walker has to understand is the real serialisation, not a hand-written guess.
const PIPELINE_JSON_SCHEMA = z.toJSONSchema(pipelineSchema, { io: 'input' }) as JsonSchemaNode

/** The exact arguments from run fb69fb36, which failed validation four times. */
const FAILING_CALL = JSON.stringify({
  article_id: 'c6fa57f3-32a7-4826-a3c6-0303ed84240d',
  modality: 'text',
  text_kind: 'article',
  format_description:
    "Article about GPT-3's development history and breakthrough, written in xyz-2's urgent style.",
  target_words: '400',
})

describe('repairNumericToolInput — the production failure', () => {
  it('coerces target_words through a discriminated union and reports the path', () => {
    const repaired = repairNumericToolInput(FAILING_CALL, PIPELINE_JSON_SCHEMA)
    expect(repaired).not.toBeNull()
    expect(JSON.parse(repaired!.input).target_words).toBe(400)
    expect(repaired!.changedPaths).toEqual(['target_words'])
  })

  it('leaves every other field byte-identical — it repairs a type, not a call', () => {
    const before = JSON.parse(FAILING_CALL)
    const after = JSON.parse(repairNumericToolInput(FAILING_CALL, PIPELINE_JSON_SCHEMA)!.input)
    expect({ ...after, target_words: '400' }).toEqual(before)
  })

  it('validates against the real schema after repair — the whole point', () => {
    const repaired = repairNumericToolInput(FAILING_CALL, PIPELINE_JSON_SCHEMA)!
    expect(pipelineSchema.safeParse(JSON.parse(repaired.input)).success).toBe(true)
    // …and did not before.
    expect(pipelineSchema.safeParse(JSON.parse(FAILING_CALL)).success).toBe(false)
  })

  it('returns null for an already-valid call, so nothing is rewritten needlessly', () => {
    const valid = JSON.stringify({ ...JSON.parse(FAILING_CALL), target_words: 400 })
    expect(repairNumericToolInput(valid, PIPELINE_JSON_SCHEMA)).toBeNull()
  })

  it('returns null when the fault is NOT a coercible type, letting the real error stand', () => {
    // A missing required field, and a word count that is not a number in any reading. Repairing
    // either would replace a loud failure with a quiet wrong answer.
    const nonsense = JSON.stringify({ modality: 'text', target_words: 'about four hundred' })
    expect(repairNumericToolInput(nonsense, PIPELINE_JSON_SCHEMA)).toBeNull()
  })

  it('returns null on unparseable input rather than throwing inside the agent loop', () => {
    expect(repairNumericToolInput('{"target_words": ', PIPELINE_JSON_SCHEMA)).toBeNull()
    expect(repairNumericToolInput('not json at all', PIPELINE_JSON_SCHEMA)).toBeNull()
  })

  it('repairs the sibling numeric fields the same bug can hit', () => {
    const call = JSON.stringify({
      article_id: 'a',
      modality: 'carousel',
      format_description: 'deck',
      target_slides: '7',
      target_seconds: '90',
    })
    const after = JSON.parse(repairNumericToolInput(call, PIPELINE_JSON_SCHEMA)!.input)
    expect(after.target_slides).toBe(7)
    expect(after.target_seconds).toBe(90)
  })

  it('coerces a stringified boolean', () => {
    const call = JSON.stringify({
      article_id: 'a',
      modality: 'carousel',
      format_description: 'deck',
      acknowledge_style_count_mismatch: 'true',
    })
    const after = JSON.parse(repairNumericToolInput(call, PIPELINE_JSON_SCHEMA)!.input)
    expect(after.acknowledge_style_count_mismatch).toBe(true)
  })
})

describe('coerceToSchema — boundaries', () => {
  const numberProp: JsonSchemaNode = { type: 'object', properties: { n: { type: 'number' } } }

  it('never stringifies a number for a string field — that is a different mistake', () => {
    const schema: JsonSchemaNode = { type: 'object', properties: { s: { type: 'string' } } }
    const value = { s: 400 }
    expect(coerceToSchema(value, schema)).toBe(value)
  })

  it('leaves a numeric string alone where the schema accepts a string too', () => {
    const schema: JsonSchemaNode = { type: 'object', properties: { v: { type: ['string', 'number'] } } }
    const value = { v: '400' }
    expect(coerceToSchema(value, schema)).toBe(value)
  })

  it('refuses a fractional value for an integer field', () => {
    const schema: JsonSchemaNode = { type: 'object', properties: { n: { type: 'integer' } } }
    const value = { n: '1.5' }
    expect(coerceToSchema(value, schema)).toBe(value)
    expect(coerceToSchema({ n: '12' }, schema)).toEqual({ n: 12 })
  })

  it('rejects strings that merely start with digits', () => {
    expect(coerceToSchema({ n: '400 words' }, numberProp)).toEqual({ n: '400 words' })
    expect(coerceToSchema({ n: '' }, numberProp)).toEqual({ n: '' })
    expect(coerceToSchema({ n: '1e5' }, numberProp)).toEqual({ n: '1e5' })
  })

  it('handles signs and surrounding whitespace', () => {
    expect(coerceToSchema({ n: ' -3 ' }, numberProp)).toEqual({ n: -3 })
    expect(coerceToSchema({ n: '+7' }, numberProp)).toEqual({ n: 7 })
  })

  it('recurses into arrays and nested objects', () => {
    const schema: JsonSchemaNode = {
      type: 'object',
      properties: {
        scenes: {
          type: 'array',
          items: { type: 'object', properties: { seconds: { type: 'number' } } },
        },
      },
    }
    expect(coerceToSchema({ scenes: [{ seconds: '5' }, { seconds: 8 }] }, schema)).toEqual({
      scenes: [{ seconds: 5 }, { seconds: 8 }],
    })
  })

  it('leaves a field the schema says nothing about untouched', () => {
    const value = { unknown: '400' }
    expect(coerceToSchema(value, { type: 'object', properties: {} })).toBe(value)
  })

  it('returns the SAME REFERENCE when nothing changed — how the caller detects a no-op', () => {
    const value = { n: 400 }
    expect(coerceToSchema(value, numberProp)).toBe(value)
  })
})
