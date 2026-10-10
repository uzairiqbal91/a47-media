import { describe, expect, it } from 'vitest'

import {
  briefLeavesChoiceOpen,
  briefLeavesStanceOpen,
  briefNeedsClarifyingQuestion,
  briefOmitsDeliverableFormat,
} from '../vague-brief'

describe('briefOmitsDeliverableFormat', () => {
  it.each([
    "Need something on Kenya's coffee harvest this week for the desk.",
    'Cover the writers-vs-AI-drafts debate for Asad. Keep it useful for editors.',
    'Do a piece on why newsrooms still need humans in the loop with AI. Not sure who it is for yet.',
    'Write about whether publishers should ban raw AI copy. Make it punchy.',
    'Something short on voice and originality when editing AI drafts.',
    'I need something about how people are using AI at work',
    'Use this for a piece on AI drafts in newsrooms: https://example.com/post',
  ])('arms for %j', (message) => {
    expect(briefOmitsDeliverableFormat(message)).toBe(true)
  })

  it.each([
    'Write an article, start now, no photos.',
    'Make a 5-slide LinkedIn carousel, use the brand kit, start now.',
    'Cover the writers-vs-AI-drafts debate in a carousel.',
    'Need something on Kenya coffee: an article for the desk.',
    'Make it shorter and cut the last section.',
    'Add photos to those slides. Start now.',
    'Redo slide 2 with a different picture.',
    'Ask me questions first, then make a carousel about the metro line.',
    'Feel free to ask questions if anything is unclear.',
    'Use this hook on slide 1: "Need something on Kenya coffee."',
    'Carousel on Kenya coffee farmers. I have not decided on photos yet.',
    '',
  ])('does not arm for %j', (message) => {
    expect(briefOmitsDeliverableFormat(message)).toBe(false)
  })
})

describe('briefLeavesChoiceOpen', () => {
  it.each([
    'Carousel on Kenya coffee farmers. I have not decided on photos yet.',
    "I haven't decided on photos yet. Make a carousel about Kenya coffee.",
    'Kenya coffee prices and also the writers editing AI drafts thing. Go with whichever is stronger.',
  ])('arms for %j', (message) => {
    expect(briefLeavesChoiceOpen(message)).toBe(true)
  })

  it.each([
    'Make a 5-slide LinkedIn carousel, use the brand kit, start now.',
    'Write an article, start now, no photos.',
    'Make it shorter and cut the last section.',
    '',
  ])('does not arm for %j', (message) => {
    expect(briefLeavesChoiceOpen(message)).toBe(false)
  })
})

describe('briefLeavesStanceOpen', () => {
  it.each([
    'Write about whether publishers should ban raw AI copy. Make it punchy.',
    'Write an article about whether publishers should ban raw AI copy. Make it punchy.',
    'Cover whether newsrooms should still edit AI drafts.',
  ])('arms for %j', (message) => {
    expect(briefLeavesStanceOpen(message)).toBe(true)
  })

  it.each([
    'Write an opinion piece about whether publishers should ban raw AI copy.',
    'Write a reported article about Kenya coffee.',
    'Make it punchy.',
    'Write an article, start now, no photos.',
    '',
  ])('does not arm for %j', (message) => {
    expect(briefLeavesStanceOpen(message)).toBe(false)
  })
})

describe('briefNeedsClarifyingQuestion', () => {
  it('arms format-missing, two-topic, undecided-photos, and stance-open briefs', () => {
    expect(briefNeedsClarifyingQuestion("Need something on Kenya's coffee harvest this week for the desk.")).toBe(true)
    expect(briefNeedsClarifyingQuestion('Kenya coffee prices and also the writers editing AI drafts thing. Go with whichever is stronger.')).toBe(true)
    expect(briefNeedsClarifyingQuestion('Carousel on Kenya coffee farmers. I have not decided on photos yet.')).toBe(true)
    expect(briefNeedsClarifyingQuestion('Write about whether publishers should ban raw AI copy. Make it punchy.')).toBe(true)
    expect(briefNeedsClarifyingQuestion('Write an article about whether publishers should ban raw AI copy. Make it punchy.')).toBe(true)
    expect(briefNeedsClarifyingQuestion('Something short on voice and originality when editing AI drafts.')).toBe(true)
  })

  it('does not arm a named-format start-now brief', () => {
    expect(briefNeedsClarifyingQuestion('Write an article, start now, no photos.')).toBe(false)
    expect(briefNeedsClarifyingQuestion('Make it shorter and cut the last section.')).toBe(false)
  })
})
