import { QUOTED_SPAN } from '@/lib/ai/recency-window'

/**
 * ENG-1004 — did the operator's OWN message ask to be asked questions before anything is made?
 *
 * Read from the raw message at turn start, like `asksForOlderCoverage`, because the system prompt's
 * "when the request is clear enough to act on, act" outweighed the operator's ask on production
 * (A47 News, 1 Oct, piece 3799dd8d: "Before you begin, ask me as many clarifying questions as you
 * need" — the agent made the deck, then apologised). The answer arms a turn guard that holds every
 * piece-making tool until `ask_operator` has been answered.
 *
 * Deliberately NARROW. A false positive makes the agent stop and ask someone who did not want to be
 * asked; so a mention of questions alone ("feel free to ask", "a carousel that asks readers three
 * questions") never counts. It must be an ask aimed at the operator ("ask me/us", "interview me")
 * and ordered before the work ("first", "before you start", "then make…").
 *
 * Not read: quoted text (the operator's copy, not an instruction to us), and a phrase negated in the
 * words just before it ("don't ask me questions first, just make it").
 */
const BEFORE_THE_WORK =
  'before (?:you |we |i )?(?:begin|beginning|start|starting|make|making|write|writing|draft|drafting|create|creating|'
  + 'generate|generating|produce|producing|build|building|do it|do this|do anything|doing anything|go ahead|'
  + 'get started|getting started|proceed|proceeding|dive in|jump in|work on it|anything)'

/** "then make…" orders the work after the questions; a bare "then" ("…, then reveal the answers") does not. */
const THEN_THE_WORK = 'then (?:you )?(?:make|write|draft|create|generate|produce|build|start|begin|do|turn|put|go)'

/** Where an instruction to us starts: the head of a clause, or after "please" / "can you". */
const INSTRUCTION_HEAD =
  "(?:^|[.!?\\n,;:]\\s*|\\b(?:please|can you|could you|would you|will you|i want you to|i'd like you to) )"

/** Words that make "ask … questions" an ask aimed at the operator, not a sentence about questions. */
const ASKED_OF_US = '(?:me|us|any|some|a few|a couple of|your|clarifying|follow-?up|\\d+)'

const QUESTIONS_FIRST_PATTERNS: readonly RegExp[] = [
  // "ask me (a few / clarifying) questions first", "ask me some questions, then make…",
  // "ask us questions before you start".
  new RegExp(
    `\\bask (?:me|us)\\b[^.!?\\n]{0,60}?\\bquestions?\\b[^.!?\\n]{0,40}?`
    + `(?:\\b(?:first|beforehand|up ?front)\\b(?![- ]?(?:slide|line|draft|page|card|post|paragraph|sentence))`
    + `|\\b${THEN_THE_WORK}\\b|\\b${BEFORE_THE_WORK}\\b)`,
    'i',
  ),
  // "ask questions first", "ask any clarifying questions before you start" (no "me") — only as an
  // instruction, at the head of its clause or after "please"/"can you", never "why voters ask
  // questions first".
  new RegExp(
    `${INSTRUCTION_HEAD}ask (?:questions? (?:first|beforehand|up ?front)\\b(?![- ]?(?:slide|line|draft|page|card|post))`
    + `|(?:${ASKED_OF_US} )+(?:(?:clarifying|follow-?up) )?questions? `
    + `(?:first\\b(?![- ]?(?:slide|line|draft|page|card|post))|beforehand\\b|up ?front\\b|${BEFORE_THE_WORK}\\b))`,
    'i',
  ),
  // "Before you begin, ask me as many clarifying questions as you need" (the production case),
  // "before you start, ask me…", "before making it, ask any questions you have".
  new RegExp(`\\b${BEFORE_THE_WORK}\\b[^.!?\\n]{0,40}?\\bask (?:me|us|${ASKED_OF_US}[^.!?\\n]{0,30}?\\bquestions?)\\b`, 'i'),
  // "first, ask me…", "start by asking me…".
  /\b(?:first(?:ly)?|to start|to begin),? ask (?:me|us)\b/i,
  /\bstart by asking (?:me|us)\b/i,
  // "interview me first", "interview me, then write it up", "Please interview me." — an instruction
  // at the head of its clause, or one ordered before the work; never "how AI will interview us".
  new RegExp(
    `${INSTRUCTION_HEAD}interview (?:me|us)\\b`
    + `|\\binterview (?:me|us)\\b[^.!?\\n]{0,30}?\\b(?:first|beforehand|${THEN_THE_WORK}|${BEFORE_THE_WORK})\\b`,
    'i',
  ),
]

/** "Don't make anything until you've asked me" — the negation IS the request, so it is not checked. */
const UNTIL_YOU_ASK =
  /\b(?:don'?t|don’t|do not) (?:make|start|write|create|generate|produce|begin|draft|do)\b[^.!?\n]{0,40}?\b(?:until|before) (?:you(?:'ve|’ve| have)? )?ask(?:ed|ing)? (?:me|us)\b/i

/**
 * A negation in the few words just before the phrase: "don't ask me questions first", "no need to
 * ask me…", "you do not need to interview me", "I'd rather you didn't ask me…". Only the nearest
 * words of the same clause, and a bare "not" only as "not need/have/bother", so "I'm not sure so ask
 * me questions first" still counts.
 */
const NEGATED_JUST_BEFORE = new RegExp(
  "\\b(?:(?:do|did|would|should|could)(?:n'?t|n’t| not)|dont|never|no need to|needn'?t|need not|without)"
  + "\\s+(?:(?!(?:so|and|but|then|because)\\b)[\\w’']+\\s+){0,4}$"
  + "|\\bnot\\s+(?:really\\s+)?(?:need|have|bother)\\w*\\s+(?:[\\w’']+\\s+){0,2}$",
  'i',
)

function negatedJustBefore(text: string, matchIndex: number): boolean {
  const before = text.slice(Math.max(0, matchIndex - 40), matchIndex)
  // The interview pattern may start on the clause break itself; the words before it are what count.
  return NEGATED_JUST_BEFORE.test(before)
}

/** The interview pattern can match from the punctuation before it; skip that to the phrase. */
function leadingBreak(matched: string): number {
  return matched.length - matched.replace(/^[.!?\n,;:]\s*/, '').length
}

export function asksForQuestionsFirst(message: string): boolean {
  const text = (message ?? '').replace(QUOTED_SPAN, ' ')
  if (UNTIL_YOU_ASK.test(text)) return true
  return QUESTIONS_FIRST_PATTERNS.some((pattern) =>
    [...text.matchAll(new RegExp(pattern.source, 'gi'))]
      .some((match) => !negatedJustBefore(text, (match.index ?? 0) + leadingBreak(match[0]))))
}
