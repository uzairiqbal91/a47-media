import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ContentDetailPanel } from './ContentDetailPanel'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

/**
 * U1 (ENG-32): the detail panel's text branch renders the article body as rich text via
 * RichText — no literal markdown syntax — for every `content` shape a text row can take.
 */

function detailResponse(content: unknown) {
  return {
    id: 'co-1',
    title: 'Test article',
    summary: '',
    formatName: 'Text Post',
    formatCategory: 'text',
    reviewStatus: 'draft',
    rejectionReason: null,
    content,
    carouselCopy: null,
    generatedImageUrls: [],
    infographicImage: null,
    audioFile: null,
    videoUrl: null,
    videoStatus: null,
  }
}

function mockDetailFetch(content: unknown) {
  global.fetch = vi.fn(async () => new Response(JSON.stringify(detailResponse(content)), { status: 200 })) as unknown as typeof fetch
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.restoreAllMocks())

describe('ContentDetailPanel text branch (U1)', () => {
  it('renders headings, bullets, and bold as elements — never literal ##, **, or - markers', async () => {
    mockDetailFetch({
      content: { title: 'T', body: '## Big heading\n\n- first bullet\n- second bullet\n\nSome **bold** words.' },
    })
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Big heading' })).toBeInTheDocument())
    expect(screen.getAllByRole('listitem')).toHaveLength(2)
    const bold = container.querySelector('strong')
    expect(bold?.textContent).toBe('bold')

    // No literal markdown syntax leaks into the rendered text.
    const text = container.textContent ?? ''
    expect(text).not.toContain('##')
    expect(text).not.toContain('**')
    expect(text).not.toMatch(/(^|\n)\s*- first bullet/)
  })

  it('renders a GFM table as a <table>', async () => {
    mockDetailFetch('| A | B |\n| - | - |\n| 1 | 2 |')
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(container.querySelector('table')).toBeInTheDocument())
    expect(screen.getByRole('columnheader', { name: 'A' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '1' })).toBeInTheDocument()
  })

  it('resolves and renders a bare-string body', async () => {
    mockDetailFetch('Plain **markdown** string body')
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(container.querySelector('strong')?.textContent).toBe('markdown'))
  })

  it('resolves and renders a { content: { body } } wrapper shape', async () => {
    mockDetailFetch({ content: { body: '## Nested heading\n\nNested body copy.' } })
    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Nested heading' })).toBeInTheDocument())
    expect(screen.getByText('Nested body copy.')).toBeInTheDocument()
  })

  it('resolves a `full_text` body (appendFootnoteToTextContent target)', async () => {
    mockDetailFetch({ content: { full_text: '## Full text heading' } })
    render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Full text heading' })).toBeInTheDocument())
  })

  it('Edit toggles into the WYSIWYG editor (formatted, no markdown syntax) and Cancel exits', async () => {
    mockDetailFetch({ content: { body: '## Editable heading\n\nBody copy.' } })
    const { container } = render(<ContentDetailPanel contentOutputId="co-1" onClose={() => {}} />)

    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Editable heading' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: /^edit$/i }))

    // The editor mounts with formatted content and Save/Cancel controls — the h2 from the
    // rendered view is now inside the ProseMirror surface.
    await waitFor(() => expect(container.querySelector('.ProseMirror h2')?.textContent).toBe('Editable heading'))
    expect(screen.getByRole('button', { name: /save/i })).toBeInTheDocument()

    // No edits → Cancel exits without a confirm, back to the rendered view.
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    await waitFor(() => expect(screen.getByRole('heading', { level: 2, name: 'Editable heading' })).toBeInTheDocument())
    expect(container.querySelector('.ProseMirror')).not.toBeInTheDocument()
  })
})
