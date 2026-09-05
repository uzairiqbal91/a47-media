/**
 * ENG-485 — the six interview sections, and the two ways they are named.
 *
 * `interview_question_set` stores its sections under the human LABEL the model was told to return
 * (`'Tone & Style'`). Everything downstream — `captured_answers`, the `needs_input` detail, the
 * gap-fill — keys by COLUMN NAME (`tone_style`). The two lists used to live in different files with
 * nothing comparing them.
 *
 * That is the failure this file exists to catch, and it is worth being precise about why it needed
 * catching: a mismatch produces no error anywhere. `readPreparedQuestions` simply finds no section
 * matching the key and returns `[]`, the gap-fill reports itself unavailable, and the operator gets
 * the plain box — which is a perfectly good fallback and therefore completely invisible. The
 * feature would degrade to "never works" and every log line would say it was behaving correctly.
 */
import { describe, expect, it } from 'vitest'

import {
  INTERVIEW_SECTION_KEYS,
  INTERVIEW_SECTION_LABELS,
  INTERVIEW_SECTION_LABEL_LIST,
  filledInterviewSections,
  interviewSectionKeyForLabel,
  listInterviewSections,
  missingInterviewSections,
} from '@/lib/clients/interview-sections'

describe('the label/key round trip', () => {
  it('maps every label the question generator emits back to its key, in order', () => {
    expect(INTERVIEW_SECTION_LABEL_LIST.map(interviewSectionKeyForLabel)).toEqual([
      ...INTERVIEW_SECTION_KEYS,
    ])
  })

  it('pins the six label strings — the stored question sets are keyed by these', () => {
    // Hard-coded on purpose. These strings are a WIRE CONTRACT with every `interview_question_set`
    // already in the database: renaming one orphans the prepared questions of every client
    // onboarded before the rename. This test is the thing that makes such a rename deliberate.
    expect([...INTERVIEW_SECTION_LABEL_LIST]).toEqual([
      'Brand Voice & Personality',
      'Target Audience',
      'Topics Covered',
      'Tone & Style',
      'Editorial Perspective',
      'Content Goals',
    ])
  })

  it('has a label for every key, and no key without one', () => {
    for (const key of INTERVIEW_SECTION_KEYS) {
      expect(typeof INTERVIEW_SECTION_LABELS[key]).toBe('string')
      expect(INTERVIEW_SECTION_LABELS[key]!.length).toBeGreaterThan(0)
    }
  })

  it('tolerates the casing and padding a model actually returns', () => {
    expect(interviewSectionKeyForLabel('  tone & style  ')).toBe('tone_style')
    expect(interviewSectionKeyForLabel('TONE & STYLE')).toBe('tone_style')
  })

  it('refuses a partial match rather than guessing', () => {
    // A prefix match would let 'Tone' claim `tone_style`, and 'Content' claim `content_goals`
    // ahead of 'Topics Covered'. A wrong-but-plausible match writes an answer into the wrong
    // section of a client's brand voice, which nothing downstream would ever flag.
    expect(interviewSectionKeyForLabel('Tone')).toBeNull()
    expect(interviewSectionKeyForLabel('Content')).toBeNull()
    expect(interviewSectionKeyForLabel('')).toBeNull()
    expect(interviewSectionKeyForLabel('Something Else Entirely')).toBeNull()
  })
})

describe('filled and missing', () => {
  const full = Object.fromEntries(INTERVIEW_SECTION_KEYS.map((key) => [key, 'an answer']))

  it('counts a complete interview as nothing missing', () => {
    expect(missingInterviewSections(full)).toEqual([])
    expect(filledInterviewSections(full)).toEqual([...INTERVIEW_SECTION_KEYS])
  })

  it('treats an empty string as MISSING, not filled', () => {
    // This is the shape a partial extraction leaves: the extractor coerces every absent section to
    // `''` so the merge UI can render an empty box. Reading `''` as filled is what would let the
    // chain start against a blank section and generate a voice guide from nothing.
    expect(missingInterviewSections({ ...full, tone_style: '' })).toEqual(['tone_style'])
    expect(missingInterviewSections({ ...full, tone_style: '   ' })).toEqual(['tone_style'])
  })

  it('treats a non-string as missing', () => {
    expect(missingInterviewSections({ ...full, content_goals: 42 })).toEqual(['content_goals'])
    expect(missingInterviewSections({ ...full, content_goals: null })).toEqual(['content_goals'])
  })

  it('reports all six for an interview with nothing captured', () => {
    expect(missingInterviewSections({})).toEqual([...INTERVIEW_SECTION_KEYS])
    expect(missingInterviewSections(null)).toEqual([...INTERVIEW_SECTION_KEYS])
    expect(missingInterviewSections(undefined)).toEqual([...INTERVIEW_SECTION_KEYS])
  })

  it('ignores keys that are not sections', () => {
    // `additional_notes` shares the jsonb column and must never be counted as a seventh section.
    expect(missingInterviewSections({ ...full, additional_notes: 'notes' })).toEqual([])
    expect(filledInterviewSections({ additional_notes: 'notes' })).toEqual([])
  })

  it('returns missing sections in key order, not insertion order', () => {
    const partial = { content_goals: 'yes', brand_voice: 'yes' }
    expect(missingInterviewSections(partial)).toEqual([
      'target_audience',
      'topics_covered',
      'tone_style',
      'editorial_perspective',
    ])
  })
})

describe('listInterviewSections', () => {
  it('names one, two and three sections the way a sentence needs them', () => {
    expect(listInterviewSections(['tone_style'])).toBe('Tone & Style')
    expect(listInterviewSections(['tone_style', 'content_goals'])).toBe(
      'Tone & Style and Content Goals',
    )
    expect(listInterviewSections(['brand_voice', 'tone_style', 'content_goals'])).toBe(
      'Brand Voice & Personality, Tone & Style and Content Goals',
    )
  })
})
