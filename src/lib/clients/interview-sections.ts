/**
 * The six interview sections, and what to call them in front of a person.
 *
 * The key list already existed in three places — `InterviewStep`, `qa-lens-generator`, and the
 * interview PATCH route's server-diff. The labels existed only inside the component, which is why
 * a server-side message about a missing section could only name the raw column
 * (`editorial_perspective`). ENG-421 R8 requires the board to name the missing thing in language
 * a client could read, so the labels have to live somewhere the server can reach.
 */

export const INTERVIEW_SECTION_KEYS = [
  'brand_voice',
  'target_audience',
  'topics_covered',
  'tone_style',
  'editorial_perspective',
  'content_goals',
] as const

export type InterviewSectionKey = (typeof INTERVIEW_SECTION_KEYS)[number]

export const INTERVIEW_SECTION_LABELS: Record<string, string> = {
  brand_voice: 'Brand Voice & Personality',
  target_audience: 'Target Audience',
  topics_covered: 'Topics Covered',
  tone_style: 'Tone & Style',
  editorial_perspective: 'Editorial Perspective',
  content_goals: 'Content Goals',
}

/** "Tone & Style" · "Tone & Style and Content Goals" · "A, B and C" — for a sentence, not a list. */
export function listInterviewSections(keys: readonly string[]): string {
  const labels = keys.map((key) => INTERVIEW_SECTION_LABELS[key] ?? key)
  if (labels.length === 0) return 'a section'
  if (labels.length === 1) return labels[0]!
  return `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`
}

/**
 * The six labels, in key order — the contract `interview_question_set` is stored against.
 *
 * ENG-485. The question generator used to carry its own hand-written copy of these strings to
 * validate the model's output against. That made FOUR lists: the keys here, the labels here, and
 * that one. Nothing compared them, and nothing could: the generator's list is what the model is
 * told to return, and this file's is what every reader looks the answer up by. A single renamed
 * label would have left the two silently disagreeing, and the visible symptom would have been an
 * onboarding gap-fill offering the wrong section's questions — not an error anyone could see.
 */
export const INTERVIEW_SECTION_LABEL_LIST: readonly string[] =
  INTERVIEW_SECTION_KEYS.map((key) => INTERVIEW_SECTION_LABELS[key]!)

/**
 * The key a stored question-set section belongs to, or null if it names none of the six.
 *
 * Matched case- and whitespace-insensitively because the label is a string the MODEL produced.
 * Anything looser than that (a prefix or fuzzy match) would let "Tone" claim `tone_style`, and a
 * wrong-but-plausible match here writes an answer into the wrong section of someone's brand voice.
 */
export function interviewSectionKeyForLabel(label: string): InterviewSectionKey | null {
  const needle = label.trim().toLowerCase()
  return (
    INTERVIEW_SECTION_KEYS.find(
      (key) => INTERVIEW_SECTION_LABELS[key]!.toLowerCase() === needle,
    ) ?? null
  )
}

/**
 * Which of the six sections a `captured_answers` blob has a real answer for.
 *
 * ONE predicate, because "filled" was written out longhand in three places — the Q&A generator's
 * completeness gate, the board's transcript row, and the receipt summary — and the gap-fill would
 * have been a fourth. A section counts as filled only when its value is a non-empty string after
 * trimming: a key present with `''` is what a partial extraction leaves behind, and reading that
 * as filled is what would let the chain start against a blank section.
 */
export function filledInterviewSections(
  capturedAnswers: Record<string, unknown> | null | undefined,
): InterviewSectionKey[] {
  const answers = capturedAnswers ?? {}
  return INTERVIEW_SECTION_KEYS.filter((key) => {
    const value = answers[key]
    return typeof value === 'string' && value.trim().length > 0
  })
}

/** The complement of {@link filledInterviewSections}. What the gap-fill has to ask about. */
export function missingInterviewSections(
  capturedAnswers: Record<string, unknown> | null | undefined,
): InterviewSectionKey[] {
  const filled = new Set<string>(filledInterviewSections(capturedAnswers))
  return INTERVIEW_SECTION_KEYS.filter((key) => !filled.has(key))
}
