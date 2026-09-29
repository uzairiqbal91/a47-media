import type { SupabaseClient } from '@supabase/supabase-js'
import { wrapDocumentContent } from '@/lib/ai/prompt-safety'
import { INTERVIEW_TRANSCRIPT_PREFIX } from '@/lib/agent/clarifying-questions'
import { stripHeadlessOperatorBlock } from '@/lib/automation/client-visible-instruction'
import { INTENT_BOUNDS } from '@/lib/content/format-intent'

/**
 * ENG-890 (RC2) — the operator's own words, carried to the writers verbatim.
 *
 * The angle, storyboard and slide writers only ever saw the chat agent's PARAPHRASE of a request
 * (`format_intent.description` / `.instructions`), and the angle step saw not even that. On prod
 * that lost Stephanie's pasted draft and her "not a news story" (Aurum n=27, rewritten as an IPO
 * proceeds explainer), Asad's "keep copy exactly as written" (n=7), and n=28's Monday-morning hook.
 *
 * Two parts, stamped once at prepare onto `runs.metadata.generation_context`:
 * - `operatorBrief` GOVERNS the piece: every message the operator sent since the last piece was made
 *   in this conversation — the request, its clarifying Q&A and the confirmation ("yes go ahead")
 *   (review round 3, finding 12) — and their answers to the agent's clarifying questions.
 * - `operatorContext` is the last few messages before that — CONTEXT ONLY, never the subject. It is
 *   there for "Retry the carousel" (n=27), whose draft was pasted before the first attempt; it must
 *   not let an earlier piece's subject (turn 1's Oiltek IPO) leak into this one (turn 2's cricket card).
 * Automations and the morning editorial run the same agent turn, so their instruction text (minus
 * the standing "[Automated run — …]" orders) is their brief, and the morning plan's confirmed
 * headline is lifted out of its `<pick_headline>` slot as `plannedHeadline`.
 */

export const OPERATOR_BRIEF_MAX_CHARS = 6_000
/** The earlier-conversation context's own budget: it never eats the governing brief's. */
export const OPERATOR_CONTEXT_MAX_CHARS = 3_000
export const PLANNED_HEADLINE_MAX_CHARS = 400
/** How many earlier turns of the conversation may ride along, newest first, while they fit. */
export const OPERATOR_BRIEF_EARLIER_MESSAGES = 4
/** Registered in `STRIPPED_TAG_NAMES`: none of these can close its own wrapper. */
export const OPERATOR_BRIEF_TAG = 'operator_brief'
export const OPERATOR_CONTEXT_TAG = 'operator_context'
export const OPERATOR_COPY_TAG = 'operator_copy'

export interface OperatorBriefParts {
  /** The message that started this turn (`agent_tasks.input.message`). */
  message: string
  /**
   * Review round 3, finding 12 — the operator's EARLIER messages of this same request: every turn since
   * the last piece was made in the conversation, OLDEST first (the request before "yes go ahead").
   */
  requestMessages?: readonly string[]
  /** The operator's answers to the request's clarifying questions, as the transcript records them. */
  clarifyingAnswers?: readonly string[]
}

const clean = (value: string): string => stripHeadlessOperatorBlock(value.replace(/\r\n?/g, '\n')).trim()

/**
 * Review round 2, finding 2 — the morning plan's `pick_headline` / `pick_angle` / `pick_sources`
 * slots are feed-derived DATA (`buildExecutionInstruction` wraps them for that reason). They never
 * enter the governing brief: the slot and the label line in front of it are removed, and what is
 * left of a morning instruction is its own text (the format, the bucket). The plan's headline still
 * reaches the writers, wrapped as data, through `plannedHeadline`.
 */
const PICK_SLOT = /(?:^|\n)[^\n<]*\n?\s*<(pick_headline|pick_angle|pick_sources)>[\s\S]*?<\/\1>/g
const PICK_TAG = /<\/?pick_(?:headline|angle|sources)[^>]*>/gi

function withoutPickSlots(message: string): string {
  return message.replace(PICK_SLOT, '').replace(PICK_TAG, '').replace(/\n{3,}/g, '\n\n')
}

