import { nameInStory, samePerson, type PictureBrief, type PictureBriefKind } from '@/lib/content/carousel-picture-brief'

/**
 * ENG-2442 (ENG-2441 phase 0) — what a picture editor expects for one slide of the fixed test set
 * (`__tests__/fixtures/carousel-picture-test-set.json`), and the check of a brief against it. Later phases add the
 * found and cleaned picture to the same check.
 */
export interface PictureBriefExpectation {
  /** Any of these kinds is right. */
  kinds?: PictureBriefKind[]
  /** Every one of these people is in the brief. */
  mustName?: string[]
  /** At least one of these people is in the brief. */
  mustNameAny?: string[]
  /** None of these people is in the brief. */
  mustNotName?: string[]
  /** The subject names at least one of these. */
  subjectHasAny?: string[]
  /** The subject names none of these (a known stand-in). */
  subjectHasNone?: string[]
  /** The brief's occasion rule must be exactly this. */
  occasionRequired?: boolean
  /** What Asad used or asked for, shown beside the result. */
  asad?: string
}

const has = (text: string, phrase: string) => text.toLowerCase().includes(phrase.toLowerCase())

/** The ways a brief misses its slide's expectation, in plain words. Empty when it matches. PURE. */
export function checkPictureBrief(brief: PictureBrief | undefined, expect: PictureBriefExpectation): string[] {
  if (!brief) return ['no brief for this slide']
  const misses: string[] = []
  const text = `${brief.subject} ${brief.work ?? ''}`
  const shows = (name: string) => brief.people.some((person) => samePerson(name, person)) || nameInStory(name, text)
  if (expect.kinds && !expect.kinds.includes(brief.kind)) misses.push(`kind "${brief.kind}", expected ${expect.kinds.join(' or ')}`)
  for (const name of expect.mustName ?? []) if (!shows(name)) misses.push(`does not name ${name}`)
  if (expect.mustNameAny && !expect.mustNameAny.some(shows)) misses.push(`names none of ${expect.mustNameAny.join(', ')}`)
  for (const name of expect.mustNotName ?? []) if (brief.people.some((person) => samePerson(name, person))) misses.push(`names ${name}`)
  if (expect.subjectHasAny && !expect.subjectHasAny.some((phrase) => has(text, phrase))) misses.push(`subject mentions none of ${expect.subjectHasAny.join(', ')}`)
  for (const phrase of expect.subjectHasNone ?? []) if (has(text, phrase)) misses.push(`subject is a stand-in ("${phrase}")`)
  if (expect.occasionRequired !== undefined && brief.occasionRequired !== expect.occasionRequired) {
    misses.push(expect.occasionRequired ? 'occasion should be required' : `occasion "${brief.occasion}" is required, but any date would do`)
  }
  if (brief.repeatOf) misses.push(`repeats slide ${brief.repeatOf}'s subject`)
  return misses
}
