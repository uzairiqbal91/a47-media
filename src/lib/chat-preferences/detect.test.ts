import { describe, expect, it } from 'vitest'
import { looksLikeExplicitRemember, looksLikeUrl, normalizePreferenceSignature, passiveNapIsRecent, rememberDeskHabitHandledInMessages, shouldRunPassiveNap } from './detect'

describe('looksLikeExplicitRemember', () => {
  it('matches remember / from now on / always / never', () => {
    expect(looksLikeExplicitRemember('From now on, always default to LinkedIn carousel.')).toBe(true)
    expect(looksLikeExplicitRemember('Remember this: keep replies short.')).toBe(true)
    expect(looksLikeExplicitRemember('Never ask me to confirm the format.')).toBe(true)
    expect(looksLikeExplicitRemember('always write in Bahasa')).toBe(true)
  })

  it('ignores ordinary production requests', () => {
    expect(looksLikeExplicitRemember('Write a post about the budget.')).toBe(false)
    expect(looksLikeExplicitRemember('Make this one shorter.')).toBe(false)
  })
})

describe('shouldRunPassiveNap', () => {
  it('fires on every 10th user message and not otherwise', () => {
    expect(shouldRunPassiveNap(0)).toBe(false)
    expect(shouldRunPassiveNap(1)).toBe(false)
    expect(shouldRunPassiveNap(4)).toBe(false)
    expect(shouldRunPassiveNap(9)).toBe(false)
    expect(shouldRunPassiveNap(10)).toBe(true)
    expect(shouldRunPassiveNap(20)).toBe(true)
  })
})

describe('passiveNapIsRecent', () => {
  const now = Date.parse('2026-10-20T12:00:00.000Z')

  it('is recent inside the 6 hour window and not after it', () => {
    expect(passiveNapIsRecent('2026-10-20T11:00:00.000Z', now)).toBe(true)
    expect(passiveNapIsRecent('2026-10-20T06:00:00.000Z', now)).toBe(false)
    expect(passiveNapIsRecent(null, now)).toBe(false)
  })
})

describe('normalizePreferenceSignature', () => {
  it('snake_cases and caps at 64', () => {
    expect(normalizePreferenceSignature('Default Format LinkedIn')).toBe('default_format_linkedin')
    expect(normalizePreferenceSignature('a'.repeat(80)).length).toBe(64)
  })
})

describe('looksLikeUrl', () => {
  it('detects http(s) URLs', () => {
    expect(looksLikeUrl('see https://example.com/story')).toBe(true)
    expect(looksLikeUrl('Default to LinkedIn carousel')).toBe(false)
  })
})

describe('rememberDeskHabitHandledInMessages', () => {
  it('is true only after a remember_desk_habit tool result', () => {
    expect(rememberDeskHabitHandledInMessages([
      { content: 'can you remember that I like ice cream?' },
    ])).toBe(false)
    expect(rememberDeskHabitHandledInMessages([
      {
        content: [
          { type: 'tool-call', toolName: 'remember_desk_habit', toolCallId: 'c1' },
        ],
      },
    ])).toBe(false)
    expect(rememberDeskHabitHandledInMessages([
      {
        content: [
          { type: 'tool-result', toolName: 'remember_desk_habit', toolCallId: 'c1' },
        ],
      },
    ])).toBe(true)
  })
})
