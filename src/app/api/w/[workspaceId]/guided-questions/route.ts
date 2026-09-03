import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import {
  clarifyingAnswerSetSchema,
  clarifyingQuestionSetSchema,
} from '@/lib/agent/clarifying-questions'
import {
  composeGuidedAnswer,
  generateGuidedQuestions,
  isGuidedQuestionSurface,
} from '@/lib/clients/guided-questions'
import {
  recordGuidedQuestionsAnswered,
  recordGuidedQuestionsOffered,
  recordGuidedQuestionsUnavailable,
} from '@/lib/clients/guided-question-metrics'
import {
  INTERVIEW_SECTION_KEYS,
  type InterviewSectionKey,
} from '@/lib/clients/interview-sections'

/**
 * POST /api/w/[workspaceId]/guided-questions — ENG-485.
 *
 * The form surfaces' answer to chat's `ask_operator`. Stateless, writes nothing, no durable task.
 * Two actions on one route because the surfaces differ in what they feed it, not in what it does —
 * three routes would be three prompts free to drift apart, which is the same failure the six
 * interview section keys had before they were hoisted into one file.
 *
 *   action: 'questions' → `{ available: true, questions }` or `{ available: false }`
 *   action: 'compose'   → `{ text, source }`
 *
 * ─── AI failure is a 200, and that is the point ───
 *
 * `interview/extract-from-transcript` returns 500 when the model misbehaves. Correct there: the AM
 * pressed a button that says "extract", and silence would be a lie. It is WRONG here. Nobody asked
 * for a question; the question is an offer the surface makes on its own initiative. So a model that
 * is down, rate-limited, or talking nonsense returns `{ available: false }` with a 200, the dialog
 * shows its plain box, and the operator never learns anything went wrong — because from where they
 * are sitting, nothing did.
 *
 * The non-200s below are all caller faults or auth, never model faults.
 *
 * ─── Authorization ───
 *
 * `resolveWorkspaceActor` — creator OR staff, the workspace rule. NOT the staff-only gate the
 * onboarding routes use: this route also serves the automation dialog inside `/w/[workspaceId]`,
 * where a workspace's own owner is legitimately present. The onboarding surface is separately
 * staff-only by virtue of the page it is reached from.
 *
 * No `requireOnboarded`. Both callers exist BEFORE a workspace is live — the whole onboarding
 * surface runs pre-go-live, and folding that gate in here would make the gap-fill unreachable at
 * exactly the moment it is needed.
 *
 * 200 → questions (or `available: false`), or the composed text
 * 400 → unknown surface/action, or a malformed question/answer set on `compose`
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff
 *
 * PRIVACY: nothing here logs a question, an option, an answer, or any client document.
 */

export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

/** Long enough to be unique per dialog opening, short enough that a bad one is obvious. */
const MAX_FLOW_ID_CHARS = 64

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const body = (await req.json().catch(() => ({}))) as {
    surface?: unknown
    action?: unknown
    section_key?: unknown
    flow_id?: unknown
    questions?: unknown
    answers?: unknown
  }

  if (!isGuidedQuestionSurface(body.surface)) {
    return NextResponse.json({ error: 'unknown surface' }, { status: 400 })
  }
  const surface = body.surface

  const sectionKey = readSectionKey(body.section_key)
  if (sectionKey === 'invalid') {
    return NextResponse.json({ error: 'unknown section_key' }, { status: 400 })
  }

  const flowId =
    typeof body.flow_id === 'string' && body.flow_id.length > 0
      ? body.flow_id.slice(0, MAX_FLOW_ID_CHARS)
      : 'unknown'

  if (body.action === 'questions') {
    const result = await generateGuidedQuestions(actor.client, {
      workspaceId,
      surface,
      sectionKey,
    })

    if (result.status === 'unavailable') {
      recordGuidedQuestionsUnavailable({ surface, reason: result.reason })
      return NextResponse.json({ available: false })
    }

    recordGuidedQuestionsOffered({ flowId, surface, questions: result.questions })
    return NextResponse.json({ available: true, questions: result.questions })
  }

  if (body.action === 'compose') {
    /**
     * The questions come back from the browser rather than from a server-side store, because there
     * is no store — that is the ticket's "no durable task" criterion, not an oversight. They are
     * therefore caller-controlled, so they are re-validated against the same schema that produced
     * them and wrapped before they reach a prompt.
     *
     * A malformed set is a 400 and not a silent recovery: the dialog holds the operator's answers
     * in its own state and composes them itself when this call fails, so the honest error costs
     * nothing and a lenient parse here would only hide our own bug.
     */
    const questions = clarifyingQuestionSetSchema.safeParse(body.questions)
    if (!questions.success) {
      return NextResponse.json({ error: 'malformed questions' }, { status: 400 })
    }
    const answers = clarifyingAnswerSetSchema.safeParse(body.answers)
    if (!answers.success) {
      return NextResponse.json({ error: 'malformed answers' }, { status: 400 })
    }
    if (answers.data.some((answer) => answer.questionIndex >= questions.data.length)) {
      return NextResponse.json({ error: 'answer index out of range' }, { status: 400 })
    }

    const composed = await composeGuidedAnswer(actor.client, {
      workspaceId,
      surface,
      sectionKey,
      questions: questions.data,
      answers: answers.data,
    })

    recordGuidedQuestionsAnswered({
      flowId,
      surface,
      questions: questions.data,
      answers: answers.data,
      composedBy: composed.source,
    })

    return NextResponse.json({ text: composed.text, source: composed.source })
  }

  return NextResponse.json({ error: 'unknown action' }, { status: 400 })
}

/** `null` when absent, `'invalid'` when present but not one of the six. */
function readSectionKey(raw: unknown): InterviewSectionKey | null | 'invalid' {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') return 'invalid'
  return (INTERVIEW_SECTION_KEYS as readonly string[]).includes(raw)
    ? (raw as InterviewSectionKey)
    : 'invalid'
}
