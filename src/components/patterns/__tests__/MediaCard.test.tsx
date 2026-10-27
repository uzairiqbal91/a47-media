import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MediaCard } from '../MediaCard'

function coarsePointer() {
  vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
    matches: query.includes('hover: none'), media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: () => true,
  }))
}

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('MediaCard interaction', () => {
  it('reveals on the first touch and previews on the second', () => {
    coarsePointer()
    const onOpen = vi.fn()
    render(<MediaCard title="Fashion" onOpen={onOpen} onRecreate={vi.fn()} />)
    const preview = screen.getByRole('button', { name: 'Preview Fashion' })
    fireEvent.click(preview, { detail: 1 })
    expect(preview).toHaveAttribute('aria-expanded', 'true')
    expect(preview.closest('article')).toHaveAttribute('data-revealed', 'true')
    expect(onOpen).not.toHaveBeenCalled()
    fireEvent.click(preview, { detail: 1 })
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('opens on the first keyboard activation even on a touch device', async () => {
    coarsePointer()
    const onOpen = vi.fn()
    const user = userEvent.setup()
    render(<MediaCard title="Fashion" onOpen={onOpen} />)
    await user.tab()
    expect(screen.getByRole('button', { name: 'Preview Fashion' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(onOpen).toHaveBeenCalledOnce()
  })

  it('recreates with a sibling control without opening the preview', () => {
    const onOpen = vi.fn()
    const onRecreate = vi.fn()
    render(<MediaCard title="Fashion" onOpen={onOpen} onRecreate={onRecreate} />)
    const preview = screen.getByRole('button', { name: 'Preview Fashion' })
    const recreate = screen.getByRole('button', { name: 'Recreate Fashion' })
    expect(preview.contains(recreate)).toBe(false)
    expect(recreate.closest('article')).toBe(preview.closest('article'))
    fireEvent.click(recreate)
    expect(onRecreate).toHaveBeenCalledOnce()
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('clears a touch reveal when another card receives pointer input', () => {
    coarsePointer()
    render(<><MediaCard title="First" /><MediaCard title="Second" /></>)
    const first = screen.getByRole('button', { name: 'Preview First' })
    fireEvent.click(first, { detail: 1 })
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Preview Second' }))
    expect(first.closest('article')).toHaveAttribute('data-revealed', 'false')
  })

  it('preserves focus-return identities on the preview control', () => {
    render(<MediaCard title="Saved image" mediaKey="image:123" templateId="fashion" selected />)
    expect(screen.getByRole('button', { name: 'Preview Saved image' })).toHaveAttribute('data-media-key', 'image:123')
    expect(screen.getByRole('button', { name: 'Preview Saved image' })).toHaveAttribute('data-template-id', 'fashion')
    expect(screen.getByRole('article')).toHaveClass('ring-2')
    expect(screen.getByRole('button', { name: 'Preview Saved image' })).toHaveAttribute('aria-current', 'true')
  })
})
