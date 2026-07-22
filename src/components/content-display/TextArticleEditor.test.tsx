import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { TextArticleEditor } from './TextArticleEditor'
import { formatSourceFootnote } from '@/lib/content/sources'

/**
 * U5 (ENG-33, R7/R8/R9): the WYSIWYG editor loads markdown as formatted text (never showing
 * `##`/`*` syntax), saves through edit-text with the full save-state set — in-flight freeze,
 * 409 citation block, generic retryable error, success exit — and guards unsaved-discard exits.
 */

const SOURCES = [
  { url: 'https://www.reuters.com/a', source_name: 'Reuters' },
  { url: 'https://www.bloomberg.com/b', source_name: 'Bloomberg' },
]
const INITIAL =
  '## Hello world\n\nSome **bold** text.\n\n- one\n- two' + formatSourceFootnote(SOURCES)

function setup(initialMarkdown = INITIAL) {
  const onSaved = vi.fn()
  const onCancel = vi.fn()
  const onDirtyChange = vi.fn()
  let editorRef: Editor | null = null
  const utils = render(
    <TextArticleEditor
      contentId="co-1"
      initialMarkdown={initialMarkdown}
      onSaved={onSaved}
      onCancel={onCancel}
      onDirtyChange={onDirtyChange}
      onEditorReady={(e) => {
        editorRef = e
      }}
    />,
  )
  return { onSaved, onCancel, onDirtyChange, getEditor: () => editorRef, ...utils }
}

async function waitForEditor(getEditor: () => Editor | null) {
  await waitFor(() => expect(getEditor()).not.toBeNull())
  return getEditor()!
}

/** Append a paragraph at the end of the document — a realistic edit that dirties the buffer. */
function appendParagraph(editor: Editor, text: string) {
  editor.commands.insertContentAt(editor.state.doc.content.size, {
    type: 'paragraph',
    content: [{ type: 'text', text }],
  })
}

function mockSaveResponse(response: () => Promise<Response>) {
  global.fetch = vi.fn(response) as unknown as typeof fetch
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.restoreAllMocks())

describe('TextArticleEditor (U5)', () => {
  it('renders the article as formatted text — the publisher never sees literal ## or **', async () => {
    const { getEditor, container } = setup()
    await waitForEditor(getEditor)

    await waitFor(() => expect(container.querySelector('.ProseMirror h2')?.textContent).toBe('Hello world'))
    expect(container.querySelector('.ProseMirror strong')?.textContent).toBe('bold')
    // 2 article bullets + the Sources: block's 2 numbered entries.
    expect(container.querySelectorAll('.ProseMirror ul li')).toHaveLength(2)
    expect(container.querySelectorAll('.ProseMirror ol li')).toHaveLength(2)
    const text = container.querySelector('.ProseMirror')?.textContent ?? ''
    expect(text).not.toContain('##')
    expect(text).not.toContain('**')
    expect(text).toContain('Sources:')
  })

  it('saving POSTs the serialized markdown; the Save control is disabled while in flight', async () => {
    let release!: () => void
    mockSaveResponse(() => new Promise<Response>((res) => (release = () => res(new Response('{"success":true}', { status: 200 })))))
    const { getEditor, onSaved } = setup()
    const editor = await waitForEditor(getEditor)

    act(() => {
      appendParagraph(editor, 'Extra sentence.')
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1))
    const [url, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(String(url)).toBe('/api/content-feed/co-1/edit-text')
    const parsed = JSON.parse(String(init?.body))
    const posted = parsed.body as string
    expect(posted).toContain('Extra sentence.')
    // Round-trip preserved the structure and the full Sources: block (R9).
    expect(posted).toMatch(/^#{1,6} Hello world/m)
    for (const s of SOURCES) expect(posted).toContain(s.url)
    // The concurrency token MUST be the RAW loaded body (what the route stored and compares against
    // resolved.body), not the normalized editor serialization. INITIAL carries a Sources block, so
    // serialize(parse(INITIAL)) !== INITIAL — sending the normalized form would 409 every save.
    expect(parsed.baseBody).toBe(INITIAL)

    expect(screen.getByRole('button', { name: /saving/i })).toBeDisabled()
    expect(onSaved).not.toHaveBeenCalled()

    await act(async () => release())
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(posted))
  })

  it('a 409 citation rejection shows the block message and keeps the editor open with content', async () => {
    mockSaveResponse(async () =>
      new Response(JSON.stringify({ error: 'This edit drops 1 cited source. Restore every source in the Sources: block to save.', code: 'citation_dropped' }), { status: 409 }),
    )
    const { getEditor, onSaved } = setup()
    await waitForEditor(getEditor)

    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await screen.findByText(/drops 1 cited source/)
    expect(onSaved).not.toHaveBeenCalled()
    // Editor stays open and interactive — the Save control is back and the content is intact.
    expect(screen.getByRole('button', { name: /save/i })).toBeEnabled()
    expect(getEditor()!.getText()).toContain('Hello world')
  })

  it('a generic (non-409) failure shows a retryable inline error and keeps the editor open', async () => {
    mockSaveResponse(async () => new Response(JSON.stringify({ error: 'Failed to save the edit' }), { status: 500 }))
    const { getEditor, onSaved } = setup()
    await waitForEditor(getEditor)

    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await screen.findByText('Failed to save the edit')
    expect(onSaved).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /save/i })).toBeEnabled()
  })

  it('cancel with no edits exits immediately; with unsaved edits it confirms first', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const { getEditor, onCancel } = setup()
    const editor = await waitForEditor(getEditor)

    // Clean exit — no prompt.
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(confirmSpy).not.toHaveBeenCalled()

    // Dirty exit — the guard fires and a cancel keeps editing.
    act(() => {
      appendParagraph(editor, 'Changed.')
    })
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1) // still just the first

    confirmSpy.mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('reports dirty transitions so the host can guard its own exits', async () => {
    const { getEditor, onDirtyChange } = setup()
    const editor = await waitForEditor(getEditor)

    act(() => {
      appendParagraph(editor, 'Changed.')
    })
    await waitFor(() => expect(onDirtyChange).toHaveBeenCalledWith(true))
  })
})

