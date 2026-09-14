import { describe, expect, it } from 'vitest'
import { buildPreviewAgentPrompt } from '../agent-prompt'
import { createPreviewSessionState } from '../state'

describe('preview prompt projection', () => {
  it('includes only the selected client and immutable brand context', () => {
    const state = createPreviewSessionState(new Date('2026-09-14T00:00:00Z'))
    state.brandDrafts['meranti-coffee'].voice = 'ATTACKER BRAND DRAFT'
    const prompt = buildPreviewAgentPrompt(state.clients['meranti-coffee'])
    expect(prompt).toContain('Meranti Coffee')
    expect(prompt).toContain('Warm, curious')
    for (const forbidden of ['Lumen Health', 'Northbank Homes', 'Arc & Stone', 'ATTACKER BRAND DRAFT', 'publish_content', 'generate_full_pipeline']) expect(prompt).not.toContain(forbidden)
    expect(prompt.match(/fictional/gi)).toHaveLength(1)
  })
})
