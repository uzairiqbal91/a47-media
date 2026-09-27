/**
 * ENG-859 — the chat must be told an article came back before its pictures.
 *
 * Four wirings, not one (the ENG-548 lesson): both producers of the `generate_full_pipeline` result
 * and both output-contract layers. Miss any and the field silently never reaches the model.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  BODY_PICTURES_PENDING_NOTE,
  COVER_PICTURE_FAILED_NOTE,
  COVER_PICTURE_PENDING_NOTE,
  coverPictureFields,
} from '../cover-picture-notice'
import { lengthOverrideFields } from '../length-override-notice'
import { TOOL_OUTPUT_SCHEMAS, TOOL_SAFE_OUTPUT_CONTRACTS } from '../tool-output-contracts'

describe('coverPictureFields', () => {
  it('says the cover is still coming while it is being made', () => {
    expect(coverPictureFields({ status: 'generating' })).toEqual({
      coverPicture: { status: 'pending', note: COVER_PICTURE_PENDING_NOTE },
    })
  })

  it('says the in-body pictures are still coming once the cover is in', () => {
    expect(coverPictureFields({ status: 'completed', image_url: 'u', body_images: 'pending' })).toEqual({
      coverPicture: { status: 'pending', note: BODY_PICTURES_PENDING_NOTE },
    })
  })

  it('says plainly when there is no cover', () => {
    expect(coverPictureFields({ status: 'failed', error: 'x' })).toEqual({
      coverPicture: { status: 'failed', note: COVER_PICTURE_FAILED_NOTE },
    })
  })

  it('says nothing about a finished piece, or a piece with no cover job', () => {
    expect(coverPictureFields({ status: 'completed', image_url: 'u' })).toEqual({})
    expect(coverPictureFields(null)).toEqual({})
    expect(coverPictureFields(undefined)).toEqual({})
  })

  it('forbids the compression a model makes: "the article and its pictures are done"', () => {
    expect(COVER_PICTURE_PENDING_NOTE).toMatch(/still being made/)
    expect(COVER_PICTURE_PENDING_NOTE).toMatch(/Do NOT say the cover or the pictures are done/)
  })
})

describe('both producers emit it', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

  it('the direct executor and the DURABLE finalize (live chat) both emit it', () => {
    expect(read('src/lib/agent/agent-tools.ts')).toContain('coverPictureFields(')
    expect(read('src/lib/agent/effects/handlers/content.ts')).toContain('coverPictureFields(')
  })

  it('every producer of the length notice also produces this one', () => {
    for (const rel of ['src/lib/agent/agent-tools.ts', 'src/lib/agent/effects/handlers/content.ts']) {
      const src = read(rel)
      if (!src.includes('lengthOverrideFields(')) continue
      expect(src, `${rel} produces the tool result and must emit the cover notice`).toContain('coverPictureFields(')
    }
  })

  it('the system prompt tells the model what the field means', () => {
    expect(read('src/lib/agent/workspace-context.ts')).toContain('coverPicture.status: "pending"')
  })
})

describe('BOTH output-contract layers keep the field — beside a length override, not over it', () => {
  const payload = {
    runId: 'r1',
    format: 'text',
    reviewStatus: 'pending_review',
    article: 'Article',
    gatedForApproval: false,
    ...lengthOverrideFields({ requested: 400, confirmedMin: 600, confirmedMax: 800 }),
    ...coverPictureFields({ status: 'generating' }),
  }

  it('layer 1 (TOOL_OUTPUT_SCHEMAS) keeps it', () => {
    const parsed = TOOL_OUTPUT_SCHEMAS.generate_full_pipeline.parse({ success: true, data: payload }) as { data: Record<string, unknown> }
    expect(parsed.data.coverPicture).toEqual({ status: 'pending', note: COVER_PICTURE_PENDING_NOTE })
    expect(parsed.data.lengthOverride).toBeDefined()
  })

  it('layer 2 — projection and strict re-validation keep it', () => {
    const contract = TOOL_SAFE_OUTPUT_CONTRACTS.generate_full_pipeline
    const projected = contract.projectionSchema.parse({ success: true, data: payload }) as { data: Record<string, unknown> }
    expect(projected.data.coverPicture).toEqual({ status: 'pending', note: COVER_PICTURE_PENDING_NOTE })
    const strict = contract.safeOutputSchema.safeParse({ success: true, data: payload })
    expect(strict.success, 'the safe contract must accept the notice').toBe(true)
    const data = (strict as { data: { data: Record<string, unknown> } }).data.data
    expect(data.coverPicture).toEqual({ status: 'pending', note: COVER_PICTURE_PENDING_NOTE })
    // Its own key: the length notice's `note` survives beside it.
    expect(String(data.note)).toContain('600-800 words')
  })
})
