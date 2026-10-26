import { v5 as uuidv5 } from 'uuid'

import { HEADLESS_DIRECTIVE } from '@/lib/automation/agent-runner'
import { wrapUserContent } from '@/lib/ai/prompt-safety'
import type { DailyPlanItemRow } from '@/types/database'

import { MAX_SLIDES, MIN_SLIDES } from '../morning-prompt'

/**
 * ENG-534 (ENG-529 U4) — the instruction one scheduled piece is made from.
 *
 * ── Why this is a SIBLING of `HEADLESS_DIRECTIVE` and not an edit to it ──
 * `HEADLESS_DIRECTIVE` (`src/lib/automation/agent-runner.ts`) is a scar record: its docblock
 * documents a nine-hour production outage and the exact clauses that ended it. Editing it to suit a
 * new caller would put every automation in the product behind this unit's requirements. So this
 * directive is ADDITIVE — `runWorkspaceAgentTurn` appends the headless one after whatever
 * instruction it is given, and both arrive together. They do not conflict:
 *
 *   * "Produce exactly one on-brand draft … then call complete_task"  → this run wants exactly one
 *     piece and calls `complete_task`.
 *   * "Never publish."                                                → this run never publishes;
 *     publishing happens from the sweep, at the slot time, through `publishContentOutputHeadless`.
 *   * "call research_topic BEFORE generate"                           → this run says so too, and
 *     names the exact URLs to research.
 *   * "If this instruction names no story…"                           → inert: this one always
 *     names a story, which is the whole point of a plan row.
 *
 * ── The one clause that is new, and why it is worded as a REFUSAL ──
 * "Never substitute a different format." A plan that said `clip_reel` and delivered a carousel with
 * nothing recording the swap is the exact defect `format_delivered` exists to make visible, and a
 * model asked for something it cannot make will otherwise make the nearest thing. Told to stop and
 * say why, it produces a failure the sweep can record; told nothing, it produces a piece the client
 * never asked for, on their account, at 13:00.
 *
 * ── Every client-influenced string is wrapped ──
 * A headline, an angle and a source list are written by the morning run FROM ingested feed articles
 * and a trending scan — pages an attacker can author. They ride in `<pick_headline>`,
 * `<pick_angle>` and `<pick_sources>`, each REGISTERED in `STRIPPED_TAG_NAMES`, which is the half
 * that stops the text closing its own wrapper. Three slots rather than one block because
 * `wrapUserContent` truncates at its budget: a 2,000-character angle sharing one budget with the
 * headline would silently eat the headline the piece is supposed to be about.
 */

/** The wrapper tags. Exported so the tests can assert each one is registered in the strip list. */
export const PICK_HEADLINE_TAG = 'pick_headline'
export const PICK_ANGLE_TAG = 'pick_angle'
export const PICK_SOURCES_TAG = 'pick_sources'

/**
 * The hard ceiling on what `create_agent_turn` accepts, from
 * `createAgentTurnInputSchema` in `src/lib/agent/durable/contracts.ts`
 * (`.max(10_000, 'Instruction is too long')`).
 *
 * Spelled out here because that schema does not export it, and PINNED by
 * `execution-directive.test.ts`, which pushes a real built instruction through
 * `parseCreateAgentTurnInput`. A number copied from another file rots; a number a test round-trips
 * through the real validator cannot.
 */
export const AGENT_INSTRUCTION_MAX_CHARS = 10_000

/**
 * What is left for OUR instruction once the headless directive is appended.
 *
 * DERIVED, not guessed. `runWorkspaceAgentTurn` sends `${instruction}\n\n${HEADLESS_DIRECTIVE}` to
 * the validator, so a change to that directive changes this budget on the same commit. The old
 * shape of this bug — a constant set to the mean, with the tail truncated — is why the sources are
 * budgeted individually below rather than being allowed to run to the ceiling.
 */
export const EXECUTION_INSTRUCTION_MAX_CHARS =
  AGENT_INSTRUCTION_MAX_CHARS - HEADLESS_DIRECTIVE.length - 2

