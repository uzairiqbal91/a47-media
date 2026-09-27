import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { omitRefusedBlankOptionalArgs } from '../model-tool-args'
import { getAgentToolRegistration } from '../tool-registry'

const schema = z.object({
  topic: z.string().trim().min(3),
  library_id: z.string().trim().min(1).optional(),
  note: z.string().trim().max(50).optional(),
  paths: z.array(z.string().trim().min(1)).optional(),
  mode: z.enum(['a', 'b']).optional(),
})

describe('omitRefusedBlankOptionalArgs', () => {
  it('returns a call that already validates untouched — same object, nothing omitted', () => {
    const args = { topic: 'Malaysia tariffs', note: '   ', library_id: 'lib-1' }
    const result = omitRefusedBlankOptionalArgs(schema, args)
    expect(result.args).toBe(args)
    expect(result.omitted).toEqual([])
  })

  it('reads a blank optional field the schema refused as omitted', () => {
    const result = omitRefusedBlankOptionalArgs(schema, { topic: 'Malaysia tariffs', library_id: ' ' })
    expect(result).toEqual({ args: { topic: 'Malaysia tariffs' }, omitted: ['library_id'] })
  })

  it('reads null and an all-blank optional array as omitted', () => {
    const result = omitRefusedBlankOptionalArgs(schema, {
      topic: 'Malaysia tariffs',
      library_id: null,
      paths: [' ', ''],
      mode: null,
    })
    expect(result).toEqual({ args: { topic: 'Malaysia tariffs' }, omitted: ['library_id', 'mode', 'paths'] })
  })

  it('never drops a required field: a blank required value is still refused', () => {
    const args = { topic: '   ', library_id: ' ' }
    const result = omitRefusedBlankOptionalArgs(schema, args)
    expect(result.args).toBe(args)
    expect(result.omitted).toEqual([])
    expect(schema.safeParse(result.args).success).toBe(false)
  })

  it('leaves the call untouched when something else in it is genuinely wrong', () => {
    const args = { topic: 'ab', library_id: ' ' }
    const result = omitRefusedBlankOptionalArgs(schema, args)
    expect(result.args).toBe(args)
    expect(schema.safeParse(result.args).success).toBe(false)
  })

  it('never touches a value with content, even a placeholder or a bad enum', () => {
    for (const args of [
      { topic: 'Malaysia tariffs', mode: 'c' },
      { topic: 'Malaysia tariffs', paths: [' ', 'real/path.png', ''] },
      { topic: 'Malaysia tariffs', library_id: 7 },
    ]) {
      const result = omitRefusedBlankOptionalArgs(schema, args as Record<string, unknown>)
      expect(result.args).toBe(args)
      expect(schema.safeParse(result.args).success).toBe(false)
    }
  })

  it('works through a preprocessed schema (generate_full_pipeline v2)', () => {
    const registration = getAgentToolRegistration('generate_full_pipeline')!
    const args = {
      article_id: ' ',
      modality: 'carousel',
      format_description: 'A 5-slide carousel',
      target_slides: 5,
      reference_images: [' '],
      slide_photos: [],
      instructions: ' ',
    }
    const result = omitRefusedBlankOptionalArgs(registration.inputSchema, args)
    expect(result.omitted).toEqual(['article_id', 'reference_images'])
    expect(result.args).toEqual({
      modality: 'carousel',
      format_description: 'A 5-slide carousel',
      target_slides: 5,
      slide_photos: [],
      instructions: ' ',
    })
    expect(registration.inputSchema.safeParse(result.args).success).toBe(true)
  })
})
