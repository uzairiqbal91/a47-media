import { describe, expect, it } from 'vitest'
import {
  buildCharacterLockPrompt,
  CHARACTER_OPTION_KEY as K,
  CHARACTER_TEXT_MAX,
  characterLockSummary,
  cleanCharacterText,
  DEFAULT_CHARACTER_LOCK,
  isCharacterLockReady,
  isCharacterLockAnswered,
  resolveCharacterLockSpec,
} from './character-lock'

describe('Character lock answers (ENG-1190)', () => {
  it('uses the defaults when nothing is answered, so a new person block can run', () => {
    expect(resolveCharacterLockSpec({})).toEqual(DEFAULT_CHARACTER_LOCK)
    expect(resolveCharacterLockSpec(undefined)).toEqual(DEFAULT_CHARACTER_LOCK)
    expect(isCharacterLockReady(DEFAULT_CHARACTER_LOCK)).toBe(true)
  })

  it('counts as answered only once step 1 has a real choice', () => {
    expect(isCharacterLockAnswered({})).toBe(false)
    expect(isCharacterLockAnswered({ [K.type]: 'spaceship' })).toBe(false)
    expect(isCharacterLockAnswered({ [K.type]: 'animal' })).toBe(true)
  })

  it('ignores an answer that is not on the list', () => {
    const spec = resolveCharacterLockSpec({ [K.gender]: 'man', [K.build]: 'giant', [K.style]: 'oil painting' })
    expect(spec).toMatchObject({ gender: 'man', build: DEFAULT_CHARACTER_LOCK.build, style: 'realistic' })
  })

  it('needs an animal or creature to say what it is, and takes a typed kind for "Other"', () => {
    expect(isCharacterLockReady(resolveCharacterLockSpec({ [K.type]: 'animal' }))).toBe(false)
    expect(resolveCharacterLockSpec({ [K.type]: 'animal', [K.kind]: 'fox' }).kind).toBe('fox')
    const other = resolveCharacterLockSpec({ [K.type]: 'creature', [K.kind]: 'other', [K.kindOther]: '  moss   golem ' })
    expect(other.kind).toBe('moss golem')
    expect(isCharacterLockReady(resolveCharacterLockSpec({ [K.type]: 'creature', [K.kind]: 'other' }))).toBe(false)
  })

  it('does not carry an animal pick into a creature', () => {
    expect(resolveCharacterLockSpec({ [K.type]: 'creature', [K.kind]: 'dog' }).kind).toBe('')
  })

  it('caps free text, so one box cannot carry a whole prompt', () => {
    expect(cleanCharacterText('x'.repeat(500))).toHaveLength(CHARACTER_TEXT_MAX)
    expect(cleanCharacterText(42)).toBe('')
  })
})

describe('buildCharacterLockPrompt (ENG-1190)', () => {
  it('asks for front, side and back plus two face close-ups of one made-up person', () => {
    const prompt = buildCharacterLockPrompt(DEFAULT_CHARACTER_LOCK)!
    expect(prompt).toContain('front view, right side profile, and back view')
    expect(prompt).toContain('two head-and-shoulders close-ups')
    expect(prompt).toContain('not a real or famous person')
    expect(prompt).toContain('Plain light grey studio background')
    expect(prompt).toMatch(/No text, no labels, no numbers, no lines, no rulers/)
    expect(prompt).toContain('a woman, 25 to 35 years old, average build; wearing a simple plain outfit')
  })

  it('describes the person from the answers', () => {
    const prompt = buildCharacterLockPrompt({
      ...DEFAULT_CHARACTER_LOCK,
      gender: 'man',
      age: '60+',
      build: 'broad',
      skin: 'deep brown skin',
      hair: 'shaved head',
      clothing: 'navy suit, white shirt',
    })
    expect(prompt).toContain('The person: a man, over 60, broad build; deep brown skin; hair: shaved head; wearing navy suit, white shirt.')
  })

  it('draws an animal mascot in the chosen style, with no human fields', () => {
    const prompt = buildCharacterLockPrompt({
      ...DEFAULT_CHARACTER_LOCK,
      type: 'animal',
      kind: 'fox',
      style: '3d',
      details: 'orange fur, blue scarf',
    })!
    expect(prompt).toContain('animal character (not an existing cartoon or film character)')
    expect(prompt).toContain('The character: a fox, standing upright on two legs like a person; orange fur, blue scarf.')
    expect(prompt).toContain('3D animated film style')
    expect(prompt).not.toContain('The person:')
    expect(prompt).not.toContain('arms relaxed')
  })

  it('draws a creature in its natural stance as a cartoon', () => {
    const prompt = buildCharacterLockPrompt({ ...DEFAULT_CHARACTER_LOCK, type: 'creature', kind: 'dragon', stance: 'natural', style: 'cartoon' })!
    expect(prompt).toContain('The character: a dragon, in its natural stance.')
    expect(prompt).toContain('2D cartoon illustration')
  })

  it('returns nothing for an animal that has no kind yet', () => {
    expect(buildCharacterLockPrompt({ ...DEFAULT_CHARACTER_LOCK, type: 'animal' })).toBeNull()
  })
})

describe('Describe it yourself (ENG-1190)', () => {
  it('needs a description, caps it at 300 characters, and keeps the sheet rules around it', () => {
    expect(isCharacterLockReady(resolveCharacterLockSpec({ [K.type]: 'custom' }))).toBe(false)
    const long = resolveCharacterLockSpec({ [K.type]: 'custom', [K.description]: 'y'.repeat(900) })
    expect(long.description).toHaveLength(300)
    const prompt = buildCharacterLockPrompt({ ...DEFAULT_CHARACTER_LOCK, type: 'custom', description: 'a moss golem with glowing eyes...', style: '3d' })!
    expect(prompt).toContain('The character: a moss golem with glowing eyes.')
    expect(prompt).toContain('two head-and-shoulders close-ups')
    expect(prompt).toContain('not a real or famous person, and not an existing cartoon, film or game character')
    expect(prompt).toMatch(/No text, no labels/)
    expect(prompt).not.toContain('The person:')
  })

  it('shows a short summary of the description', () => {
    const spec = { ...DEFAULT_CHARACTER_LOCK, type: 'custom' as const, description: 'A tall robot chef with a shiny copper body and a red apron' }
    expect(characterLockSummary(spec)).toBe('Your own · A tall robot chef with a shiny copper… · Realistic')
  })
})

describe('characterLockSummary (ENG-1190)', () => {
  it('reads back the answers in one line', () => {
    expect(characterLockSummary(DEFAULT_CHARACTER_LOCK)).toBe('Woman · 25–35 · Average · Realistic')
    expect(characterLockSummary({ ...DEFAULT_CHARACTER_LOCK, type: 'animal', kind: 'fox', style: '3d' })).toBe('Animal · fox · 3D animated')
  })
})