function bounded(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars - 1).trimEnd()}…`
}

/**
 * The governing brief — the request's messages (the earlier ones since the last piece, then this
 * turn's) and the clarifying answers — bounded at {@link OPERATOR_BRIEF_MAX_CHARS}. This turn's
 * message and the answers are kept whole first; the earlier messages share what is left, the newest
 * kept first and one over the room cut to fit. Null when the operator said nothing.
 */
export function composeOperatorBrief(parts: OperatorBriefParts): string | null {
  const message = clean(withoutPickSlots(parts.message ?? ''))
  const answers = (parts.clarifyingAnswers ?? []).map(clean).filter(Boolean)
  const answersSection = answers.length > 0 ? `Their answers to the agent's clarifying questions:\n${answers.join('\n')}` : ''
  const earlier = (parts.requestMessages ?? []).map((raw) => clean(withoutPickSlots(raw))).filter(Boolean)
  let room = OPERATOR_BRIEF_MAX_CHARS - message.length - answersSection.length - 200
  const keptEarlier: string[] = []
  for (const text of [...earlier].reverse()) {
    if (room < 80) break
    const entry = bounded(text, room)
    keptEarlier.unshift(entry)
    room -= entry.length + 2
  }
  const messages = [...keptEarlier, ...(message ? [message] : [])]
  const sections: string[] = []
  if (messages.length === 1) sections.push(`The operator's request:\n${messages[0]}`)
  if (messages.length > 1) {
    sections.push(`The operator's request, over their messages since the last piece (oldest first; the last is this turn):\n${messages.join('\n\n')}`)
  }
  if (answersSection) sections.push(answersSection)
  return bounded(sections.join('\n\n'), OPERATOR_BRIEF_MAX_CHARS).trim() || null
}

/**
 * The earlier turns as context, from `earlierMessages` NEWEST FIRST: newest kept first while they fit
 * {@link OPERATOR_CONTEXT_MAX_CHARS}, shown oldest first. Null when there are none.
 */
export function composeOperatorContext(earlierMessages: readonly string[]): string | null {
  let room = OPERATOR_CONTEXT_MAX_CHARS
  const kept: string[] = []
  for (const raw of earlierMessages.slice(0, OPERATOR_BRIEF_EARLIER_MESSAGES)) {
    const text = clean(withoutPickSlots(raw))
    if (!text) continue
    // Review round 2, finding 10 — a message over what is left is cut to fit (its start kept: n=27's
    // 4.5k pasted draft opens with the ask and the copy), and older ones still get their turn.
    if (room < 80) break
    const entry = bounded(`- ${text}`, room - 1)
    kept.unshift(entry)
    room -= entry.length + 1
  }
  return kept.length > 0 ? kept.join('\n') : null
}

/**
 * The headline the morning plan confirmed, from the execution instruction's `<pick_headline>` slot
 * (`buildExecutionInstruction`). Null for every other message.
 */
export function extractPlannedHeadline(message: string): string | null {
  const match = /<pick_headline>\s*([\s\S]*?)\s*<\/pick_headline>/i.exec(message ?? '')
  const headline = match?.[1]?.replace(/\s+/g, ' ').trim() ?? ''
  return headline ? headline.slice(0, PLANNED_HEADLINE_MAX_CHARS) : null
}

/**
 * The brief, its context and the planned headline off `runs.metadata`, clamped on read like
 * `readFormatIntent`: the metadata is server-managed today, but a second check on a prompt-reaching
 * value is cheap.
 */
export function readOperatorBrief(metadata: unknown): { brief?: string; context?: string; plannedHeadline?: string } {
  const record = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown>
    : {}
  const generation = record.generation_context && typeof record.generation_context === 'object' && !Array.isArray(record.generation_context)
    ? record.generation_context as Record<string, unknown>
    : {}
  const text = (value: unknown, maxChars: number) => typeof value === 'string'
    ? value.replace(/\r\n?/g, '\n').trim().slice(0, maxChars).trim()
    : ''
  const brief = text(generation.operatorBrief, OPERATOR_BRIEF_MAX_CHARS)
  const context = text(generation.operatorContext, OPERATOR_CONTEXT_MAX_CHARS)
  const plannedHeadline = typeof generation.plannedHeadline === 'string'
    ? generation.plannedHeadline.replace(/\s+/g, ' ').trim().slice(0, PLANNED_HEADLINE_MAX_CHARS)
    : ''
  return {
    ...(brief ? { brief } : {}),
    ...(context ? { context } : {}),
    ...(plannedHeadline ? { plannedHeadline } : {}),
  }
}

