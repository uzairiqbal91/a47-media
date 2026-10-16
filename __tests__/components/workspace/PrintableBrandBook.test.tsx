/**
 * ENG-421 U9 (R25 · KD8, KTD8, AE7) — the printed Brand Book.
 *
 * The properties worth pinning are the ones a print surface fails at silently: a chapter that
 * prints as nothing, a cover missing the logo, and a render error taking the whole document down
 * instead of the one chapter that could not be built.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('@/components/handbook/GuideRenderer', () => ({
  GuideRenderer: ({ markdown }: { markdown: string }) => <div data-testid="rendered">{markdown}</div>,
}))
vi.mock('@/components/clients/AutoPrint', () => ({
  AutoPrint: () => <div data-testid="auto-print" />,
}))

const renderGuidelineMarkdown = vi.fn()
vi.mock('@/lib/clients/editorial-guideline-markdown-renderer', () => ({
  renderGuidelineMarkdown: (...a: unknown[]) => renderGuidelineMarkdown(...a),
}))

import { PrintableBrandBook } from '@/components/workspace/brand/PrintableBrandBook'
import type { BrandBookData } from '@/lib/clients/brand-book'

function makeData(overrides: Partial<BrandBookData> = {}): BrandBookData {
  return {
    workspaceId: 'ws-1',
    workspaceName: 'south asian desk',
    live: true,
    logoUrl: null,
    contentLanguages: ['en', 'ms'],
    contentLanguage: 'en',
    websiteUrl: 'https://client.example',
    regulated: false,
    jurisdiction: null,
    regulatorName: null,
    approverCount: 1,
    masterLens: {
      lensId: 'lens-1',
      versionId: 'v-1',
      versionNumber: 3,
      markdown: '# Brand Voice\n\nWarm and direct.',
      isDefinitive: true,
    },
    guidelineVersion: { json_payload: { sections: {} } } as never,
    rulesReview: {
      guideline: { kind: 'reviewed_current' },
      writingRules: { kind: 'confirmed_current' },
    },
    writerConstraints: { ok: true, confirmed: null, suggestion: {} as never, suggestedFields: [] },
    appliedConstraints: null,
    visualIdentity: null,
    colorOverrides: null,
    hasUploadedLogo: false,
    ...overrides,
  }
}

const renderBook = (data: Partial<BrandBookData> = {}, autoPrint = false) =>
  render(
    <PrintableBrandBook
      data={makeData(data)}
      autoPrint={autoPrint}
      generatedAt="2026-08-26T00:00:00.000Z"
    />,
  )

beforeEach(() => {
  vi.clearAllMocks()
  renderGuidelineMarkdown.mockReturnValue('## Rules\n\nNo side-picking.')
})

describe('ENG-1332 — Identity names the narrator, Styles names the looks in use', () => {
  it('prints the narrator and the three styles', () => {
    render(
      <PrintableBrandBook
        data={makeData()}
        narrator="Amna"
        styles={{ carousel: 'Aurum Story', reel: 'Evolving AI reel', videoCarousel: 'Cream editorial' }}
        autoPrint={false}
        generatedAt="2026-10-16T00:00:00.000Z"
      />,
    )
    expect(document.body.textContent).toContain('Narrator: Amna.')
    expect(document.body.textContent).toContain('Carousels: Aurum Story')
    expect(document.body.textContent).toContain('Reels: Evolving AI reel')
    expect(document.body.textContent).toContain('Video carousels: Cream editorial')
  })

  it('says the styles could not be read rather than printing nothing', () => {
    render(<PrintableBrandBook data={makeData()} autoPrint={false} generatedAt="2026-10-16T00:00:00.000Z" />)
    expect(document.body.textContent).toContain('The styles in use could not be read just now.')
  })
})

describe('every chapter appears, including the empty ones', () => {
  it('prints all four chapters, numbered', () => {
    const { container } = renderBook()

    const chapters = Array.from(container.querySelectorAll('.brand-book-chapter h2')).map(
      (h) => h.textContent,
    )
    expect(chapters).toEqual(['1. Voice', '2. Rules', '3. Identity', '4. Styles'])
  })

  it('a chapter with no data prints its EMPTY-STATE LINE, not a blank page', () => {
    // A book that silently omits a chapter reads as a book that does not cover it. The reader
    // cannot tell "not read yet" from "out of scope".
    renderBook({ masterLens: null, guidelineVersion: null, visualIdentity: null, logoUrl: null })

    expect(screen.getByText(/No voice guide has been built/i)).toBeInTheDocument()
    expect(screen.getByText(/No editorial rules have been written/i)).toBeInTheDocument()
    expect(screen.getByText(/Nothing has been read from this client/i)).toBeInTheDocument()
    // The chapters are still there.
    expect(document.querySelectorAll('.brand-book-chapter')).toHaveLength(4)
  })

  it('a rules render that THROWS costs one chapter, not the book', () => {
    renderGuidelineMarkdown.mockImplementation(() => {
      throw new Error('bad payload')
    })

    renderBook()

    expect(screen.getByText(/could not be rendered for print/i)).toBeInTheDocument()
    // The voice chapter is unaffected. Matched on the rendered node rather than on the exact
    // whitespace, which the DOM normalises.
    expect(screen.getByTestId('rendered')).toHaveTextContent('Warm and direct.')
  })

  it('rules that render EMPTY say so rather than printing a blank chapter', () => {
    renderGuidelineMarkdown.mockReturnValue('   ')

    renderBook()

    expect(screen.getByText(/currently state nothing/i)).toBeInTheDocument()
  })
})

describe('the cover', () => {
  it('AE7: carries the persisted website logo', () => {
    renderBook({ logoUrl: 'https://client.example/logo.svg' })

    expect(screen.getByTestId('print-logo')).toHaveAttribute(
      'src',
      'https://client.example/logo.svg',
    )
  })

  it('prints without one rather than leaving a broken image', () => {
    renderBook({ logoUrl: null })

    expect(screen.queryByTestId('print-logo')).not.toBeInTheDocument()
  })

  it('names the client, their languages and their regulator', () => {
    renderBook({ regulated: true, regulatorName: 'DFSA' })

    expect(screen.getByRole('heading', { name: 'south asian desk' })).toBeInTheDocument()
    expect(screen.getByText('English · Malay')).toBeInTheDocument()
    expect(screen.getByText('DFSA')).toBeInTheDocument()
  })

  it('says "Not regulated" rather than leaving the row out', () => {
    renderBook({ regulated: false })

    expect(screen.getByText('Not regulated')).toBeInTheDocument()
  })
})

describe('?print=1', () => {
  it('opens the dialog on load', () => {
    renderBook({}, true)

    expect(screen.getByTestId('auto-print')).toBeInTheDocument()
  })

  it('does not, without it — the route is readable on screen too', () => {
    renderBook({}, false)

    expect(screen.queryByTestId('auto-print')).not.toBeInTheDocument()
  })
})

describe('the layout clip that would print one page', () => {
  it('marks the body so the print stylesheet can release the viewport clipping', () => {
    // The workspace layout is `h-screen overflow-hidden`; without this the browser captures ONE
    // SCREEN and the other three chapters silently do not print.
    const { unmount } = renderBook()

    expect(document.body.classList.contains('brand-book-print-mode')).toBe(true)
    unmount()
    expect(document.body.classList.contains('brand-book-print-mode')).toBe(false)
  })
})