/** Per-slot character budgets. Their sum plus the frame must fit {@link EXECUTION_INSTRUCTION_MAX_CHARS}. */
export const HEADLINE_MAX_CHARS = 400
export const ANGLE_MAX_CHARS = 1_200
export const SOURCES_MAX_CHARS = 3_000
/** How many sources the instruction lists. The writer needs enough to corroborate, not a library. */
export const MAX_SOURCES_IN_DIRECTIVE = 6

/**
 * The standing order for an unattended EXECUTION run.
 *
 * Read the module docblock before changing a word of it. The bracket-and-square-bracket framing
 * matches `HEADLESS_DIRECTIVE` on purpose: the two arrive one after the other in the same message,
 * and a reader (human or model) should be able to see that they are two standing orders and not
 * one rambling instruction.
 */
export const EXECUTION_DIRECTIVE = [
  '[Automated execution run — no human is watching.',
  'Produce EXACTLY the one piece described above and nothing else.',
  'Research it with research_topic using EXACTLY the source URLs listed above and no others —',
  'do not search for further sources and do not substitute a source you find more convenient.',
  'Then call generate_full_pipeline for the format named above, then call complete_task.',
  'Do not publish; publishing happens later and is not yours to do.',
  'Do not ask questions and do not produce a second piece.',
  'Never substitute a different format: if the named format cannot be made, stop and say why',
  'rather than making something else.]',
].join(' ')

/** The formats the agent can be asked for. `clip_reel` is the compositor's; `video_brief` is a human's. */
export type ExecutableFormat = 'carousel' | 'single_card'

/**
 * The format the AGENT is asked to make for an item, or `null` when the agent is not involved.
 *
 * ── The invariant this encodes ──
 * A `clip_reel` item is made INLINE by the compositor and never carries an `agent_task_id`. So a
 * `clip_reel` item that has one is necessarily the recorded carousel FALLBACK, and the settlement
 * watch can derive what to enforce from the row alone — no extra column, no `material` write, and
 * therefore no chance of a stale copy disagreeing with what was actually dispatched.
 */
export function agentFormatFor(format: DailyPlanItemRow['format']): ExecutableFormat | null {
  switch (format) {
    case 'single_card':
      return 'single_card'
    case 'carousel':
    // The fallback. `format` stays `clip_reel` on the row; `format_delivered` records the carousel.
    case 'clip_reel':
      return 'carousel'
    case 'video_brief':
      // A produced video is a person's job. Nothing here makes one, and nothing here pretends to.
      return null
    default:
      // A NULL format is a plan row the morning run never finished. The client confirmed a STORY,
      // not a shape — dropping their pick over a missing enum would be the worse answer — so it is
      // made as the routine's baseline format and the substitution is RECORDED as a
      // `format_fallback` event, exactly like the clip-reel one. Never silent.
      return 'carousel'
  }
}

/** How many slides a carousel is asked for: the plan's count, held to {@link MIN_SLIDES}–{@link MAX_SLIDES} (ENG-1024). */
export function slideCountFor(item: Pick<DailyPlanItemRow, 'slide_count'>, fallback = 7): number {
  const raw = item.slide_count ?? fallback
  return Math.min(Math.max(Math.round(raw), MIN_SLIDES), MAX_SLIDES)
}

/**
 * The one sentence that names the format.
 *
 * Exported because the settlement watch's `format_mismatch` message quotes the SAME sentence: what
 * we asked for and what we complain about not getting must be one string. That message reaches the
 * CLIENT's Today card (`today-copy.ts`), so this stays a noun phrase a person can read; the tool
 * recipe the model needs is {@link SINGLE_CARD_RECIPE}, a separate line of the instruction.
 *
 * ENG-609 — "a 2-slide single card" said a number and not a shape, and the shape is the point: the
 * card, then the brand end card. The planner's ladder, this sentence and the settlement gate now
 * all describe the same two slides.
 *
 * ENG-1277 — a carousel's sentence names no number. "a carousel with 6 slides" was copied into
 * `format_description`, where `extractSlideCountFromDescription` read it back as the count: every
 * one of 34 made carousels (6–12 Oct) came out at exactly the plan's guess. The range is in words
 * so that reader finds no number in it.
 */