/**
 * The block the angle, storyboard and carousel writers read ABOVE the article: the governing brief,
 * the operator's own copy (the piece is built from it; the research only checks its facts), and —
 * clearly apart — the earlier conversation as context only. Empty when there is none of them.
 */
export function operatorBriefPromptBlock(input: {
  brief?: string | null
  context?: string | null
  operatorCopy?: string | null
  /**
   * Review round 2, finding 9 — the piece being made (the run's `format_intent`): one turn can ask
   * for several, and the brief then describes all of them.
   */
  piece?: { description?: string; instructions?: string } | null
}): string {
  const brief = input.brief?.trim().slice(0, OPERATOR_BRIEF_MAX_CHARS) ?? ''
  const context = input.context?.trim().slice(0, OPERATOR_CONTEXT_MAX_CHARS) ?? ''
  const operatorCopy = input.operatorCopy?.trim().slice(0, INTENT_BOUNDS.operatorCopyMaxChars) ?? ''
  const blocks: string[] = []
  const pieceDescription = input.piece?.description?.replace(/\s+/g, ' ').trim().slice(0, INTENT_BOUNDS.descriptionMaxChars) ?? ''
  if (brief) {
    blocks.push(`## OPERATOR BRIEF (verbatim — this governs the piece)
The operator's own words for this request. They decide the subject, the angle, the structure and the examples; where the article, the angle menu, the storyboard or the creator lens's defaults point somewhere else, follow this brief. Facts still come only from the article. Standing orders to an automated run are not part of it.
The request may describe more than one piece. THIS piece is the one its format description says${pieceDescription ? ` ("${pieceDescription.replace(/"/g, "'")}")` : ''}: use only the parts of the brief about it, and ignore what the brief asks for any other piece.
${wrapDocumentContent(OPERATOR_BRIEF_TAG, brief, OPERATOR_BRIEF_MAX_CHARS)}`)
  }
  if (operatorCopy) {
    blocks.push(`## OPERATOR'S OWN COPY (build the piece from this)
The operator wrote this draft. Build the piece from it: keep its story, its order, its examples and its wording — word for word when the operator asked for their copy exactly as written. Use the research article ONLY to check facts, and add no angle of your own. Never drop or rewrite one of their lines because the article does not mention it; a line the article contradicts is kept for the operator's reviewer to decide.
${wrapDocumentContent(OPERATOR_COPY_TAG, operatorCopy, INTENT_BOUNDS.operatorCopyMaxChars)}`)
  }
  if (context) {
    blocks.push(`## EARLIER IN THIS CONVERSATION (context only — not the subject)
Messages the operator sent before this request. Use one ONLY where the brief above refers back to it ("retry", "the same", "that draft", "use my copy"); never let an earlier message change the subject, format or angle the brief asks for.
${wrapDocumentContent(OPERATOR_CONTEXT_TAG, context, OPERATOR_CONTEXT_MAX_CHARS)}`)
  }
  return blocks.length > 0 ? `${blocks.join('\n\n')}\n` : ''
}

/**
 * Load this turn's brief. FAIL-SOFT: a read that fails costs the brief, never the run — generation
 * then works from the chat agent's paraphrase exactly as it did before this existed.
 *
 * Review round 3, finding 12 — the request can span turns: "make a carousel … open with the
 * Monday-morning hook", the agent asks to confirm, "yes go ahead". Every operator message since the
 * last piece was made in this conversation (the newest earlier run) governs; the ones before it are
 * context. When that cannot be read, this turn alone governs, as before.
 * Review round 3, finding 15 — after the turn's own row, its reads run in parallel; only a request
 * that spans turns costs one more read (the earlier turns' clarifying answers).
 */
export async function loadOperatorBrief(
  client: SupabaseClient,
  input: { taskId: string; workspaceId?: string | null; conversationId?: string | null },
): Promise<{ brief: string | null; context: string | null; plannedHeadline: string | null }> {
  const none = { brief: null, context: null, plannedHeadline: null }
  try {
    let taskQuery = client.from('agent_tasks').select('input, created_at').eq('id', input.taskId)
    if (input.workspaceId) taskQuery = taskQuery.eq('workspace_id', input.workspaceId)
    const { data: task, error } = await taskQuery.maybeSingle()
    if (error || !task) return none
    const row = task as { input?: { message?: unknown } | null; created_at?: string | null }
    const message = typeof row.input?.message === 'string' ? row.input.message : ''
    const createdAt = row.created_at
    const inConversation = Boolean(input.conversationId && createdAt)

    // The operator's answers to the clarifying questions asked in these turns. A bonus on top of the
    // messages: losing them is not losing the brief.
    const answersFor = async (taskIds: readonly string[]): Promise<string[]> => {
      if (taskIds.length === 0) return []
      try {
        const { data: rows } = await client
          .from('agent_messages')
          .select('content')
          .in('task_id', [...taskIds])
          .eq('message_type', 'structured_choice')
          .order('created_at', { ascending: true })
          .limit(6)
        return ((rows ?? []) as Array<{ content?: unknown }>)
          .map((entry) => (typeof entry.content === 'string' ? entry.content : ''))
          .filter((content) => content.startsWith(INTERVIEW_TRANSCRIPT_PREFIX))
          .map((content) => content.slice(INTERVIEW_TRANSCRIPT_PREFIX.length).trim())
      } catch {
        return []
      }
    }

    const [earlierTasks, lastPieceAt, turnAnswers] = await Promise.all([
      // The earlier turns, newest first: this request's own, then context.
      (async (): Promise<Array<{ id: string; message: string; createdAt: string }>> => {
        if (!inConversation) return []
        try {
          let earlierQuery = client
            .from('agent_tasks')
            .select('id, input, created_at')
            .eq('conversation_id', input.conversationId!)
          if (input.workspaceId) earlierQuery = earlierQuery.eq('workspace_id', input.workspaceId)
          const { data: rows } = await earlierQuery
            .lt('created_at', createdAt!)
            .order('created_at', { ascending: false })
            .limit(OPERATOR_BRIEF_EARLIER_MESSAGES * 2)
          return ((rows ?? []) as Array<{ id?: unknown; input?: { message?: unknown } | null; created_at?: unknown }>)
            .filter((entry) => typeof entry.input?.message === 'string' && typeof entry.created_at === 'string')
            .map((entry) => ({ id: String(entry.id ?? ''), message: entry.input!.message as string, createdAt: entry.created_at as string }))
        } catch {
          return [] // Context, not the request.
        }
      })(),
      // When the last piece in this conversation was made: undefined when that cannot be read.
      (async (): Promise<string | null | undefined> => {
        if (!inConversation) return undefined
        try {
          let runsQuery = client.from('runs').select('created_at').eq('conversation_id', input.conversationId!)
          if (input.workspaceId) runsQuery = runsQuery.eq('client_workspace_id', input.workspaceId)
          const { data: rows, error: runsError } = await runsQuery
            .lt('created_at', createdAt!)
            .order('created_at', { ascending: false })
            .limit(1)
          if (runsError) return undefined
          const last = ((rows ?? []) as Array<{ created_at?: unknown }>)[0]?.created_at
          return typeof last === 'string' ? last : null
        } catch {
          return undefined
        }
      })(),
      answersFor([input.taskId]),
    ])

    // The request's own earlier turns: after the last piece (all of them when none was made yet).
    // Unknown → none, and every earlier turn is context, exactly as before.
    const isRequestTurn = (entry: { createdAt: string }) =>
      lastPieceAt !== undefined && (lastPieceAt === null || Date.parse(entry.createdAt) > Date.parse(lastPieceAt))
    const requestTurns = earlierTasks.filter(isRequestTurn)
    const contextTurns = earlierTasks.filter((entry) => !isRequestTurn(entry)).slice(0, OPERATOR_BRIEF_EARLIER_MESSAGES)

    const earlierAnswers = await answersFor(requestTurns.map((entry) => entry.id).filter(Boolean))
    const clarifyingAnswers = [...earlierAnswers, ...turnAnswers].slice(0, 6)

    return {
      brief: composeOperatorBrief({
        message,
        requestMessages: [...requestTurns].reverse().map((entry) => entry.message),
        clarifyingAnswers,
      }),
      context: composeOperatorContext(contextTurns.map((entry) => entry.message)),
      plannedHeadline: extractPlannedHeadline(message),
    }
  } catch (error) {
    console.warn('[operator-brief] not loaded; the writers get the paraphrase only:', error instanceof Error ? error.message : String(error))
    return none
  }
}
