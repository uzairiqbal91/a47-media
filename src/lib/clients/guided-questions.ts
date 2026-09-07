import type { SupabaseClient } from '@supabase/supabase-js'
import { callOpenRouter, parseAIResponse, wrapDocumentContent, wrapUserContent } from '@/lib/ai'
import {
  GUIDED_COMPOSE_SYSTEM_PROMPT,
  GUIDED_QUESTIONS_SYSTEM_PROMPT,
  GUIDED_SURFACE_BRIEFS,
} from '@/lib/ai/guided-question-prompts'
import {
  clarifyingQuestionSetSchema,
  MAX_CLARIFYING_OPTIONS,
  MAX_CLARIFYING_OPTION_CHARS,
  MAX_CLARIFYING_QUESTION_CHARS,
  MAX_CLARIFYING_QUESTIONS,
  MIN_CLARIFYING_OPTIONS,
  type ClarifyingAnswer,
  type ClarifyingQuestion,
} from '@/lib/agent/clarifying-questions'
import { getCurrentInterview } from './interview-persistence'
import { getCurrentLensVersion, getMasterLensMarkdown } from './lens-persistence'
import {
  INTERVIEW_SECTION_LABELS,
  interviewSectionKeyForLabel,
  type InterviewSectionKey,
} from './interview-sections'

/**
 * ENG-485 — the question-writer behind the form surfaces.
 *
 * ENG-478 gave chat clickable answers by pausing a durable task mid-run. The automation dialog and
 * the onboarding interview screen are plain forms with no task to pause, so they ask this instead:
 * stateless, writes nothing, one round trip per step. Modelled on `transcript-extractor.ts`, which
 * is the same shape already in production — `callOpenRouter` + `parseAIResponse` + `wrapUserContent`.
 *
 * ─── ONE failure value, and that is the whole design ───
 *
 * `transcript-extractor` returns four distinct failures and its route maps two of them to 500.
 * That is right there: the AM explicitly asked for an extraction, and an extraction that silently
 * produced nothing would be worse than an error. It is WRONG here. Nobody asked for a question —
 * the question is an offer — so every way this can fail has exactly one correct handling: show the
 * plain form and say nothing. A discriminated failure union would invite a caller to treat one arm
 * differently, and the first time one does, a suggestion engine being down takes out someone's
 * ability to create an automation. So: `unavailable`, with a reason that exists for the server log
 * and never reaches the browser.
 *
 * Composition does NOT get the same treatment (see {@link composeGuidedAnswer}). By then the
 * operator has answered questions, and dropping their answers on the floor is not a graceful
 * degradation — it is losing work they did.
 *
 * ─── Privacy ───
 *
 * Answers moving through here describe a real client's brand, and on the onboarding surface they
 * are a person's account of a phone call. The transcript path carries an explicit "never log the
 * transcript" rule and this inherits it: nothing below ever logs a question, an option, an answer,
 * or any slice of the brand documents. Logs carry ids and failure shapes only.
 */

export const GUIDED_QUESTION_SURFACES = [
  'automation_instruction',
  'interview_section',
] as const

export type GuidedQuestionSurface = (typeof GUIDED_QUESTION_SURFACES)[number]

export function isGuidedQuestionSurface(value: unknown): value is GuidedQuestionSurface {
  return (
    typeof value === 'string'
    && (GUIDED_QUESTION_SURFACES as readonly string[]).includes(value)
  )
}

const QUESTION_MAX_TOKENS = 1_024
const QUESTION_TEMPERATURE = 0.4
const COMPOSE_MAX_TOKENS = 1_024
const COMPOSE_TEMPERATURE = 0.4

/**
 * Below the route's `maxDuration = 60`, deliberately.
 *
 * `callOpenRouter` defaults to 180s. A slow model would therefore have been killed by the platform
 * at 60s instead of returning — which turns a recoverable "no questions this time, here is the
 * plain form" into a dead request the browser waits out. Timing out on our own terms is what lets
 * the fallback actually run.
 */
const MODEL_TIMEOUT_MS = 30_000