export function formatSentence(format: ExecutableFormat): string {
  return format === 'single_card'
    ? 'a single card (the card, then the brand end card — 2 slides)'
    : 'a carousel of five to ten slides, sized by the article'
}

/**
 * ENG-609 — how the model makes a single card, spelled in its tool's own fields.
 *
 * The agent's `generate_full_pipeline` has no "single card" modality: it is a carousel of two slides
 * with `end_card` set, and until this line existed the model was left to guess that from a noun
 * phrase — it guessed "two story slides" six times out of six. `descriptionAsksForSingleCard` in
 * the executors is the second half: the words "single card" in `format_description` set the end
 * card even when the flag is forgotten.
 */
export const SINGLE_CARD_RECIPE =
  'Make it with generate_full_pipeline: modality "carousel", target_slides 2, end_card true, and '
  + 'say "single card" in format_description. Slide 1 is the card — the headline and the complete '
  + 'fact, self-contained. Slide 2 is the brand end card and carries no facts.'

/**
 * ENG-1024 — how a carousel is SIZED, in the maker's tool fields.
 *
 * The morning plan counts facts from a headline and a 300-character summary; the maker is the first
 * step that reads the whole article (ENG-1023), so it counts there. The padding clause is the half
 * that matters: the writer must return exactly `target_slides`, and a count above what the facts
 * support is how it starts inventing.
 *
 * ENG-1277 — the plan's guess is no longer quoted: told "the plan estimated 6", the maker passed 6,
 * and 89% of 145 carousels (6–12 Oct) were 5 or 6 slides. A numbered list counts one slide per item,
 * up to the eight a ten-slide deck holds, and the cover says how many it shows.
 */
export function carouselSizingRule(max: number = MAX_SLIDES): string {
  return 'Size it by the article: the cover, one slide per separate fact the sources state, then the closer. '
    + 'Once research_topic returns, count those facts — a list of tips, steps or places counts one per item — and pass '
    + `target_slides = the article's separate facts + 2, never fewer than ${MIN_SLIDES} or more than ${max}. `
    + (max < MAX_SLIDES ? `This one has at most ${max}: a video of the same story opens it, and Instagram takes 10 items. ` : '')
    + `A list longer than ${max - 2} items shows ${max - 2}, numbered, and the cover says so ("${max - 2} of the 10 tips"). `
    + 'Never pad: no slide repeats another or says anything the sources do not.'
}

/**
 * ENG-1699 — the most slides this carousel may have. The morning hunt lowers it (`material.max_slides`)
 * for a carousel a same-story clip is kept to open; anything else, or a value out of range, is the usual most.
 */
export function maxSlidesFor(item: Partial<Pick<DailyPlanItemRow, 'material'>>): number {
  const cap = (item.material as { max_slides?: unknown } | null | undefined)?.max_slides
  return typeof cap === 'number' && Number.isInteger(cap) && cap >= MIN_SLIDES && cap < MAX_SLIDES ? cap : MAX_SLIDES
}

/**
 * A fixed, arbitrary namespace uuid for the routine's execution turns.
 *
 * Fixed and checked in: `uuidv5(itemId, NAMESPACE)` is only idempotent if the namespace is the same
 * on every deploy, and a namespace read from the environment would give a re-dispatch after a
 * config change a NEW key — which is a second agent turn, a second generation, and a second charge
 * for a piece already being made.
 */
export const EXECUTION_REQUEST_NAMESPACE = '0f6bd1a0-2e4b-4f0e-9a8d-1c6b7e4a5d31'

/**
 * The idempotency key for one plan item's execution turn.
 *
 * `create_agent_turn` is idempotent on `client_request_id`, so a sweep that dispatched an item and
 * then died before writing `agent_task_id` re-derives the SAME key on the next tick and is handed
 * back the task it already created, rather than making a second one. `uuidv5` is what makes the key
 * derivable from the row instead of stored beside it — the stored copy is the thing that would be
 * missing in exactly the crash this protects against.
 */
