import { describe, expect, it } from 'vitest'

import { asksForQuestionsFirst } from '../questions-first'

describe('ENG-1004 · asksForQuestionsFirst', () => {
  it.each([
    // The production case (A47 News, 1 Oct, piece 3799dd8d).
    'Before you begin, ask me as many clarifying questions as you need. Then make a carousel on the Fed decision.',
    'Ask me questions first, then make a carousel about the new metro line.',
    'ask me a few questions before you start',
    'Ask me some clarifying questions, then write the article.',
    'Can you ask us questions before making anything?',
    'Before you start, ask me what you need to know.',
    'before starting, ask any questions you have',
    'Ask any questions first and then draft the post.',
    'Interview me first, then write a LinkedIn post about my career.',
    'Please interview me about the launch and turn it into a carousel.',
    'First, ask me about the audience. Then make the deck.',
    'Start by asking me a few questions.',
    "Don't make anything until you've asked me what angle I want.",
    "Don't start yet — ask me questions first.",
    'Ask me 3 questions upfront, then produce the article.',
    'ASK ME QUESTIONS FIRST',
    'Ask questions first, then draft the post.',
    "I'm not sure about the angle so ask me questions first.",
    "I don't want a generic post so ask me questions first.",
    "Don't write anything before asking me questions.",
    'I want you to ask me questions before generating anything.',
    'Interview me.',
    "I'm not sure so ask me questions first.",
    "Don't make it long so ask me questions first.",
  ])('arms for %j', (message) => {
    expect(asksForQuestionsFirst(message)).toBe(true)
  })

  it.each([
    "Don't ask me questions, just do it.",
    "Don't ask me questions first — just make it.",
    'No need to ask me questions first, go ahead.',
    'You do not need to interview me, the brief is complete.',
    'Never ask me questions before making a carousel.',
    'Make a carousel about the metro line.',
    'Feel free to ask questions if anything is unclear.',
    'Make a carousel that asks readers three questions on the first slide.',
    'Ask me questions about the first slide later.',
    // Quoted copy is the operator's text, not an instruction.
    'Use this hook on slide 1: "Ask me questions first, they said."',
    'What questions should I ask first?',
    // Found in review: content ABOUT questions or interviews, not an ask aimed at the operator.
    'Write an article about how AI will interview us for jobs.',
    'Make a carousel: why recruiters interview me twice.',
    'Make a quiz carousel: ask us questions about the Fed, then reveal the answers on the last slide.',
    'Before writing, note that clients often ask questions about fees.',
    'Write a guide for founders: ask questions before you start a business.',
    'Start with some questions on slide 1.',
    "I'd rather you didn't ask me questions first, just make it.",
    "You don't really need to ask me questions first.",
    "Please don't feel you need to ask me questions first.",
    'Write about why voters ask questions first and vote later.',
    '',
  ])('does not arm for %j', (message) => {
    expect(asksForQuestionsFirst(message)).toBe(false)
  })
})
