import {
  createApprovalStore,
  type DecideApprovalInput,
  type RecordResumeAttemptInput,
  type RecordTaskInput,
} from './approval-store'
import { deriveWaitToken } from './wait-tokens'

export type ResumeHook = (token: string, payload: unknown) => Promise<unknown>

export type WaitResumeStore = Pick<
  ReturnType<typeof createApprovalStore>,
  | 'decideApproval'
  | 'recordApprovalResumeAttempt'
  | 'recordTaskInput'
  | 'recordInputResumeAttempt'
>

export type ApprovalWakeResult =
  | { outcome: 'approved'; approvalId: string; actionHash: string }
  | { outcome: 'rejected' | 'expired'; approvalId: string }

function waitSequenceFromRow(
  row: Record<string, unknown>,
  fallback: number,
): number {
  const value = row.wait_sequence
  return Number.isInteger(value) && Number(value) > 0 ? Number(value) : fallback
}

function safeResumeError(error: unknown): string {
  return error instanceof Error
    ? error.message.slice(0, 1_000)
    : 'Hook resume failed'
}

async function recordAttempt(
  record: (input: RecordResumeAttemptInput) => Promise<unknown>,
  input: RecordResumeAttemptInput,
): Promise<void> {
  await record(input)
}

export async function resumeApprovalAfterDecision(input: {
  store?: WaitResumeStore
  resumeHook: ResumeHook
  decision: DecideApprovalInput
  waitSequence: number
}): Promise<ApprovalWakeResult> {
  const store = input.store ?? createApprovalStore()
  const committed = await store.decideApproval(input.decision)
  const waitSequence = waitSequenceFromRow(committed, input.waitSequence)
  const token = deriveWaitToken({
    taskId: input.decision.taskId,
    waitType: 'approval',
    waitSequence,
  })
  const payload: ApprovalWakeResult = input.decision.decision === 'approved'
    ? {
        outcome: 'approved',
        approvalId: input.decision.approvalId,
        actionHash: input.decision.actionHash,
      }
    : {
        outcome: 'rejected',
        approvalId: input.decision.approvalId,
      }

  try {
    await input.resumeHook(token, payload)
    await recordAttempt(
      (attempt) => store.recordApprovalResumeAttempt(input.decision.approvalId, attempt),
      { succeeded: true },
    )
    return payload
  } catch (error) {
    await recordAttempt(
      (attempt) => store.recordApprovalResumeAttempt(input.decision.approvalId, attempt),
      { succeeded: false, lastResumeError: safeResumeError(error) },
    )
    throw error
  }
}

export async function resumeTaskAfterInput(input: {
  store?: WaitResumeStore
  resumeHook: ResumeHook
  input: RecordTaskInput
}): Promise<{ outcome: 'received'; inputId: string }> {
  const store = input.store ?? createApprovalStore()
  const committed = await store.recordTaskInput(input.input)
  const inputId = typeof committed.id === 'string' ? committed.id : ''
  const waitSequence = waitSequenceFromRow(committed, input.input.waitSequence)
  const token = deriveWaitToken({
    taskId: input.input.taskId,
    waitType: 'user_input',
    waitSequence,
  })
  const payload = {
    outcome: 'received' as const,
    inputId,
  }

  try {
    await input.resumeHook(token, payload)
    await recordAttempt(
      (attempt) => store.recordInputResumeAttempt(inputId, attempt),
      { succeeded: true },
    )
    return payload
  } catch (error) {
    await recordAttempt(
      (attempt) => store.recordInputResumeAttempt(inputId, attempt),
      { succeeded: false, lastResumeError: safeResumeError(error) },
    )
    throw error
  }
}
