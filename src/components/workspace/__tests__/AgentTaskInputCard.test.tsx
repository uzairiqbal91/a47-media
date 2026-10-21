import { describe, expect, it, vi } from 'vitest'
import { render, screen, act } from '@testing-library/react'
import {
  DelayedTaskInputCard,
  isAskOperatorHold,
} from '@/components/workspace/AgentTaskInputCard'

vi.mock('@/lib/agent/client/post-task-input', () => ({
  postAgentTaskInput: vi.fn(),
}))
vi.mock('@/components/ui/growing-textarea', () => ({
  GrowingTextarea: (props: React.ComponentProps<'textarea'>) => (
    <textarea {...props} />
  ),
}))

const props = {
  workspaceId: 'ws-1',
  taskId: 'task-1',
  waitSequence: 1,
}

describe('DelayedTaskInputCard (ENG-1253)', () => {
  it('treats ask_operator as a hold whose buttons are coming', () => {
    expect(isAskOperatorHold('ask_operator')).toBe(true)
    expect(isAskOperatorHold('clarify')).toBe(false)
    expect(isAskOperatorHold(null)).toBe(false)
  })

  it('never mounts Reply to continue while ask_operator buttons are still landing', () => {
    vi.useFakeTimers()
    try {
      render(<DelayedTaskInputCard {...props} questionsComing />)
      expect(screen.getByTestId('questions-ready-hold')).toHaveTextContent(
        'Getting the questions ready…',
      )
      expect(screen.queryByPlaceholderText(/Reply to continue this task/)).toBeNull()
      expect(screen.queryByText('Reply to continue')).toBeNull()
      act(() => {
        vi.advanceTimersByTime(6_000)
      })
      expect(screen.getByTestId('questions-ready-hold')).toBeInTheDocument()
      expect(screen.queryByPlaceholderText(/Reply to continue this task/)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps Reply to continue for a genuine free-text wait', () => {
    render(<DelayedTaskInputCard {...props} questionsComing={false} />)
    expect(screen.getByText('Reply to continue')).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/Reply to continue this task/)).toBeInTheDocument()
    expect(screen.queryByTestId('questions-ready-hold')).toBeNull()
  })
})