/**
 * How much of the client's brand documents the model is shown.
 *
 * Deliberately a slice, not the whole thing. The voice guide runs to thousands of words and the
 * writer reads all of it — but this is choosing between three phrasings of "what should this cover",
 * and the opening of the guide is where the client's subject and register are stated. Sending the
 * whole document would make a dialog that has to open in under two seconds wait on a long prompt,
 * for suggestions no better than these.
 */
const BRAND_CONTEXT_MAX_CHARS = 2_000

/** Backstop for the prompt-safety wrap. The slices above are already far under this. */
const WRAPPED_MAX_CHARS = 40_000

export type GuidedQuestionsResult =
  | { status: 'ok'; questions: ClarifyingQuestion[] }
  /** Every failure. `reason` is for the server log — it must never be shown to the operator. */
  | { status: 'unavailable'; reason: string }

export interface GuidedQuestionsParams {
  workspaceId: string
  surface: GuidedQuestionSurface
  /** Required for `interview_section`; ignored otherwise. */
  sectionKey?: InterviewSectionKey | null
}

export async function generateGuidedQuestions(
  client: SupabaseClient,
  params: GuidedQuestionsParams,
): Promise<GuidedQuestionsResult> {
  let context: string
  try {
    const built = await buildSurfaceContext(client, params)
    if (!built.ok) return { status: 'unavailable', reason: built.reason }
    context = built.context
  } catch (err) {
    return { status: 'unavailable', reason: `context read failed: ${(err as Error).message}` }
  }

  const brief = GUIDED_SURFACE_BRIEFS[params.surface]
  const userPrompt = [
    `TASK: ${brief.goal}`,
    '',
    context,
    '',
    `Return between 1 and ${MAX_CLARIFYING_QUESTIONS} questions — ${MAX_CLARIFYING_QUESTIONS} `
    + 'unless fewer genuinely covers it. Each carries '
    + `${MIN_CLARIFYING_OPTIONS}-${MAX_CLARIFYING_OPTIONS} options. A question is at most `
    + `${MAX_CLARIFYING_QUESTION_CHARS} characters and an option at most `
    + `${MAX_CLARIFYING_OPTION_CHARS} — they are one line each in a narrow column.`,
    'JSON only.',
  ].join('\n')

  let aiOutput: string
  try {
    aiOutput = await callOpenRouter(GUIDED_QUESTIONS_SYSTEM_PROMPT, userPrompt, {
      maxTokens: QUESTION_MAX_TOKENS,
      temperature: QUESTION_TEMPERATURE,
      timeout: MODEL_TIMEOUT_MS,
      tag: 'onboarding.guided-questions',
    })
  } catch (err) {
    return { status: 'unavailable', reason: `ai error: ${(err as Error).message}` }
  }

  const parsed = parseAIResponse<{ questions?: unknown }>(aiOutput)
  if (!parsed || !Array.isArray(parsed.questions)) {
    return { status: 'unavailable', reason: 'ai output had no questions array' }
  }

  /**
   * The SAME schema the chat tool validates against, caps and all.
   *
   * Not a second parser written to the same numbers — that is how the two surfaces end up
   * accepting different things and the shared component renders a five-option question in a
   * four-option layout. The schema's transforms (trim, drop blanks, de-duplicate) run here too,
   * which is why a model that repeats an option in different casing still produces a usable set
   * rather than a rejection.
   */
  const validated = clarifyingQuestionSetSchema.safeParse(parsed.questions)
  if (!validated.success) {
    return { status: 'unavailable', reason: `ai output failed the shared question schema` }
  }

  return { status: 'ok', questions: validated.data }
}

export interface ComposeGuidedAnswerParams extends GuidedQuestionsParams {
  questions: readonly ClarifyingQuestion[]
  answers: readonly ClarifyingAnswer[]
}

export interface ComposeGuidedAnswerResult {
  /** Always usable, possibly empty when every question was skipped. */
  text: string
  /** `fallback` means the model did not produce it — the operator's answers were joined instead. */
  source: 'model' | 'fallback'
}

/**
 * Turn the answers into the one string the questions were standing in for.
 *
 * Unlike {@link generateGuidedQuestions} this has NO unavailable arm. The operator has already
 * spent the friction; handing back nothing would be the ENG-485 acceptance criterion "closing the
 * page mid-flow loses nothing that was already answered" broken by the happy path itself. So every
 * failure lands on {@link joinAnswers}, which is worse prose and exactly as much information — and
 * it goes into an editable box either way.
 */
