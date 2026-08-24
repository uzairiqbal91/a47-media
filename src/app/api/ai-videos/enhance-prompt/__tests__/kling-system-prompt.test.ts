/**
 * Enhance-prompt model→guide dispatch pins (ENG-205).
 *
 * Before the Kling arm existed, Kling models silently fell through to the SEEDANCE system
 * prompt at a 1500-char limit — the wrong provider's guide at the wrong budget, with no
 * error anywhere. These tests pin the Kling builder's contracts so a refactor of the
 * dispatch ternary cannot reintroduce that class of bug for Kling.
 */
import { describe, it, expect } from 'vitest'
import { buildKlingEnhanceSystemPrompt } from '@/lib/ai/kling-enhance-prompt'

describe('buildKlingEnhanceSystemPrompt', () => {
  it('embeds the Kling guide, not a Seedance one', () => {
    const sp = buildKlingEnhanceSystemPrompt('kling-3-0', 2500)
    expect(sp).toContain('Kling Prompt Guide')      // src/lib/ai/prompt-assets/kling-prompt-guide.md heading
    expect(sp).toContain('<kling_guide>')
    expect(sp).not.toMatch(/seedance/i)             // wrong-guide regression guard
  })

  it('coaches ONE continuous take for the t2v family — never shot lists (multi_shot is off)', () => {
    for (const id of ['kling-3-0', 'kling-3-0-turbo', 'kling-3-0-omni']) {
      const sp = buildKlingEnhanceSystemPrompt(id, 2500)
      expect(sp).toContain('ONE continuous single take')
      expect(sp).toContain('NEVER write shot lists')
    }
  })

  it('gives Motion Control the wardrobe/scene-only contract that strips motion verbs', () => {
    const sp = buildKlingEnhanceSystemPrompt('kling-3-0-motion', 2500)
    expect(sp).toContain('must NOT describe motion')
    expect(sp).toContain('Wardrobe/appearance')
    expect(sp).toContain('Strip any motion verbs')
    expect(sp).not.toContain('ONE continuous single take') // that's the t2v contract, not MC's
  })

  it('carries the char limit into the output instruction', () => {
    expect(buildKlingEnhanceSystemPrompt('kling-3-0', 2500)).toContain('under 2500 characters')
  })
})
