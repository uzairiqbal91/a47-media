/**
 * Custom drama types (option C): a project's sub_genre can be a built-in enum key OR
 * a user's free-text label paired with an AI-drafted recipe (sub_genre_guidance). This
 * pins that the recipe threads into the generation prompts the same way the built-in
 * guidance does, and that the built-in path is unaffected.
 */
import { describe, it, expect } from 'vitest'
import { isBuiltInSubgenre, subGenreDisplayLabel, DRAMA_SUBGENRE_LABELS } from '@/types/story-studio'
import { buildBeatSheetPrompts, buildSubgenreRecipePrompt } from '@/lib/ai/story-studio/prompts'

describe('isBuiltInSubgenre / subGenreDisplayLabel', () => {
  it('recognizes built-in keys and treats custom labels as custom', () => {
    expect(isBuiltInSubgenre('revenge')).toBe(true)
    expect(isBuiltInSubgenre('Sports underdog')).toBe(false)
    expect(isBuiltInSubgenre(null)).toBe(false)
    expect(isBuiltInSubgenre('')).toBe(false)
  })
  it('labels built-ins via the map and custom labels verbatim', () => {
    expect(subGenreDisplayLabel('revenge')).toBe(DRAMA_SUBGENRE_LABELS.revenge)
    expect(subGenreDisplayLabel('Sports underdog')).toBe('Sports underdog')
    expect(subGenreDisplayLabel(null)).toBe('')
  })
})

describe('buildBeatSheetPrompts — sub-genre guidance threading', () => {
  const idea = 'A washed-up coach gets one last team.'

  it('injects a CUSTOM recipe under the custom label', () => {
    const { system } = buildBeatSheetPrompts('fictional_drama', idea, 'Sports underdog', 'A misfit team is mocked, drills in secret, and wins the final on a last play.')
    expect(system).toContain('SUB-TYPE: Sports underdog.')
    expect(system).toContain('wins the final on a last play')
  })

  it('falls back to a bare label line when a custom type has no recipe', () => {
    const { system } = buildBeatSheetPrompts('fictional_drama', idea, 'Sports underdog', null)
    expect(system).toContain('SUB-TYPE: Sports underdog.')
  })

  it('uses the built-in recipe for a built-in key (ignores any passed guidance)', () => {
    const { system } = buildBeatSheetPrompts('fictional_drama', idea, 'revenge', 'SHOULD BE IGNORED')
    expect(system).toContain('wronged, humiliated, or betrayed') // from the built-in revenge block
    expect(system).not.toContain('SHOULD BE IGNORED')
  })

  it('adds no sub-type block for generic drama (no sub_genre)', () => {
    const { system } = buildBeatSheetPrompts('fictional_drama', idea, null, null)
    expect(system).not.toContain('SUB-TYPE:')
  })

  it('ignores sub_genre entirely for non-drama genres', () => {
    const { system } = buildBeatSheetPrompts('brand_story', idea, 'Sports underdog', 'some recipe')
    expect(system).not.toContain('SUB-TYPE:')
    expect(system).not.toContain('some recipe')
  })
})

describe('buildSubgenreRecipePrompt', () => {
  it('asks for a house-style recipe for the named type', () => {
    const { system, user } = buildSubgenreRecipePrompt('Heist betrayal', 'A crew plans one last job.')
    expect(user).toContain('Heist betrayal')
    expect(user).toContain('A crew plans one last job')
    expect(system).toMatch(/recipe/i)
  })
})
