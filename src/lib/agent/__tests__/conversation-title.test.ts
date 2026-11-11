import { describe, expect, it } from 'vitest'
import {
  isGreetingOrCapabilitiesText,
  isStandaloneGreeting,
  isTalkOnlyMessage,
  shouldReplaceConversationTitle,
  usableGeneratedTitle,
} from '../conversation-title'

describe('isGreetingOrCapabilitiesText', () => {
  it.each([
    ['hi'],
    ['hello'],
    ['hey'],
    ['hey there'],
    ['thanks'],
    ['thank you'],
    ['Thank you!'],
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
    ['Make a 3-slide carousel'],
    ['Make a carousel'],
    ['hi, make a carousel'],
    ['Make a 3-slide Instagram carousel about tea. Do not ask questions.'],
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

describe('isStandaloneGreeting', () => {
  it.each([
    ['hi'],
    ['hello'],
    ['hey'],
    ['hey there'],
    ['thanks'],
    ['thank you'],
    ['Thank you!'],
    ['thx'],
    ['yo'],
    ['sup'],
    ['hi hi hi'],
  ])('treats %j as a greeting fast path', (text) => {
    expect(isStandaloneGreeting(text)).toBe(true)
  })

  it.each([
    [''],
    ['   '],
    ['ok'],
    ['okay'],
    ['please'],
    ['help'],
    ['what can you do?'],
    ['hi, what can you do?'],
    ['hi, make me a reel'],
    ['hi, write me a short headline about tea'],
    ['hi, make a carousel'],
    ['please make a reel'],
    ['ok, make the reel'],
    ['history of tea'],
    ['good morning'],
    ['Make a 3-slide Instagram carousel about tea. Do not ask questions.'],
  ])('keeps %j on the full tool path', (text) => {
    expect(isStandaloneGreeting(text)).toBe(false)
  })
})

describe('isTalkOnlyMessage', () => {
  it.each([
    ['hi'],
    ['hello'],
    ['thanks'],
    ['Thank you!'],
    ['who are you'],
    ['what are you'],
    ['hi, who are you'],
    ['what is 2+3'],
    ["what's 12 * 4?"],
    ['2+3'],
    ['6 * 7'],
    ['what is 12/11'],
    ['calculate 10 - 4'],
  ])('treats %j as talk', (text) => {
    expect(isTalkOnlyMessage(text)).toBe(true)
  })

  it.each([
    [''],
    ['please'],
    ['ok'],
    ['okay'],
    ["thanks, that's all"],
    ['yes'],
    ['help'],
    ['what can you do?'],
    ['hi, what can you do?'],
    ['history of tea'],
    ['what is happening in gaza'],
    ['who is the president'],
    ['who is elon musk'],
    ['Who is Elon Musk?'],
    ['make a carousel'],
    ['Make a 3-slide carousel'],
    ['hi, make a carousel'],
    ['ok, make a reel about this'],
    ['what did we just make?'],
    ['please make a reel'],
    ['what can you do about tariffs'],
    ['https://example.com'],
    ['who is elon musk\nmake a carousel'],
    // ENG-2033: answers to "Which date?" / "How many?" are not sums.
    ['12/11'],
    ['12/11?'],
    ['3-5'],
    ['10 - 12'],
    ['2026-11-12'],
    ['-5'],
    ['3x'],
    ['1.5x'],
    ['+60 12-345 6789'],
  ])('keeps %j on the full path', (text) => {
    expect(isTalkOnlyMessage(text)).toBe(false)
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
