/**
 * Tests for `<PrintableLensView>` (U12).
 *
 * The component is a thin presentational wrapper:
 *   - Renders the on-screen toolbar with publication + lens-type + version
 *   - Renders the markdown body via `<GuideRenderer>`
 *   - Renders the footer (creator + generated date)
 *   - When `autoPrint=true`, calls `window.print()` ~200ms after mount
 *   - When `autoPrint=false`, does NOT call `window.print()`
 *
 * The underlying server-side fetch logic is covered by
 * `fetch-lens-for-print` (no separate test file — small helper).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { PrintableLensView } from '@/components/clients/PrintableLensView'

const BASE_PROPS = {
  publicationName: 'Acme News',
  lensTypeLabel: 'Master Lens' as const,
  versionNumber: 3,
  creatorName: 'Andre Teow',
  generatedAt: '2026-05-11T12:00:00Z',
  markdown: '# Heading\n\nThe quick brown fox jumps over the lazy dog.',
  isDefinitive: false,
  autoPrint: false,
}

describe('<PrintableLensView>', () => {
  let printSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    printSpy = vi.fn()
    // `window.print` doesn't exist in jsdom — stub it on the global.
    Object.defineProperty(window, 'print', {
      configurable: true,
      writable: true,
      value: printSpy,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders publication name, lens-type label, and version in the toolbar', () => {
    render(<PrintableLensView {...BASE_PROPS} />)
    // Toolbar contains the publication name + version. The publication
    // name appears twice (toolbar + header) so we assert with getAllByText.
    expect(screen.getAllByText(/Acme News/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/Master Lens/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/v3/).length).toBeGreaterThanOrEqual(1)
  })

  it('renders the markdown body (heading from GuideRenderer)', () => {
    // GuideRenderer strips a leading H1, so the body text should still render.
    render(<PrintableLensView {...BASE_PROPS} />)
    expect(
      screen.getByText(/quick brown fox jumps over the lazy dog/i)
    ).toBeInTheDocument()
  })

  it('renders the footer with creator name and generated date', () => {
    render(<PrintableLensView {...BASE_PROPS} />)
    expect(screen.getByText(/Created by Andre Teow/i)).toBeInTheDocument()
    // toLocaleDateString output varies by env locale — just assert the
    // "Generated" prefix is present.
    expect(screen.getByText(/^Generated /i)).toBeInTheDocument()
  })

  it('omits the "Created by" line when creatorName is null', () => {
    render(<PrintableLensView {...BASE_PROPS} creatorName={null} />)
    expect(screen.queryByText(/Created by/i)).not.toBeInTheDocument()
  })

  it('marks Definitive in the toolbar when isDefinitive is true', () => {
    render(<PrintableLensView {...BASE_PROPS} isDefinitive />)
    // The badge appears in the toolbar and the prose header — both should
    // surface the "Definitive" label.
    expect(screen.getAllByText(/Definitive/i).length).toBeGreaterThanOrEqual(1)
  })

  it('renders a "Download as PDF" button and calls window.print() on click', () => {
    render(<PrintableLensView {...BASE_PROPS} />)
    const button = screen.getByRole('button', { name: /Download as PDF/i })
    expect(button).toBeInTheDocument()
    fireEvent.click(button)
    expect(printSpy).toHaveBeenCalledOnce()
  })

  it('calls window.print() after mount delay when autoPrint=true', () => {
    vi.useFakeTimers()
    render(<PrintableLensView {...BASE_PROPS} autoPrint />)
    expect(printSpy).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(200)
    })
    expect(printSpy).toHaveBeenCalledOnce()
  })

  it('does NOT call window.print() when autoPrint=false', () => {
    vi.useFakeTimers()
    render(<PrintableLensView {...BASE_PROPS} autoPrint={false} />)
    act(() => {
      vi.advanceTimersByTime(1000)
    })
    expect(printSpy).not.toHaveBeenCalled()
  })
})
