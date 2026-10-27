/** ENG-1561 — the set name a feed or chat card shows, read from the run's stored choice. */
import { describe, expect, it } from 'vitest'
import { styleSetNameFromRunMetadata } from '../style-choice'

describe('styleSetNameFromRunMetadata', () => {
  it('reads the stored choice name, cleaned and capped', () => {
    expect(styleSetNameFromRunMetadata({ style_choice: { name: '  Clean   Arc ' } })).toBe('Clean Arc')
    expect(styleSetNameFromRunMetadata({ style_choice: { name: 'Red\u0000Disc' } })).toBe('Red Disc')
    expect(styleSetNameFromRunMetadata({ style_choice: { name: 'x'.repeat(100) } })).toHaveLength(80)
  })
  it('is null when there is no choice', () => {
    expect(styleSetNameFromRunMetadata(null)).toBeNull()
    expect(styleSetNameFromRunMetadata({})).toBeNull()
    expect(styleSetNameFromRunMetadata({ style_choice: { name: 42 } })).toBeNull()
    expect(styleSetNameFromRunMetadata({ style_choice: { name: '   ' } })).toBeNull()
  })
})
