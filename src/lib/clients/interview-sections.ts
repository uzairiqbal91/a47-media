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