export async function composeGuidedAnswer(
  client: SupabaseClient,
  params: ComposeGuidedAnswerParams,
): Promise<ComposeGuidedAnswerResult> {
  const fallback = joinAnswers(params.questions, params.answers)

  // Nothing was answered. There is nothing for a model to compose, and asking it to would invite
  // it to invent the whole thing.
  if (fallback.length === 0) return { text: '', source: 'fallback' }

  const brief = GUIDED_SURFACE_BRIEFS[params.surface]

  let context = ''
  try {
    const built = await buildSurfaceContext(client, params)
    // A context read that failed is not fatal here: the answers alone still compose.
    if (built.ok) context = built.context
  } catch {
    context = ''
  }

  const userPrompt = [
    `WHAT TO WRITE: ${brief.output}`,
    '',
    context,
    '',
    wrapUserContent('operator_answers', formatAnswersForCompose(params.questions, params.answers), WRAPPED_MAX_CHARS),
    '',
    'Return JSON only: { "text": string }',
  ].join('\n')

  try {
    const aiOutput = await callOpenRouter(GUIDED_COMPOSE_SYSTEM_PROMPT, userPrompt, {
      maxTokens: COMPOSE_MAX_TOKENS,
      temperature: COMPOSE_TEMPERATURE,
      timeout: MODEL_TIMEOUT_MS,
      tag: 'onboarding.guided-questions',
    })
    const parsed = parseAIResponse<{ text?: unknown }>(aiOutput)
    const text = typeof parsed?.text === 'string' ? parsed.text.trim() : ''
    if (text.length === 0) return { text: fallback, source: 'fallback' }
    return { text, source: 'model' }
  } catch {
    return { text: fallback, source: 'fallback' }
  }
}

/**
 * The answers, as the model reads them.
 *
 * Skipped questions are STATED as skipped rather than dropped, the same choice
 * `formatAnswersForModel` makes in chat: a model handed two answers where three were asked has no
 * way to know the third was declined rather than never asked, and fills the hole itself.
 */
function formatAnswersForCompose(
  questions: readonly ClarifyingQuestion[],
  answers: readonly ClarifyingAnswer[],
): string {
  const byIndex = new Map(answers.map((answer) => [answer.questionIndex, answer]))
  return questions
    .map((question, index) => {
      const answer = byIndex.get(index)
      if (!answer || answer.source === 'skipped') {
        return `Q: ${question.question}\nA: SKIPPED`
      }
      return `Q: ${question.question}\nA: ${answer.answer}`
    })
    .join('\n\n')
}

/** The deterministic composition. Plain, and never wrong about what was said. */
function joinAnswers(
  questions: readonly ClarifyingQuestion[],
  answers: readonly ClarifyingAnswer[],
): string {
  const byIndex = new Map(answers.map((answer) => [answer.questionIndex, answer]))
  const parts = questions
    .map((_, index) => byIndex.get(index))
    .filter((answer): answer is ClarifyingAnswer =>
      !!answer && answer.source !== 'skipped' && answer.answer.trim().length > 0)
    .map((answer) => {
      const text = answer.answer.trim()
      return /[.!?]$/.test(text) ? text : `${text}.`
    })
  return parts.join(' ')
}

type SurfaceContext = { ok: true; context: string } | { ok: false; reason: string }

/**
 * Everything the model is told about the client, wrapped against injection.
 *
 * The brand documents are model-written and human-edited, and on the onboarding surface the
 * prepared questions came out of a model too. All of it is text this system did not author, which
 * is the definition of the thing `wrapUserContent` exists for — the guard is not about whether the
 * author is trusted, it is about whether the string can be read as instructions.
 */
