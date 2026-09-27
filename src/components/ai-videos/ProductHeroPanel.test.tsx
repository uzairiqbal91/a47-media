import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ProductHeroPanel } from './ProductHeroPanel'

const PLAN = {
  productName: 'Ray-Ban SP 3016',
  marks: ['color: Gold'],
  surface: 'dark velvet',
  light: 'One light from the upper left',
  cameraMove: 'slow orbit' as const,
  hand: false,
  ratio: '9:16' as const,
  durationSeconds: 5,
  prompt: 'Vertical 9:16',
}

describe('ProductHeroPanel', () => {
  it('shows a plain error when the page cannot be opened', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'This page could not be opened.' }),
    }))
    const user = userEvent.setup()
    render(<ProductHeroPanel />)
    await user.type(screen.getByLabelText('Product URL'), 'https://shop.example/glasses')
    await user.click(screen.getByRole('button', { name: 'Read' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This page could not be opened.')
    expect(screen.queryByLabelText('Shot plan')).not.toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('shows the shot plan and keeps edits local', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => PLAN,
    }))
    const user = userEvent.setup()
    render(<ProductHeroPanel />)
    await user.type(screen.getByLabelText('Product URL'), 'https://shop.example/glasses')
    await user.click(screen.getByRole('button', { name: 'Read' }))
    expect(await screen.findByLabelText('Shot plan')).toBeInTheDocument()
    expect(screen.getByText('Nothing has been charged.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Locked' }))
    expect(screen.getByRole('button', { name: 'Locked' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('switch', { name: 'Hand' }))
    expect(screen.getByRole('switch', { name: 'Hand' })).toHaveAttribute('aria-checked', 'true')
    vi.unstubAllGlobals()
  })
})
