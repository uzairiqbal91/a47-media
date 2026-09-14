import { describe, expect, it, vi } from 'vitest'

import { TaskInputConflictError } from '../approval-store'
import {
  resumeApprovalAfterDecision,
  resumeTaskAfterInput,
  type WaitResumeStore,
} from '../waits'

const approvalId = '11111111-1111-4111-8111-111111111111'
const inputId = '22222222-2222-4222-8222-222222222222'
const workspaceId = '33333333-3333-4333-8333-333333333333'
const taskId = '44444444-4444-4444-8444-444444444444'
const actorUserId = '55555555-5555-4555-8555-555555555555'
const clientRequestId = '66666666-6666-4666-8666-666666666666'
const toolCallId = 'call-1'

process.env.AGENT_WAIT_TOKEN_SECRET = 'unit-test-secret'

function store(events: string[]): WaitResumeStore {
  return {
    decideApproval: vi.fn(async () => {
      events.push('decide')
      return { id: approvalId, wait_sequence: 3 }
    }),
    recordApprovalResumeAttempt: vi.fn(async (_id, input) => {
      events.push(input.succeeded ? 'record-approval-success' : 'record-approval-failure')
      return { id: approvalId }
    }),
    recordTaskInput: vi.fn(async () => {
      events.push('input')
      return { id: inputId, wait_sequence: 4 }
    }),
    recordInputResumeAttempt: vi.fn(async (_id, input) => {
      events.push(input.succeeded ? 'record-input-success' : 'record-input-failure')
      return { id: inputId }
    }),
  }
}

describe('durable waits', () => {
  it('commits an approval decision before resuming the private hook', async () => {
    const events: string[] = []
    const resumeHook = vi.fn(async () => {
      events.push('resume')
    })

    await resumeApprovalAfterDecision({
      store: store(events),
      resumeHook,
      decision: {
        approvalId,
        workspaceId,
        taskId,
        toolCallId,
        decidedBy: actorUserId,
        decision: 'approved',
        actionHash: 'sha256:action',
      },
      waitSequence: 3,
    })

    expect(events).toEqual(['decide', 'resume', 'record-approval-success'])
  })

  it('records approval resume failure for reconciliation after the decision is committed', async () => {
    const events: string[] = []
    const resumeHook = vi.fn(async () => {
      events.push('resume')
      throw new Error('workflow unavailable')
    })

    await expect(resumeApprovalAfterDecision({
      store: store(events),
      resumeHook,
      decision: {
        approvalId,
        workspaceId,
        taskId,
        toolCallId,
        decidedBy: actorUserId,
        decision: 'rejected',
        actionHash: 'sha256:action',
      },
      waitSequence: 3,
    })).rejects.toThrow('workflow unavailable')

    expect(events).toEqual(['decide', 'resume', 'record-approval-failure'])
  })

  it('stores user input idempotently before resuming the input hook', async () => {
    const events: string[] = []
    const resumeHook = vi.fn(async () => {
      events.push('resume')
    })

    await resumeTaskAfterInput({
      store: store(events),
      resumeHook,
      input: {
        workspaceId,
        taskId,
        actorUserId,
        clientRequestId,
        waitSequence: 4,
        content: { message: 'Continue' },
      },
    })

    expect(events).toEqual(['input', 'resume', 'record-input-success'])
  })

  it('does not resume or retry when the wait was already consumed or stale', async () => {
    const events: string[] = []
    const resumeHook = vi.fn(async () => {
      events.push('resume')
    })
    const conflictStore: WaitResumeStore = {
      ...store(events),
      recordTaskInput: vi.fn(async () => {
        events.push('input')
        throw new TaskInputConflictError(
          'record task input: task input wait has already been consumed',
          '22023',
        )
      }),
    }

    await expect(resumeTaskAfterInput({
      store: conflictStore,
      resumeHook,
      input: {
        workspaceId,
        taskId,
        actorUserId,
        clientRequestId,
        waitSequence: 4,
        content: { message: 'Continue' },
      },
    })).rejects.toMatchObject({ retryable: false, code: '22023' })

    expect(resumeHook).not.toHaveBeenCalled()
    expect(events).toEqual(['input'])
  })
})
