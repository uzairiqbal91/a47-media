import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { DemoModal } from '@/components/marketing/DemoModal'

describe('DemoModal', () => {
  let pauseSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve())
    pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('does not render the video until opened, then uses preload="none"', () => {
    render(<DemoModal src="/demo.mp4" />)
    // not requested on page load
    expect(document.querySelector('video')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Watch the demo/i }))
    const video = document.querySelector('video')
    expect(video).not.toBeNull()
    expect(video).toHaveAttribute('preload', 'none')
  })

  it('opens a modal dialog with focus, closes on Esc, and pauses the video', () => {
    render(<DemoModal src="/demo.mp4" />)
    fireEvent.click(screen.getByRole('button', { name: /Watch the demo/i }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveFocus()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(pauseSpy).toHaveBeenCalled()
  })

  it('closes on click-outside (backdrop)', () => {
    render(<DemoModal src="/demo.mp4" />)
    fireEvent.click(screen.getByRole('button', { name: /Watch the demo/i }))
    const dialog = screen.getByRole('dialog')
    fireEvent.mouseDown(dialog)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
