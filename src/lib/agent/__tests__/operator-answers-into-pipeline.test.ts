import { describe, expect, it } from 'vitest'
import { INTENT_BOUNDS } from '@/lib/content/format-intent'
import {
  PIPELINE_OPERATOR_ANSWERS_PREFIX,
  applyOperatorAnswersToPipelineArgs,
  askResultAnswersForPipeline,
} from '@/lib/agent/clarifying-questions'

const PICK =
  'The operator answered your questions:\n- Who should this article speak to? — Writers using AI for drafts'

describe('askResultAnswersForPipeline (ENG-1205)', () => {
  it('reads data.answers from an ask_operator result', () => {
    expect(askResultAnswersForPipeline({ success: true, data: { answers: ` ${PICK} `, skipped: false } })).toBe(PICK)
  })

  it('is empty when the ask failed or skipped with no text', () => {
    expect(askResultAnswersForPipeline({ success: false, error: 'Hook not found' })).toBe('')
    expect(askResultAnswersForPipeline({ success: true, data: { answers: '', skipped: true } })).toBe('')
    expect(askResultAnswersForPipeline(null)).toBe('')
  })
})

describe('applyOperatorAnswersToPipelineArgs (ENG-1205)', () => {
  it('puts the pick on instructions so the writer follows it', () => {
    const next = applyOperatorAnswersToPipelineArgs(
      { modality: 'text', text_kind: 'article', format_description: 'a short article' },
      PICK,
    ) as { instructions: string }
    expect(next.instructions).toContain(PIPELINE_OPERATOR_ANSWERS_PREFIX)
    expect(next.instructions).toContain('Writers using AI for drafts')
  })

  it('keeps existing craft direction under the pick', () => {
    const next = applyOperatorAnswersToPipelineArgs(
      { instructions: 'Keep it useful for editors.' },
      PICK,
    ) as { instructions: string }
    expect(next.instructions.startsWith(PIPELINE_OPERATOR_ANSWERS_PREFIX)).toBe(true)
    expect(next.instructions).toContain('Keep it useful for editors.')
  })

  it('does not duplicate a pick the model already copied', () => {
    const once = applyOperatorAnswersToPipelineArgs({ instructions: PICK }, PICK) as { instructions: string }
    expect(once.instructions).toBe(PICK)
  })

  it('does nothing with empty answers', () => {
    const args = { modality: 'text' }
    expect(applyOperatorAnswersToPipelineArgs(args, '  ')).toBe(args)
  })

  it('stays inside the instructions cap', () => {
    const next = applyOperatorAnswersToPipelineArgs(
      { instructions: 'x'.repeat(INTENT_BOUNDS.instructionsMaxChars) },
      PICK,
    ) as { instructions: string }
    expect(next.instructions.length).toBe(INTENT_BOUNDS.instructionsMaxChars)
    expect(next.instructions).toContain('Writers using AI for drafts')
  })
})
