/**
 * ENG-1001 — a 4th chat request in a busy workspace waits in line, and the operator must be able to
 * SEE that. `AgentTaskStatus` hides every `waiting` task (a wait card owns those), and the open stream
 * labels the bubble "Thinking" — so before this, a queued request showed either nothing or a lie.
 */
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'

import { AgentTaskStatus } from '../AgentTaskStatus'
import type { ActiveAgentTaskSnapshot } from '@/lib/agent/client/a47-workflow-chat-transport'

function task(overrides: Partial<ActiveAgentTaskSnapshot> = {}): ActiveAgentTaskSnapshot {
  return {
    taskId: 'task-1',
    status: 'waiting',
    currentStage: 'waiting_for_slot',
    statusReason: 'external_job',
    waitSequence: 1,
    streamTailIndex: null,
    approvals: [],
    ...overrides,
  }
}

describe('AgentTaskStatus while queued for a compute slot', () => {
  it('shows "Waiting for a free slot" with the reason, even though the task is `waiting`', () => {
    render(<AgentTaskStatus task={task()} label={null} />)
    expect(screen.getByText('Waiting for a free slot')).toBeTruthy()
    expect(screen.getByText(/3 requests are already running/)).toBeTruthy()
  })

  it('ignores the stream\'s "Thinking" label while queued', () => {
    render(<AgentTaskStatus task={task()} label="Thinking" />)
    expect(screen.queryByText('Thinking')).toBeNull()
    expect(screen.getByText('Waiting for a free slot')).toBeTruthy()
  })

  it('still hides other waits, which their own cards own', () => {
    const { container } = render(
      <AgentTaskStatus task={task({ statusReason: 'approval', currentStage: 'approval:publish_content' })} />,
    )
    expect(container.textContent).toBe('')
  })

  it('goes back to the live label once the slot is taken', () => {
    render(<AgentTaskStatus task={task({ status: 'running', currentStage: 'resumed', statusReason: null })} label="Thinking" />)
    expect(screen.getByText('Thinking')).toBeTruthy()
  })
})
