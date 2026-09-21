import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { RetractDialog } from '../RetractDialog'
import { submitAccepted } from '@/lib/dashboard/submit-result'
import { setPhone } from './fixtures/viewport'

beforeEach(() => setPhone(false))
afterEach(() => setPhone(false))

function renderDialog(onConfirm = vi.fn(async () => submitAccepted()), onOpenChange = vi.fn()) {
  render(<RetractDialog open onOpenChange={onOpenChange} onConfirm={onConfirm} />)
  return { onConfirm, onOpenChange }
}

const confirm = () => screen.getByRole('button', { name: /retract piece/i })

describe('RetractDialog (ENG-147)', () => {
  it('blocks confirm until a reason is given', () => {
    const { onConfirm } = renderDialog()
    expect(confirm()).toBeDisabled()
    fireEvent.click(confirm())
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('sends the trimmed reason on confirm', async () => {
    const { onConfirm, onOpenChange } = renderDialog()
    fireEvent.change(screen.getByLabelText(/why are you retracting/i), {
      target: { value: '  DFSA asked us to take this down  ' },
    })
    fireEvent.click(confirm())
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('DFSA asked us to take this down'))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  })
})
