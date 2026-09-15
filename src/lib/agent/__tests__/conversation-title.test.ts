import { describe, expect, it } from 'vitest'
import {
  isGreetingOrCapabilitiesText,
  shouldReplaceConversationTitle,
  usableGeneratedTitle,
} from '../conversation-title'

describe('isGreetingOrCapabilitiesText', () => {
  it.each([
    ['hi'],
    ['hello'],
    ['hey there'],
    ['thanks'],
    ['hi, what can you do?'],
    ['what can you do?'],
    ['What Can You Do? Capabilities Overview'],
    ['capabilities overview'],
    ['how can you help?'],
    [''],
    ['   '],
  ])('treats %j as greeting or capabilities talk', (text) => {
    expect(isGreetingOrCapabilitiesText(text)).toBe(true)
  })

  it.each([
    ['make a carousel about tariffs / AI in newsrooms'],
    ['what can you do about tariffs'],
    ['make me something about AI in newsrooms'],
    ['Daily News Breakdown Carousel with Strong Visuals'],
    ['Write the story'],
    ['Introduction'],
    ['Getting Started'],
  ])('treats %j as substantive', (text) => {
    expect(isGreetingOrCapabilitiesText(text)).toBe(false)
  })
})

describe('shouldReplaceConversationTitle', () => {
  it('generates when untitled and the instruction is substantive', () => {
    expect(shouldReplaceConversationTitle(null, 'make a carousel about tariffs')).toBe(true)
    expect(shouldReplaceConversationTitle('', 'Write the story')).toBe(true)
  })

  it('skips greeting-only instructions even when untitled', () => {
    expect(shouldReplaceConversationTitle(null, 'hi, what can you do?')).toBe(false)
  })

  it('replaces a greeting-derived title after a later substantive turn', () => {
    expect(
      shouldReplaceConversationTitle(
        'What Can You Do? Capabilities Overview',
        'make a carousel about tariffs / AI in newsrooms',
      ),
    ).toBe(true)
  })

  it('keeps an already-good title on a later substantive turn', () => {
    expect(
      shouldReplaceConversationTitle(
        'Daily News Breakdown Carousel with Strong Visuals',
        'now add a LinkedIn caption',
      ),
    ).toBe(false)
  })

  it('does not replace a greeting title with another greeting turn', () => {
    expect(
      shouldReplaceConversationTitle('What Can You Do? Capabilities Overview', 'thanks'),
    ).toBe(false)
  })
})

describe('usableGeneratedTitle', () => {
  it('returns a trimmed generated title', () => {
    expect(usableGeneratedTitle('  Tariffs Carousel for Newsrooms  ', 'make a carousel')).toBe(
      'Tariffs Carousel for Newsrooms',
    )
  })

  it('rejects empty generation', () => {
    expect(usableGeneratedTitle('', 'make a carousel')).toBeNull()
    expect(usableGeneratedTitle('   ', 'make a carousel')).toBeNull()
  })

  it('rejects a raw echo of the user message', () => {
    expect(
      usableGeneratedTitle(
        'make me something about AI in newsrooms',
        'make me something about AI in newsrooms',
      ),
    ).toBeNull()
    expect(
      usableGeneratedTitle(
        '"Make me something about AI in newsrooms"',
        'make me something about AI in newsrooms',
      ),
    ).toBeNull()
  })
})
