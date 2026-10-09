import { describe, expect, it } from 'vitest'
import { buildMinimaxH3EnhanceSystemPrompt, minimaxH3EnhanceMode } from '@/lib/ai/minimax-h3-enhance-prompt'

describe('MiniMax H3 enhance prompt', () => {
  it('picks the mode from the block and the attached roles', () => {
    expect(minimaxH3EnhanceMode({ model: 'minimax-h3-max' })).toBe('text')
    expect(minimaxH3EnhanceMode({
      model: 'minimax-h3-max',
      references: [{ role: 'first_frame' }],
    })).toBe('first-frame')
    expect(minimaxH3EnhanceMode({
      model: 'minimax-h3-max',
      references: [{ role: 'first_frame' }, { role: 'last_frame' }],
    })).toBe('first-last')
    expect(minimaxH3EnhanceMode({
      model: 'minimax-h3-max',
      references: [{ role: 'last_frame' }],
    })).toBe('last-frame')
    expect(minimaxH3EnhanceMode({ model: 'minimax-h3-max-reference' })).toBe('reference')
  })

  it('loads the distilled guide and the three-field contract for a prompt-only clip', () => {
    const prompt = buildMinimaxH3EnhanceSystemPrompt('minimax-h3-max', 5000, 'text')
    expect(prompt).toContain('MiniMax H3 Max')
    expect(prompt).toContain('integrated_multimodal_description')
    expect(prompt).toContain('prompt_expansion_mode')
    expect(prompt).toContain('text only')
    expect(prompt).not.toContain('Write all six sections')
  })

  it('uses the six-section contract on the Reference block', () => {
    const prompt = buildMinimaxH3EnhanceSystemPrompt('minimax-h3-max-reference', 5000, 'reference')
    expect(prompt).toContain('MiniMax H3 Reference')
    expect(prompt).toContain('subject_definitions')
    expect(prompt).toContain('six sections')
  })
})
