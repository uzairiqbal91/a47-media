import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { VideoHistoryList } from './VideoHistoryList'

describe('VideoHistoryList empty state', () => {
  it('uses the shared empty state with a creation action', () => {
    const onCreate = vi.fn()
    render(<VideoHistoryList videos={[]} onDelete={vi.fn()} onRetry={vi.fn()} onRefine={vi.fn()} onSubmitRefined={vi.fn()} availableSlots={1} onCreate={onCreate} />)
    screen.getByRole('button', { name: 'Create something' }).click()
    expect(onCreate).toHaveBeenCalledOnce()
  })
})
