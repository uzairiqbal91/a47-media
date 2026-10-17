/**
 * ENG-1359 — the per-automation "Evergreen beat" switch (Andre, 16 Oct: option 1).
 *
 * A scheduled run with no time words is held to the news week, strictly (ENG-991: an old press
 * release was once written up as the day's news). That is right for a news brief and wrong for an
 * evergreen one: the Saqib workspace's "one prompt pattern from a published, dated source" ended
 * "nothing new today" on five of six mornings. Guessing which instructions are evergreen from their
 * words was tried and rejected (draft PR #1795): any news brief worded the "wrong" way would have
 * lost the ENG-991 protection. So a person decides, per automation, and only then:
 *
 * - research may use DATED sources from the past year ({@link EVERGREEN_BEAT_WINDOW_DAYS}, still a
 *   strict window, still news posture so an undated page cannot pass);
 * - the run's message carries {@link EVERGREEN_BEAT_NOTE}, which the agent AND the writers read (it
 *   is plain text, not an `[Automated run —` block, so the operator brief keeps it): the piece is
 *   background or an explainer, never today's news.
 *
 * Off (the default, and every automation saved before this) changes nothing.
 */

/** Stored on `automations.selection_criteria`. Only `true` turns it on. */
export const EVERGREEN_BEAT_KEY = 'evergreen_beat'

export const EVERGREEN_BEAT_WINDOW_DAYS = 365

/**
 * The note's opening words: how the turn knows the switch was on (`marksEvergreenBeat`) and what is
 * stripped from the chat bubble and from the operator's own time words. Keep it stable; the wording
 * after it may change freely.
 */
export const EVERGREEN_BEAT_MARKER = 'Evergreen beat (set on this automation):'

/**
 * Appended to the operator's instruction on every run of an evergreen automation, for the agent and
 * the writers (the operator brief keeps it). It avoids the words the background guard and the
 * recency reader key on ("background", "history", "today"), so it changes nothing but the framing.
 */
export const EVERGREEN_BEAT_NOTE =
  `${EVERGREEN_BEAT_MARKER} not daily news. Dated sources from the past year may be used. Write the`
  + ' piece as an explainer: never present it as current news, never call it new or just out, and say'
  + ' when each source was published.'

/** The note as one line, from the marker to the end of its line. */
const NOTE_LINE = /(?:\r?\n){0,2}Evergreen beat \(set on this automation\):[^\n]*/g

export function isEvergreenBeat(selectionCriteria: unknown): boolean {
  return Boolean(
    selectionCriteria
    && typeof selectionCriteria === 'object'
    && (selectionCriteria as Record<string, unknown>)[EVERGREEN_BEAT_KEY] === true,
  )
}

export function withEvergreenBeatNote(instruction: string): string {
  return `${instruction}\n\n${EVERGREEN_BEAT_NOTE}`
}

/**
 * The message without the note, for reading the OPERATOR's own time words: the note is ours, and its
 * "past year" must not read as a window the operator asked for.
 */
export function withoutEvergreenBeatNote(message: string): string {
  return (message ?? '').replace(NOTE_LINE, '')
}

/** Did this run's message come from an automation with the switch on? */
export function marksEvergreenBeat(message: string): boolean {
  return (message ?? '').includes(EVERGREEN_BEAT_MARKER)
}

/**
 * The window an evergreen run researches under: a year, but only for a scheduled run, only when the
 * instruction set no window of its own (its time words still rule), only when it pins no links (a
 * pinned story's corroboration keeps its own rules), and never in place of "no window at all".
 */
export function evergreenBeatWindowDays(input: {
  unattended: boolean
  evergreenBeat: boolean | undefined
  timeWordsPresent: boolean
  pinsLinks: boolean
  resolvedDays: number | null
}): number | null {
  if (!input.unattended || input.evergreenBeat !== true || input.timeWordsPresent || input.pinsLinks || input.resolvedDays === null) {
    return input.resolvedDays
  }
  return Math.max(input.resolvedDays, EVERGREEN_BEAT_WINDOW_DAYS)
}
