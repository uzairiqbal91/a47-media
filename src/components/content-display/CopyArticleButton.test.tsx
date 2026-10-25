import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { CopyArticleButton } from './CopyArticleButton'

/**
 * U2 (ENG-31, R4): Copy writes both clipboard flavors — formatted HTML for Docs/Word, source
 * markdown for plain targets — degrades to writeText where ClipboardItem is unavailable, and
 * shows the copied affordance only after the write actually resolves.
 */

const MARKDOWN = '## Heading\n\nSome **bold** copy.'

type Flavors = Record<string, Promise<Blob>>

class MockClipboardItem {
  constructor(public data: Flavors) {}
}

function stubClipboard(writeImpl?: () => Promise<void>) {
  const written: unknown[][] = []
  const write = vi.fn(async (items: unknown[]) => {
    written.push(items)
    await writeImpl?.()
  })
  const writeText = vi.fn(async (_text: string) => {})
  Object.defineProperty(navigator, 'clipboard', {
    value: { write, writeText },
    configurable: true,
  })
  return { write, writeText, written }
}

async function blobText(v: Promise<Blob> | Blob): Promise<string> {
  const blob = await v
  return blob.text()
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('CopyArticleButton (U2)', () => {
  it('ENG-588: puts the stored picture links on the clipboard, never an hour-long signed one', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    vi.stubGlobal('ClipboardItem', MockClipboardItem)
    const { write, written } = stubClipboard()
    const stored = 'https://proj.supabase.co/storage/v1/object/public/hero-images/run-1/body-0.png'
    const signed = 'https://proj.supabase.co/storage/v1/object/sign/hero-images/run-1/body-0.png?token=eyJ.abc.def'

    render(<CopyArticleButton markdown={`## Heading\n\n![](${signed})`} />)
    fireEvent.click(screen.getByRole('button', { name: /copy/i }))

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    const item = written[0]![0] as MockClipboardItem
    expect(await blobText(item.data['text/plain'])).toBe(`## Heading\n\n![](${stored})`)
    const html = await blobText(item.data['text/html'])
    expect(html).toContain(stored)
    expect(html).not.toContain('token=')
    vi.unstubAllEnvs()
  })

  it('writes a ClipboardItem carrying text/html and text/plain; plain equals the source markdown', async () => {
    vi.stubGlobal('ClipboardItem', MockClipboardItem)
    const { write, writeText, written } = stubClipboard()

    render(<CopyArticleButton markdown={MARKDOWN} />)
    fireEvent.click(screen.getByRole('button', { name: /copy/i }))

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    expect(writeText).not.toHaveBeenCalled()

    const item = written[0]![0] as MockClipboardItem
    const flavors = Object.keys(item.data).sort()
    expect(flavors).toEqual(['text/html', 'text/plain'])
    expect(await blobText(item.data['text/plain'])).toBe(MARKDOWN)
  })

  it('R4: the HTML flavor contains an <h2> for a `## Heading` body', async () => {
    vi.stubGlobal('ClipboardItem', MockClipboardItem)
    const { write, written } = stubClipboard()

    render(<CopyArticleButton markdown={MARKDOWN} />)
    fireEvent.click(screen.getByRole('button', { name: /copy/i }))

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    const item = written[0]![0] as MockClipboardItem
    const html = await blobText(item.data['text/html'])
    expect(html).toContain('<h2>Heading</h2>')
    expect(html).toContain('<strong>bold</strong>')
  })

  it('falls back to writeText(markdown) when ClipboardItem is unavailable, and still shows copied', async () => {
    // jsdom has no ClipboardItem by default — the fallback is the environment's natural state.
    const { write, writeText } = stubClipboard()

    render(<CopyArticleButton markdown={MARKDOWN} />)
    fireEvent.click(screen.getByRole('button', { name: /copy/i }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(MARKDOWN))
    expect(write).not.toHaveBeenCalled()
    await screen.findByText('Copied!')
  })

  it('shows the copied state only after the clipboard write resolves', async () => {
    vi.stubGlobal('ClipboardItem', MockClipboardItem)
    let release!: () => void
    const { write } = stubClipboard(() => new Promise<void>((res) => (release = res)))

    render(<CopyArticleButton markdown={MARKDOWN} />)
    fireEvent.click(screen.getByRole('button', { name: /copy/i }))

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('Copied!')).not.toBeInTheDocument()

    release()
    await screen.findByText('Copied!')
  })

  it('shows a brief failure state — never a false success — when the write rejects', async () => {
    vi.stubGlobal('ClipboardItem', MockClipboardItem)
    const { write } = stubClipboard(() => Promise.reject(new Error('denied')))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    render(<CopyArticleButton markdown={MARKDOWN} />)
    fireEvent.click(screen.getByRole('button', { name: /copy/i }))

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    await screen.findByText('Copy failed')
    expect(screen.queryByText('Copied!')).not.toBeInTheDocument()
  })
})