async function buildSurfaceContext(
  client: SupabaseClient,
  params: GuidedQuestionsParams,
): Promise<SurfaceContext> {
  const { data: workspace, error } = await client
    .from('client_workspaces')
    .select('name, primary_beats, editorial_owner_name, content_language')
    .eq('id', params.workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  if (error) return { ok: false, reason: `workspace read failed: ${error.message}` }
  if (!workspace) return { ok: false, reason: 'workspace not found' }

  const row = workspace as {
    name: string
    primary_beats: string[] | null
    editorial_owner_name: string | null
    content_language: string | null
  }

  const facts = [
    `Client: ${row.name}`,
    row.primary_beats?.length ? `Topics they cover: ${row.primary_beats.join(', ')}` : null,
    row.editorial_owner_name ? `Editorial owner: ${row.editorial_owner_name}` : null,
    row.content_language ? `They publish in: ${row.content_language}` : null,
  ].filter((line): line is string => line !== null)

  const blocks = [wrapUserContent('client', facts.join('\n'), WRAPPED_MAX_CHARS)]

  /**
   * The voice guide is read for the automation surface ONLY.
   *
   * On `interview_section` it is a query whose answer is knowable in advance: the gap screen renders
   * only when no master lens exists, so this could return nothing but null — a round trip per flow,
   * twice per flow once compose runs, bought for a guaranteed miss.
   */
  if (params.surface === 'automation_instruction') {
    const voice = await readVoiceGuideOpening(client, params.workspaceId)
    // `wrapDocumentContent`, not `wrapUserContent`: this is a markdown document, and
    // `sanitizeForPrompt` collapses the runs of whitespace that carry its headings, lists and
    // paragraph breaks — flattening the register the model is being shown it for. prompt-safety.ts
    // says so in as many words, and `master_lens` is already a registered document tag.
    if (voice) blocks.push(wrapDocumentContent('master_lens', voice, BRAND_CONTEXT_MAX_CHARS + 512))
  }

  if (params.surface === 'interview_section') {
    if (!params.sectionKey) return { ok: false, reason: 'interview_section needs a sectionKey' }

    const prepared = await readPreparedQuestions(client, params.workspaceId, params.sectionKey)
    if (prepared.length === 0) {
      // No prepared questions means the question set was never written, or was written under a
      // label this file does not recognise. Either way there is nothing to reuse, and inventing
      // questions here would quietly become a different product from the one that was agreed.
      return { ok: false, reason: `no prepared questions for section ${params.sectionKey}` }
    }

    blocks.push(
      wrapUserContent(
        'prepared_questions',
        [
          `Section: ${INTERVIEW_SECTION_LABELS[params.sectionKey] ?? params.sectionKey}`,
          ...prepared.map((question) => `- ${question}`),
        ].join('\n'),
        WRAPPED_MAX_CHARS,
      ),
    )
  }

  return { ok: true, context: blocks.join('\n\n') }
}

async function readVoiceGuideOpening(
  client: SupabaseClient,
  workspaceId: string,
): Promise<string | null> {
  try {
    const version = await getCurrentLensVersion(client, { workspaceId, lensType: 'master' })
    if (!version) return null
    const markdown = getMasterLensMarkdown({
      lens_type: 'master',
      json_payload: version.jsonPayload,
    })
    if (!markdown) return null
    return markdown.slice(0, BRAND_CONTEXT_MAX_CHARS)
  } catch {
    // A brand document we could not read makes the suggestions more generic. It does not make
    // them wrong, and it is never a reason to refuse the operator a question.
    return null
  }
}

/**
 * The questions written for this section BEFORE the call, read back by label.
 *
 * The stored set keys its sections by the human label the model was told to return
 * (`'Tone & Style'`), while everything downstream keys by column name (`tone_style`). Both lists
 * now come from `interview-sections.ts`, so they cannot drift — see the note there for what was
 * wrong with the arrangement that preceded it.
 */
async function readPreparedQuestions(
  client: SupabaseClient,
  workspaceId: string,
  sectionKey: InterviewSectionKey,
): Promise<string[]> {
  const interview = await getCurrentInterview(client, workspaceId)
  const set = interview?.interview_question_set as { sections?: unknown } | null | undefined
  const sections = set?.sections
  if (!Array.isArray(sections)) return []

  for (const entry of sections) {
    const row = entry as { section?: unknown; questions?: unknown }
    if (typeof row?.section !== 'string' || !Array.isArray(row.questions)) continue
    if (interviewSectionKeyForLabel(row.section) !== sectionKey) continue
    return row.questions.filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
  }
  return []
}