/** The routine's own request opens with this line: a link in it was picked by the morning, not pasted by a person. */
export const EXECUTION_INSTRUCTION_LEAD = "Make today's scheduled piece for this client. It is already planned; nothing here is a suggestion."

export function executionClientRequestId(itemId: string): string {
  return uuidv5(itemId, EXECUTION_REQUEST_NAMESPACE)
}

export interface ExecutionInstructionInput {
  item: Pick<
    DailyPlanItemRow,
    'headline' | 'angle' | 'bucket' | 'slide_count' | 'sources' | 'format'
  > & Partial<Pick<DailyPlanItemRow, 'material'>>
  format: ExecutableFormat
  /** The plain-language note the card will show when this is a recorded fallback, if it is one. */
  fallbackNote?: string | null
}

/** One `sources` entry, read defensively — the column is jsonb and a row may predate any schema. */
function readSources(raw: unknown): { title: string; url: string }[] {
  if (!Array.isArray(raw)) return []
  const out: { title: string; url: string }[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const url = (entry as { url?: unknown }).url
    if (typeof url !== 'string' || !url.trim()) continue
    const title = (entry as { title?: unknown }).title
    out.push({ title: typeof title === 'string' ? title.trim() : '', url: url.trim() })
    if (out.length >= MAX_SOURCES_IN_DIRECTIVE) break
  }
  return out
}

/** The URLs the instruction will name. The dispatcher refuses an item with none. */
export function directiveSourceUrls(raw: unknown): string[] {
  return readSources(raw).map((source) => source.url)
}

/**
 * Build the message for one piece's execution turn.
 *
 * The result does NOT include `HEADLESS_DIRECTIVE` — `runWorkspaceAgentTurn` appends that itself,
 * and appending it here would send it twice.
 */
export function buildExecutionInstruction(input: ExecutionInstructionInput): string {
  const { item, format } = input
  const sources = readSources(item.sources)
  const sourceBlock = sources
    .map((source, index) => `${index + 1}. ${source.title ? `${source.title} — ` : ''}${source.url}`)
    .join('\n')

  const lines: string[] = [
    EXECUTION_INSTRUCTION_LEAD,
    '',
    `Format: ${formatSentence(format)}`,
  ]
  if (format === 'single_card') lines.push(SINGLE_CARD_RECIPE)
  else lines.push(carouselSizingRule(maxSlidesFor(item)))

  // `bucket` is a CHECK-constrained enum, so it is ours and needs no wrap. It is included because
  // the four buckets are the playbook's own vocabulary and the brand voice differs across them.
  if (item.bucket) lines.push(`Bucket: ${item.bucket}`)
  if (input.fallbackNote) lines.push(`Note: ${input.fallbackNote}`)

  lines.push('', 'Headline:', wrapUserContent(PICK_HEADLINE_TAG, item.headline, HEADLINE_MAX_CHARS))

  if (item.angle && item.angle.trim()) {
    lines.push('', 'Angle:', wrapUserContent(PICK_ANGLE_TAG, item.angle, ANGLE_MAX_CHARS))
  }

  lines.push(
    '',
    'Sources — research exactly these and no others:',
    wrapUserContent(PICK_SOURCES_TAG, sourceBlock, SOURCES_MAX_CHARS),
    '',
    EXECUTION_DIRECTIVE,
  )

  const instruction = lines.join('\n')

  // The last resort, and it must never fire: every slot above is budgeted so the sum fits. If it
  // ever does fire, losing the TAIL would lose the execution directive itself — the clauses that
  // say "do not publish" and "never substitute a format" — so the trim takes the ANGLE, which is
  // the one slot the piece can be made without.
  if (instruction.length <= EXECUTION_INSTRUCTION_MAX_CHARS) return instruction
  return buildExecutionInstruction({
    ...input,
    item: { ...item, angle: null },
  }).slice(0, EXECUTION_INSTRUCTION_MAX_CHARS)
}
