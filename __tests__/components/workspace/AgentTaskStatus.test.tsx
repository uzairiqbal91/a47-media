import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { AgentTaskStatus } from '@/components/workspace/AgentTaskStatus'

describe('AgentTaskStatus', () => {
  it('renders as an in-chat reply bubble, not raw enums', () => {
    const { container } = render(<AgentTaskStatus task={{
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
    expect(container.querySelector('[data-message-id="task-status-task-1"]')).toBeTruthy()
    expect(container.querySelector('.rounded-xl')).toBeTruthy()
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

  it('hides while waiting — approval / input cards remain the source of truth', () => {
    const { container } = render(<AgentTaskStatus task={{
      taskId: 'task-3',
      status: 'waiting',
      currentStage: 'approval:publish_content',
      statusReason: 'approval',
      waitSequence: 1,
      streamTailIndex: null,
      approvals: [],
    }} />)

    expect(container).toBeEmptyDOMElement()
  })

  it('shows Thinking from the live label before a durable task exists', () => {
    const { container } = render(<AgentTaskStatus task={null} label="Thinking" />)

    expect(screen.getByText('Thinking')).toBeInTheDocument()
    expect(container.querySelector('[data-message-id="task-status-pending"]')).toBeTruthy()
    expect(container.querySelector('.rounded-xl')).toBeTruthy()
  })

  it('prefers the live streaming label when provided', () => {
    render(<AgentTaskStatus
      task={{
        taskId: 'task-4',
        status: 'dispatching',
        currentStage: 'dispatching',
        statusReason: null,
        waitSequence: 0,
        streamTailIndex: null,
        approvals: [],
      }}
      label="Thinking"
    />)

    expect(screen.getByText('Thinking')).toBeInTheDocument()
    expect(screen.queryByText('Starting')).not.toBeInTheDocument()
    expect(screen.queryByText('dispatching')).not.toBeInTheDocument()
  })
})
