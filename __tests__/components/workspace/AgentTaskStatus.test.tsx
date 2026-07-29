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

    expect(screen.getAllByText('cancelling')).toHaveLength(1)
  })
})
