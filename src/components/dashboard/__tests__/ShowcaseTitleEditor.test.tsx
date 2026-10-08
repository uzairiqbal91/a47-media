import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const { saveShowcaseTitle, refresh } = vi.hoisted(() => ({
  saveShowcaseTitle: vi.fn(),
  refresh: vi.fn(),
}))
vi.mock('@/app/dashboard/showcase-review/actions', () => ({ saveShowcaseTitle }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import { ShowcaseTitleEditor } from '../ShowcaseTitleEditor'

describe('ShowcaseTitleEditor', () => {
  beforeEach(() => {
    saveShowcaseTitle.mockReset().mockResolvedValue(undefined)
    refresh.mockReset()
  })

  it('saves a trimmed new name for the post', async () => {
    render(<ShowcaseTitleEditor id="post-1" title="jennifer_lopez" />)
    fireEvent.click(screen.getByTitle('Rename'))
    fireEvent.change(screen.getByLabelText('Showcase name'), { target: { value: '  Subway Commute  ' } })
    fireEvent.click(screen.getByText('Save'))

    await waitFor(() => expect(saveShowcaseTitle).toHaveBeenCalledTimes(1))
    const formData = saveShowcaseTitle.mock.calls[0][0] as FormData
    expect(formData.get('id')).toBe('post-1')
    expect(formData.get('title')).toBe('Subway Commute')
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('refuses an empty name without calling the server', () => {
    render(<ShowcaseTitleEditor id="post-1" title="jennifer_lopez" />)
    fireEvent.click(screen.getByTitle('Rename'))
    fireEvent.change(screen.getByLabelText('Showcase name'), { target: { value: '   ' } })
    fireEvent.click(screen.getByText('Save'))

    expect(screen.getByText('Name cannot be empty')).toBeTruthy()
    expect(saveShowcaseTitle).not.toHaveBeenCalled()
  })

  it('restores the original name on cancel', () => {
    render(<ShowcaseTitleEditor id="post-1" title="jennifer_lopez" />)
    fireEvent.click(screen.getByTitle('Rename'))
    fireEvent.change(screen.getByLabelText('Showcase name'), { target: { value: 'Something else' } })
    fireEvent.click(screen.getByText('Cancel'))

    expect(screen.getByText('jennifer_lopez')).toBeTruthy()
    expect(saveShowcaseTitle).not.toHaveBeenCalled()
  })
})