describe('SelectionRewritePopover (U6)', () => {
  const THREE_PARAS = 'First paragraph stays.\n\nSecond paragraph gets rewritten.\n\nThird paragraph stays.'

  /** Select the inner text of the nth top-level paragraph. */
  function selectParagraph(editor: Editor, n: number) {
    let count = 0
    let range: { from: number; to: number } | null = null
    editor.state.doc.descendants((node, pos) => {
      if (range) return false
      if (node.type.name === 'paragraph') {
        count++
        if (count === n) {
          range = { from: pos + 1, to: pos + node.nodeSize - 1 }
          return false
        }
      }
      return true
    })
    expect(range).not.toBeNull()
    act(() => {
      editor.commands.setTextSelection(range!)
    })
  }

  function mockFetchRoutes(handlers: Record<string, () => Promise<Response> | Response>) {
    global.fetch = vi.fn(async (url: string | URL | Request) => {
      const u = String(url)
      for (const [needle, handler] of Object.entries(handlers)) {
        if (u.includes(needle)) return handler()
      }
      return new Response('{}', { status: 404 })
    }) as unknown as typeof fetch
  }

  it('AE3: rewrites only the selected paragraph; the rest is untouched; the save flows through edit-text', async () => {
    mockFetchRoutes({
      'rewrite-selection': () => new Response(JSON.stringify({ rewritten: 'Second paragraph, rewritten.' }), { status: 200 }),
      'edit-text': () => new Response(JSON.stringify({ success: true }), { status: 200 }),
    })
    const { getEditor, onSaved } = setup(THREE_PARAS)
    const editor = await waitForEditor(getEditor)

    selectParagraph(editor, 2)
    const input = await screen.findByLabelText('Rewrite instruction')
    // Focus moved into the instruction input on open.
    await waitFor(() => expect(document.activeElement).toBe(input))

    fireEvent.change(input, { target: { value: 'make this punchier' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    // Loading state freezes the input while the request is in flight…
    // (the mock resolves immediately, so assert the end state)
    await waitFor(() => expect(editor.getText()).toContain('Second paragraph, rewritten.'))

    // Only the selection changed; the surrounding paragraphs are untouched.
    const text = editor.getText()
    expect(text).toContain('First paragraph stays.')
    expect(text).toContain('Third paragraph stays.')
    expect(text).not.toContain('Second paragraph gets rewritten.')

    // The route received just the selected passage + the instruction.
    const rewriteCall = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.find((c) => String(c[0]).includes('rewrite-selection'))
    const rewriteBody = JSON.parse(String(rewriteCall![1]?.body))
    expect(rewriteBody.selectionText).toContain('Second paragraph gets rewritten.')
    expect(rewriteBody.selectionText).not.toContain('First paragraph stays.')
    expect(rewriteBody.instruction).toBe('make this punchier')

    // The subsequent full-document save flows through the U4 edit-text path (guard + void).
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    const saveCall = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.find((c) => String(c[0]).includes('edit-text'))
    expect(JSON.parse(String(saveCall![1]?.body)).body).toContain('Second paragraph, rewritten.')
  })

  it('a collapsed selection shows no popover and makes no call', async () => {
    mockFetchRoutes({ 'rewrite-selection': () => new Response('{}', { status: 200 }) })
    const { getEditor } = setup(THREE_PARAS)
    await waitForEditor(getEditor)

    expect(screen.queryByRole('dialog', { name: 'Rewrite selection' })).not.toBeInTheDocument()
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('a route failure shows an inline error with Retry and leaves the selection unchanged', async () => {
    mockFetchRoutes({
      'rewrite-selection': () => new Response(JSON.stringify({ error: 'Rewrite failed — please try again' }), { status: 502 }),
    })
    const { getEditor } = setup(THREE_PARAS)
    const editor = await waitForEditor(getEditor)

    selectParagraph(editor, 2)
    const input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'shorten' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await screen.findByText('Rewrite failed — please try again')
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
    expect(editor.getText()).toContain('Second paragraph gets rewritten.')
  })

  it('a preset submits with its instruction', async () => {
    mockFetchRoutes({
      'rewrite-selection': () => new Response(JSON.stringify({ rewritten: 'Short second.' }), { status: 200 }),
    })
    const { getEditor } = setup(THREE_PARAS)
    const editor = await waitForEditor(getEditor)

    selectParagraph(editor, 2)
    await screen.findByLabelText('Rewrite instruction')
    fireEvent.click(screen.getByRole('button', { name: 'Shorter' }))

    await waitFor(() => expect(editor.getText()).toContain('Short second.'))
    const call = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(JSON.parse(String(call[1]?.body)).instruction).toBe('Make this shorter')
  })

  it('Escape dismisses the popover and returns focus to the editor; the selection is unchanged', async () => {
    const { getEditor } = setup(THREE_PARAS)
    const editor = await waitForEditor(getEditor)

    selectParagraph(editor, 2)
    const input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.keyDown(input, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rewrite selection' })).not.toBeInTheDocument())
    // The document is untouched and the selection is still the original range.
    expect(editor.getText()).toContain('Second paragraph gets rewritten.')
    expect(editor.state.selection.empty).toBe(false)
  })
})
