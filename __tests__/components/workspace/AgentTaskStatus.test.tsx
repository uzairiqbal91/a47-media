import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { AgentTaskStatus } from '@/components/workspace/AgentTaskStatus'

describe('AgentTaskStatus', () => {
  it('does not print the same status and stage twice', () => {
    render(<AgentTaskStatus task={{
      taskId: 'task-1',
      status: 'cancelling',
      currentStage: 'cancelling',
      statusReason: null,
      waitSequence: 0,
      streamTailIndex: null,
      approvals: [],
    }} />)

    expect(screen.getAllByText('Stopping')).toHaveLength(1)
    expect(screen.queryByText('cancelling')).not.toBeInTheDocument()
  })

  it('shows a tool phrase instead of raw running / publish_content enums', () => {
    render(<AgentTaskStatus task={{
      taskId: 'task-2',
      status: 'running',
      currentStage: 'publish_content',
      statusReason: null,
      waitSequence: 0,
      streamTailIndex: null,
      approvals: [],
    }} />)

    expect(screen.getByText('Publishing')).toBeInTheDocument()
    expect(screen.queryByText('running')).not.toBeInTheDocument()
    expect(screen.queryByText('publish_content')).not.toBeInTheDocument()
  })

  it('names approval waits in plain language', () => {
    render(<AgentTaskStatus task={{
      taskId: 'task-3',
      status: 'waiting',
      currentStage: 'approval:publish_content',
      statusReason: 'approval',
      waitSequence: 1,
      streamTailIndex: null,
      approvals: [],
    }} />)

    expect(screen.getByText('Waiting for approval')).toBeInTheDocument()
    expect(screen.queryByText('waiting')).not.toBeInTheDocument()
    expect(screen.queryByText(/approval:publish_content/)).not.toBeInTheDocument()
  })
})
