import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Editor } from '@tiptap/core'
import { asFactInventedRefusal, asFactWarning, TextArticleEditor } from './TextArticleEditor'
import { formatSourceFootnote } from '@/lib/content/sources'
import { serializeTextArticleMarkdown } from '@/lib/editor/text-article-editor'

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

beforeEach(() => {
  vi.clearAllMocks()
  // jsdom has no layout engine. ProseMirror's own mousedown handler resolves a document position
  // from viewport coordinates, which needs this to exist at all; returning null makes it bail
  // cleanly. Harmless here — these tests set the selection programmatically and need only the
  // EVENT, which is what the popover's gesture tracking listens to.
  document.elementFromPoint = (() => null) as typeof document.elementFromPoint
})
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

  it('ENG-588: the concurrency token is the body the editor opened with, even after a background re-read', async () => {
    mockSaveResponse(() => Promise.resolve(new Response('{"success":true}', { status: 200 })))
    const { getEditor, rerender } = setup()
    const editor = await waitForEditor(getEditor)
    // The panel re-read the piece (the hourly picture-link refresh) and a colleague had saved.
    rerender(
      <TextArticleEditor contentId="co-1" initialMarkdown={'## A colleague saved this'} onSaved={vi.fn()} onCancel={vi.fn()} />,
    )
    act(() => {
      appendParagraph(editor, 'Extra sentence.')
    })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1))
    const [, init] = (global.fetch as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(JSON.parse(String(init?.body)).baseBody).toBe(INITIAL)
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

  /**
   * Regression: the popover used to open on the FIRST selection change of a drag, which moved
   * focus into its instruction input. A contenteditable that loses focus mid-drag stops extending
   * its selection, so the operator was left with roughly one character and no visible highlight —
   * the whole feature was unusable with a mouse. It only ever worked for gestures that set the
   * range in ONE event (double-click, triple-click, shift-click).
   *
   * jsdom cannot perform a native drag, so these drive the mechanism directly: the button is held
   * (`mousedown`), the selection grows the way a drag grows it, and the assertion is that nothing
   * has stolen focus until the button is released.
   */
  describe('selection is allowed to finish before the popover opens', () => {
    function pressOn(editor: Editor) {
      fireEvent.mouseDown(editor.view.dom)
    }
    function release() {
      fireEvent.mouseUp(window)
    }
    /** Focus is where it was before the press, or in the editor — never in the popover. */
    function expectFocusStaysWithEditor(editor: Editor, before: Element | null) {
      const active = document.activeElement
      expect(active === before || editor.view.dom.contains(active)).toBe(true)
    }

    it('does not open — or take focus — while the mouse button is still down', async () => {
      const { getEditor } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)
      const before = document.activeElement

      pressOn(editor)
      // The drag grows one character at a time, exactly as a real one does.
      selectParagraph(editor, 2)

      expect(screen.queryByRole('dialog', { name: 'Rewrite selection' })).not.toBeInTheDocument()
      // Focus has NOT left for the popover — this is the assertion the bug would fail, and it is
      // what keeps the drag extending the selection. (prosemirror-view 1.43+ focuses the editor
      // itself on press, as a real browser does, so focus may be IN the editor.)
      expectFocusStaysWithEditor(editor, before)
    })

    it('a double-click selects its word without opening the popover until the button comes up (ENG-2429)', async () => {
      // prosemirror-view 1.43+ selects the word INSIDE its own mousedown handler, which runs before
      // the component's. The gesture must already be armed when that selection lands.
      const { getEditor } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)
      const word = editor.view.dom.querySelectorAll('p')[1]
      const at = { clientX: 5, clientY: 5, button: 0 }
      // jsdom has no layout, so point the press inside "Second" by hand.
      const inSecond = editor.view.posAtDOM(word, 0) + 3
      vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos: inSecond, inside: -1 })

      fireEvent.mouseDown(word, at)
      fireEvent.mouseUp(word, at)
      fireEvent.mouseDown(word, at)

      expect(editor.state.selection.empty).toBe(false)
      expect(screen.queryByRole('dialog', { name: 'Rewrite selection' })).not.toBeInTheDocument()

      fireEvent.mouseUp(word, at)
      await screen.findByLabelText('Rewrite instruction')
    })

    it('opens on release, carrying the WHOLE range the drag covered', async () => {
      mockFetchRoutes({
        'rewrite-selection': () => new Response(JSON.stringify({ rewritten: 'Rewritten.' }), { status: 200 }),
      })
      const { getEditor } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)

      pressOn(editor)
      selectParagraph(editor, 2)
      release()

      const input = await screen.findByLabelText('Rewrite instruction')
      await waitFor(() => expect(document.activeElement).toBe(input))

      fireEvent.change(input, { target: { value: 'shorten' } })
      fireEvent.keyDown(input, { key: 'Enter' })

      // The full paragraph was sent, not the first character of it.
      await waitFor(() => expect(global.fetch).toHaveBeenCalled())
      const call = (global.fetch as ReturnType<typeof vi.fn>).mock.calls.find((c) =>
        String(c[0]).includes('rewrite-selection'),
      )
      expect(JSON.parse(String(call![1]?.body)).selectionText).toContain('Second paragraph gets rewritten.')
    })

    it('a keyboard selection held with Shift is left alone until Shift is released', async () => {
      const { getEditor } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)
      const before = document.activeElement

      fireEvent.keyDown(editor.view.dom, { key: 'Shift' })
      selectParagraph(editor, 2)
      expect(screen.queryByRole('dialog', { name: 'Rewrite selection' })).not.toBeInTheDocument()
      expect(document.activeElement).toBe(before)

      fireEvent.keyUp(window, { key: 'Shift' })
      await screen.findByLabelText('Rewrite instruction')
    })

    it('typing a capital into the instruction box neither closes the popover nor wipes the text', async () => {
      // Scope note: this pins the TYPING experience only. It does NOT bind the editor-vs-window
      // keydown scoping its neighbour below covers — under a window-scoped mutation the Shift
      // keyup settles immediately and `update()` no-ops on an unchanged range, so this test stays
      // green either way. The next test is the one that reddens.
      const { getEditor } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)

      pressOn(editor)
      selectParagraph(editor, 2)
      release()
      const input = await screen.findByLabelText('Rewrite instruction')

      // Capitalising a letter fires Shift on the INPUT, not the editor — it must not read as the
      // start of a new selection, and it must not wipe what has been typed.
      fireEvent.change(input, { target: { value: 'Make' } })
      fireEvent.keyDown(input, { key: 'Shift' })
      fireEvent.keyUp(window, { key: 'Shift' })

      expect(screen.getByRole('dialog', { name: 'Rewrite selection' })).toBeInTheDocument()
      expect((screen.getByLabelText('Rewrite instruction') as HTMLInputElement).value).toBe('Make')
    })

    it('Shift held down in the popover does not suppress the next selection', async () => {
      // Why Shift-down is watched on the EDITOR and not the window. Holding Shift to type a capital
      // into the instruction box is not the start of a selection gesture, and a window-scoped
      // listener cannot tell the two apart — it would latch "still selecting" and swallow the next
      // selection the operator makes while that key happens to be down.
      const { getEditor, container } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)

      fireEvent.mouseDown(editor.view.dom)
      selectParagraph(editor, 2)
      fireEvent.mouseUp(window)
      const input = await screen.findByLabelText('Rewrite instruction')

      fireEvent.change(input, { target: { value: 'Shorten' } })
      fireEvent.keyDown(input, { key: 'Shift' }) // held, never released
      selectParagraph(editor, 3)

      // The popover must RESET for the new passage. A latched "still selecting" flag makes the
      // update a no-op, and the old instruction would sit there aimed at a passage nobody chose.
      await waitFor(() => expect((screen.getByLabelText('Rewrite instruction') as HTMLInputElement).value).toBe(''))
      expect(container.querySelector('.rewrite-pending-selection')?.textContent).toBe('Third paragraph stays.')
    })

    it('a release with nothing selected opens nothing', async () => {
      const { getEditor } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)

      pressOn(editor)
      release()

      expect(screen.queryByRole('dialog', { name: 'Rewrite selection' })).not.toBeInTheDocument()
    })

    /**
     * The two channels are independent, and a shift-drag drives BOTH at once — press, hold Shift,
     * drag to extend. A single shared flag was cleared by whichever release landed first, so
     * letting go of Shift settled a gesture whose mouse button was still down: the popover opened
     * on the partial range and took focus, which is defect 1 reached through a narrower gesture.
     */
    it('a shift-drag is not settled by the Shift release — the mouse button still owns it', async () => {
      const { getEditor } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)
      const before = document.activeElement

      fireEvent.keyDown(editor.view.dom, { key: 'Shift' })
      pressOn(editor)
      selectParagraph(editor, 2)

      // Shift comes up first — the natural order, since Shift only modifies the initial click.
      fireEvent.keyUp(window, { key: 'Shift' })
      expect(screen.queryByRole('dialog', { name: 'Rewrite selection' })).not.toBeInTheDocument()
      expectFocusStaysWithEditor(editor, before)

      release()
      await screen.findByLabelText('Rewrite instruction')
    })

    it('and not by the mouse release either, while Shift is still down', async () => {
      const { getEditor } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)

      fireEvent.keyDown(editor.view.dom, { key: 'Shift' })
      pressOn(editor)
      selectParagraph(editor, 2)

      release()
      expect(screen.queryByRole('dialog', { name: 'Rewrite selection' })).not.toBeInTheDocument()

      fireEvent.keyUp(window, { key: 'Shift' })
      await screen.findByLabelText('Rewrite instruction')
    })

    /**
     * Every way a press can arrive without the release we are waiting for. Each one used to latch
     * the flag true for the life of the component, silently killing the rewrite feature — the same
     * invisible failure this component was written to fix, one layer down.
     */
    describe('a press whose release never comes does not kill the feature', () => {
      it('a right-click never arms the gesture in the first place', async () => {
        const { getEditor } = setup(THREE_PARAS)
        const editor = await waitForEditor(getEditor)

        fireEvent.mouseDown(editor.view.dom, { button: 2 })
        selectParagraph(editor, 2)

        await screen.findByLabelText('Rewrite instruction')
      })

      // macOS Ctrl+click is button 0 AND opens the context menu, so the button filter alone
      // cannot cover it.
      it('the context menu releases a gesture the primary button armed', async () => {
        const { getEditor } = setup(THREE_PARAS)
        const editor = await waitForEditor(getEditor)

        pressOn(editor)
        fireEvent.contextMenu(window)
        selectParagraph(editor, 2)

        await screen.findByLabelText('Rewrite instruction')
      })

      // Article bodies carry in-body images and the Image node is draggable: ProseMirror hands the
      // press to native drag-and-drop, and no mouseup ever follows.
      it('a native drag ends the gesture', async () => {
        const { getEditor } = setup(THREE_PARAS)
        const editor = await waitForEditor(getEditor)

        pressOn(editor)
        fireEvent.dragEnd(window)
        selectParagraph(editor, 2)

        await screen.findByLabelText('Rewrite instruction')
      })

      it('losing the window mid-gesture ends it', async () => {
        const { getEditor } = setup(THREE_PARAS)
        const editor = await waitForEditor(getEditor)

        pressOn(editor)
        fireEvent.blur(window)
        selectParagraph(editor, 2)

        await screen.findByLabelText('Rewrite instruction')
      })

      // Recovery is not a finished selection: it must clear the latch WITHOUT opening anything.
      it('but recovery itself never opens the popover', async () => {
        const { getEditor } = setup(THREE_PARAS)
        const editor = await waitForEditor(getEditor)

        pressOn(editor)
        selectParagraph(editor, 2)
        fireEvent.contextMenu(window)

        expect(screen.queryByRole('dialog', { name: 'Rewrite selection' })).not.toBeInTheDocument()
      })
    })
  })

  describe('the passage stays visible after focus leaves the article', () => {
    it('marks the passage the popover is about, so it stays visible once focus leaves', async () => {
      const { getEditor, container } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)

      fireEvent.mouseDown(editor.view.dom)
      selectParagraph(editor, 2)
      fireEvent.mouseUp(window)
      await screen.findByLabelText('Rewrite instruction')

      // Focus is in the input, where the browser paints no selection — so this mark is the only
      // thing telling the operator which passage they are instructing a rewrite of.
      const marked = container.querySelector('.rewrite-pending-selection')
      expect(marked).not.toBeNull()
      expect(marked?.textContent).toBe('Second paragraph gets rewritten.')
    })

    it('follows the live selection rather than a stale range', async () => {
      const { getEditor, container } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)

      fireEvent.mouseDown(editor.view.dom)
      selectParagraph(editor, 2)
      fireEvent.mouseUp(window)
      await screen.findByLabelText('Rewrite instruction')

      fireEvent.mouseDown(editor.view.dom)
      selectParagraph(editor, 3)
      fireEvent.mouseUp(window)

      await waitFor(() =>
        expect(container.querySelector('.rewrite-pending-selection')?.textContent).toBe('Third paragraph stays.'),
      )
    })

    it('marking a passage does NOT dirty the document', async () => {
      // Highlighting a sentence must leave the article untouched. This failed on `main` before
      // any of this branch's changes: Tiptap appends an empty trailing paragraph on the first
      // transaction — after `onCreate` captured the dirty baseline — so a pure selection reported
      // the article as edited and Cancel demanded a discard confirmation on work nobody had done.
      // It also guards the mark itself: derive it from state, never from a dispatched transaction.
      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
      const { getEditor, onCancel, onDirtyChange } = setup() // INITIAL — carries the Sources block
      const editor = await waitForEditor(getEditor)

      fireEvent.mouseDown(editor.view.dom)
      selectParagraph(editor, 1)
      fireEvent.mouseUp(window)
      await screen.findByLabelText('Rewrite instruction')

      expect(onDirtyChange).not.toHaveBeenCalledWith(true)
      fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
      expect(confirmSpy).not.toHaveBeenCalled()
      expect(onCancel).toHaveBeenCalledTimes(1)
    })

    it('and the widening stops at whitespace — an empty trailing paragraph is clean, typed text is not', async () => {
      // The exact WIDTH of the `trimEnd()` comparison, pinned from both sides. It has to ignore a
      // trailing empty paragraph, because that is the Tiptap artifact the test above depends on.
      // It must not ignore one character more: the end of the document is precisely where a
      // too-wide comparison would drop real work, since `handleCancel` gates the discard prompt on
      // this flag alone. Widen the comparison past whitespace and the second half reddens.
      const { getEditor, onDirtyChange } = setup()
      const editor = await waitForEditor(getEditor)

      act(() => {
        editor.commands.insertContentAt(editor.state.doc.content.size, { type: 'paragraph' })
      })
      expect(onDirtyChange).not.toHaveBeenCalledWith(true)

      act(() => {
        appendParagraph(editor, 'A closing line the operator typed.')
      })
      await waitFor(() => expect(onDirtyChange).toHaveBeenCalledWith(true))
    })

    it('does not mark anything when there is no selection', async () => {
      const { getEditor, container } = setup(THREE_PARAS)
      await waitForEditor(getEditor)
      expect(container.querySelector('.rewrite-pending-selection')).toBeNull()
    })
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

  // ── ENG-227 U3: the flagged state (R12) ──────────────────────────────────────────────────────

  /** A passage carrying a figure, so a rewrite has something to preserve or invent. */
  const FIGURE_PARAS = 'First paragraph stays.\n\nAssets reached RM3.06bn.\n\nThird paragraph stays.'
  const REFUSAL = (figures: string[]) =>
    new Response(
      JSON.stringify({
        error: `This rewrite introduces figures the passage did not contain: ${figures.join(', ')}.`,
        code: 'fact_invented',
        invented_numbers: figures,
      }),
      { status: 422 },
    )

  /** Bodies posted to the rewrite route, in call order. */
  const rewriteBodies = () =>
    (global.fetch as ReturnType<typeof vi.fn>).mock.calls
      .filter((c) => String(c[0]).includes('rewrite-selection'))
      .map((c) => JSON.parse(String(c[1]?.body)) as Record<string, unknown>)

  async function flagIt(figures: string[], initial = FIGURE_PARAS) {
    const utils = setup(initial)
    const editor = await waitForEditor(utils.getEditor)
    selectParagraph(editor, 2)
    const input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'tighten this' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await screen.findByRole('button', { name: 'Rewrite again, unchecked' })
    return { ...utils, editor }
  }

  it('a 422 fact_invented response names the figure, offers both actions, and inserts nothing', async () => {
    mockFetchRoutes({ 'rewrite-selection': () => REFUSAL(['RM3.1bn']) })
    const { editor } = await flagIt(['RM3.1bn'])

    expect(screen.getByRole('alert')).toHaveTextContent('RM3.1bn')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rewrite again, unchecked' })).toBeInTheDocument()
    // The refusal withheld the text and the editor inserted nothing.
    expect(editor.getText()).toContain('Assets reached RM3.06bn.')
    expect(editor.getText()).not.toContain('RM3.1bn')
    // The decision is reachable from the keyboard without hunting for it.
    //
    // AWAITED, like the two other focus assertions in this file (the input ones above). The focus is
    // set in an effect — `if (phase.kind === 'flagged') firstActionRef.current?.focus()` — while the
    // `findByRole` that got us here resolves as soon as the button is in the DOM, one beat earlier.
    // A bare `expect` therefore asserts on a render that has not finished settling, and it lost that
    // race on CI (unit run 33595739915) while passing everywhere with more headroom: the assertion
    // saw the rewrite input still focused. Waiting for the effect is what the test always meant.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Retry' })),
    )
  })

  it('AE19: a refusal carrying three invented figures renders all three', async () => {
    mockFetchRoutes({ 'rewrite-selection': () => REFUSAL(['40', '12%', 'RM3.1bn']) })
    await flagIt(['40', '12%', 'RM3.1bn'])

    const alert = screen.getByRole('alert')
    for (const figure of ['40', '12%', 'RM3.1bn']) expect(alert).toHaveTextContent(figure)
  })

  it('the flagged row carries role="alert"; the plain 502 error row does not', async () => {
    mockFetchRoutes({ 'rewrite-selection': () => REFUSAL(['RM3.1bn']) })
    const { unmount } = await flagIt(['RM3.1bn'])
    expect(screen.getByRole('alert')).toHaveTextContent('RM3.1bn')
    unmount()

    mockFetchRoutes({
      'rewrite-selection': () => new Response(JSON.stringify({ error: 'Rewrite failed — please try again' }), { status: 502 }),
    })
    const { getEditor } = setup(FIGURE_PARAS)
    const editor = await waitForEditor(getEditor)
    selectParagraph(editor, 2)
    const input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'tighten this' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await screen.findByText('Rewrite failed — please try again')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Rewrite again, unchecked' })).not.toBeInTheDocument()
  })

  it('rewrite-again-unchecked re-submits WITH the acknowledgement and inserts the returned text', async () => {
    let call = 0
    mockFetchRoutes({
      'rewrite-selection': () =>
        ++call === 1
          ? REFUSAL(['RM3.1bn'])
          : new Response(JSON.stringify({ rewritten: 'Assets reached RM3.1bn.' }), { status: 200 }),
    })
    const { editor } = await flagIt(['RM3.1bn'])

    fireEvent.click(screen.getByRole('button', { name: 'Rewrite again, unchecked' }))
    await waitFor(() => expect(editor.getText()).toContain('Assets reached RM3.1bn.'))

    const bodies = rewriteBodies()
    expect(bodies).toHaveLength(2)
    // ONLY the override action carries it — the first, plain submit did not.
    expect(bodies[0]).not.toHaveProperty('fact_check_override')
    expect(bodies[1].fact_check_override).toBe(true)
    expect(bodies[1].instruction).toBe('tighten this')
  })

  it('AE18: an acknowledged result that still carries a warning renders it alongside the inserted text', async () => {
    let call = 0
    mockFetchRoutes({
      'rewrite-selection': () =>
        ++call === 1
          ? REFUSAL(['RM3.1bn'])
          : new Response(
              JSON.stringify({
                rewritten: 'Assets reached RM3.1bn.',
                factWarning: {
                  message: 'This rewrite still introduces figures the passage did not contain: RM3.1bn.',
                  invented_numbers: ['RM3.1bn'],
                },
              }),
              { status: 200 },
            ),
    })
    const { editor } = await flagIt(['RM3.1bn'])
    fireEvent.click(screen.getByRole('button', { name: 'Rewrite again, unchecked' }))

    await waitFor(() => expect(editor.getText()).toContain('Assets reached RM3.1bn.'))
    // The warning survives the swap and names the figure, beside the text now in the document.
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('RM3.1bn'))
    expect(screen.queryByRole('button', { name: 'Rewrite again, unchecked' })).not.toBeInTheDocument()
  })

  it('a warning with no figures — the check did not run — still renders its message', async () => {
    mockFetchRoutes({
      'rewrite-selection': () =>
        new Response(
          JSON.stringify({
            rewritten: 'Assets reached RM3.06bn.',
            factWarning: { message: 'The fact check did not run on this rewrite.', invented_numbers: [] },
          }),
          { status: 200 },
        ),
    })
    const { getEditor } = setup(FIGURE_PARAS)
    const editor = await waitForEditor(getEditor)
    selectParagraph(editor, 2)
    const input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'tighten this' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await screen.findByText('The fact check did not run on this rewrite.')
  })

  it('a warning is cleared when the passage it described is itself rewritten clean', async () => {
    let call = 0
    mockFetchRoutes({
      'rewrite-selection': () =>
        ++call === 1
          ? new Response(
              JSON.stringify({
                rewritten: 'Assets reached RM3.1bn.',
                factWarning: { message: 'still introduces figures', invented_numbers: ['RM3.1bn'] },
              }),
              { status: 200 },
            )
          : // The SAME passage again, and this time the figure is gone from the document.
            new Response(JSON.stringify({ rewritten: 'Assets grew strongly.' }), { status: 200 }),
    })
    const { getEditor } = setup(FIGURE_PARAS)
    const editor = await waitForEditor(getEditor)
    selectParagraph(editor, 2)
    let input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'tighten this' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('RM3.1bn'))

    selectParagraph(editor, 2)
    input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'drop the figure' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(editor.getText()).toContain('Assets grew strongly.'))
    expect(editor.getText()).not.toContain('RM3.1bn')
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  /**
   * The other half, and the one that was wrong. A warning describes a figure sitting in the
   * document; a clean rewrite of a DIFFERENT passage says nothing about it. Retracting it there is
   * the same defect as clearing on submit — the operator is left holding an accepted invented
   * figure with nothing on screen saying so.
   */
  it('a warning SURVIVES a clean rewrite of a different passage — its figure is still in the document', async () => {
    let call = 0
    mockFetchRoutes({
      'rewrite-selection': () =>
        ++call === 1
          ? new Response(
              JSON.stringify({
                rewritten: 'Assets reached RM3.1bn.',
                factWarning: { message: 'still introduces figures', invented_numbers: ['RM3.1bn'] },
              }),
              { status: 200 },
            )
          : new Response(JSON.stringify({ rewritten: 'Third paragraph, tightened.' }), { status: 200 }),
    })
    const { getEditor } = setup(FIGURE_PARAS)
    const editor = await waitForEditor(getEditor)
    selectParagraph(editor, 2)
    let input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'tighten this' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('RM3.1bn'))

    selectParagraph(editor, 3)
    input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'tighten this too' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(editor.getText()).toContain('Third paragraph, tightened.'))
    // RM3.1bn is still in paragraph 2, so the warning about it is still true.
    expect(editor.getText()).toContain('RM3.1bn')
    expect(screen.getByRole('alert')).toHaveTextContent('RM3.1bn')
  })

  it('a warning SURVIVES a failed retry — the text it describes is still in the document', async () => {
    let call = 0
    mockFetchRoutes({
      'rewrite-selection': () =>
        ++call === 1
          ? new Response(
              JSON.stringify({
                rewritten: 'Assets reached RM3.1bn.',
                factWarning: { message: 'still introduces figures', invented_numbers: ['RM3.1bn'] },
              }),
              { status: 200 },
            )
          : new Response(JSON.stringify({ error: 'Rewrite failed — please try again' }), { status: 502 }),
    })
    const { getEditor } = setup(FIGURE_PARAS)
    const editor = await waitForEditor(getEditor)
    selectParagraph(editor, 2)
    let input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'tighten this' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('RM3.1bn'))

    selectParagraph(editor, 3)
    input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'tighten this too' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    await screen.findByText('Rewrite failed — please try again')

    // Nothing was swapped, so the warned passage stands — and so must its warning.
    expect(editor.getText()).toContain('Assets reached RM3.1bn.')
    expect(screen.getByRole('alert')).toHaveTextContent('RM3.1bn')
  })

  it('the inserted text matches the text the route returned — clean path and overridden path', async () => {
    const RETURNED = 'Assets reached RM3.06bn in the period under review.'
    mockFetchRoutes({ 'rewrite-selection': () => new Response(JSON.stringify({ rewritten: RETURNED }), { status: 200 }) })
    const clean = setup(FIGURE_PARAS)
    const cleanEditor = await waitForEditor(clean.getEditor)
    selectParagraph(cleanEditor, 2)
    let input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'tighten this' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    // Byte-for-byte in the serialized document, on the path where the verdict is load-bearing.
    await waitFor(() => expect(serializeTextArticleMarkdown(cleanEditor)).toContain(RETURNED))
    clean.unmount()

    let call = 0
    const OVERRIDDEN = 'Assets reached RM3.1bn in the period under review.'
    mockFetchRoutes({
      'rewrite-selection': () =>
        ++call === 1 ? REFUSAL(['RM3.1bn']) : new Response(JSON.stringify({ rewritten: OVERRIDDEN }), { status: 200 }),
    })
    const { editor } = await flagIt(['RM3.1bn'])
    fireEvent.click(screen.getByRole('button', { name: 'Rewrite again, unchecked' }))
    await waitFor(() => expect(serializeTextArticleMarkdown(editor)).toContain(OVERRIDDEN))
  })

  it('a GFM table round-trips into the document — figures cluster in tables', async () => {
    const TABLE = '| Year | Revenue |\n| --- | --- |\n| 2024 | RM3.06bn |'
    mockFetchRoutes({ 'rewrite-selection': () => new Response(JSON.stringify({ rewritten: TABLE }), { status: 200 }) })
    const { getEditor, container } = setup(FIGURE_PARAS)
    const editor = await waitForEditor(getEditor)
    selectParagraph(editor, 2)
    const input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'make this a table' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await waitFor(() => expect(container.querySelector('.ProseMirror table')).not.toBeNull())
    expect(editor.getText()).toContain('RM3.06bn')
  })

  it('a preset-initiated rewrite that is flagged can be overridden, replaying the PRESET instruction', async () => {
    let call = 0
    mockFetchRoutes({
      'rewrite-selection': () =>
        ++call === 1
          ? REFUSAL(['RM3.1bn'])
          : new Response(JSON.stringify({ rewritten: 'Assets reached RM3.1bn.' }), { status: 200 }),
    })
    const { getEditor } = setup(FIGURE_PARAS)
    const editor = await waitForEditor(getEditor)
    selectParagraph(editor, 2)
    await screen.findByLabelText('Rewrite instruction')
    // A preset never calls setInstruction, so the input stays empty — a retry reading the input
    // would submit nothing and the override would be unreachable from this entry point.
    fireEvent.click(screen.getByRole('button', { name: 'Shorter' }))

    await screen.findByRole('button', { name: 'Rewrite again, unchecked' })
    fireEvent.click(screen.getByRole('button', { name: 'Rewrite again, unchecked' }))
    await waitFor(() => expect(editor.getText()).toContain('Assets reached RM3.1bn.'))

    const bodies = rewriteBodies()
    expect(bodies).toHaveLength(2)
    expect(bodies[1].instruction).toBe('Make this shorter')
    expect(bodies[1].fact_check_override).toBe(true)
  })

  it('the presets are hidden while flagged, and a later preset carries NO acknowledgement', async () => {
    mockFetchRoutes({ 'rewrite-selection': () => REFUSAL(['RM3.1bn']) })
    const { editor } = await flagIt(['RM3.1bn'])
    expect(screen.queryByRole('button', { name: 'Shorter' })).not.toBeInTheDocument()

    // A fresh selection clears the flagged state and brings the presets back.
    selectParagraph(editor, 3)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Rewrite again, unchecked' })).not.toBeInTheDocument())
    fireEvent.click(await screen.findByRole('button', { name: 'Shorter' }))

    await waitFor(() => expect(rewriteBodies()).toHaveLength(2))
    expect(rewriteBodies()[1]).not.toHaveProperty('fact_check_override')
  })

  it('Escape from the flagged state closes the popover and leaves the passage untouched', async () => {
    mockFetchRoutes({ 'rewrite-selection': () => REFUSAL(['RM3.1bn']) })
    const { getEditor } = setup(FIGURE_PARAS)
    const editor = await waitForEditor(getEditor)
    selectParagraph(editor, 2)
    await screen.findByLabelText('Rewrite instruction')
    fireEvent.click(screen.getByRole('button', { name: 'Shorter' }))

    const override = await screen.findByRole('button', { name: 'Rewrite again, unchecked' })
    // Focus is on an ACTION, not the input — an input-bound Escape handler would never fire here.
    fireEvent.keyDown(override, { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rewrite selection' })).not.toBeInTheDocument())
    expect(editor.getText()).toContain('Assets reached RM3.06bn.')
    expect(editor.getText()).not.toContain('RM3.1bn')
  })

  it('a new selection clears the flagged state', async () => {
    mockFetchRoutes({ 'rewrite-selection': () => REFUSAL(['RM3.1bn']) })
    const { editor } = await flagIt(['RM3.1bn'])

    selectParagraph(editor, 3)
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(await screen.findByLabelText('Rewrite instruction')).toBeInTheDocument()
  })

  it('a 422 missing `code` falls through to the plain error path', async () => {
    mockFetchRoutes({
      'rewrite-selection': () =>
        new Response(JSON.stringify({ error: 'Something else went wrong', invented_numbers: ['RM3.1bn'] }), { status: 422 }),
    })
    const { getEditor } = setup(FIGURE_PARAS)
    const editor = await waitForEditor(getEditor)
    selectParagraph(editor, 2)
    const input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'tighten this' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    await screen.findByText('Something else went wrong')
    expect(screen.queryByRole('button', { name: 'Rewrite again, unchecked' })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(editor.getText()).toContain('Assets reached RM3.06bn.')
  })

  it('a coded refusal with an EMPTY figure list falls through to the plain error path', async () => {
    mockFetchRoutes({
      'rewrite-selection': () =>
        new Response(JSON.stringify({ error: 'Refused', code: 'fact_invented', invented_numbers: [] }), { status: 422 }),
    })
    const { getEditor } = setup(FIGURE_PARAS)
    const editor = await waitForEditor(getEditor)
    selectParagraph(editor, 2)
    const input = await screen.findByLabelText('Rewrite instruction')
    fireEvent.change(input, { target: { value: 'tighten this' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    // A flagged state that names no figure is exactly the mysterious refusal R9 exists to prevent.
    await screen.findByText('Refused')
    expect(screen.queryByRole('button', { name: 'Rewrite again, unchecked' })).not.toBeInTheDocument()
  })
})

describe('asFactInventedRefusal / asFactWarning (U3, KTD7)', () => {
  it('reads a well-formed refusal and rejects everything else', () => {
    expect(asFactInventedRefusal({ code: 'fact_invented', invented_numbers: ['RM3.1bn'] })).toEqual({
      figures: ['RM3.1bn'],
    })
    expect(asFactInventedRefusal({ invented_numbers: ['RM3.1bn'] })).toBeNull()
    expect(asFactInventedRefusal({ code: 'other', invented_numbers: ['RM3.1bn'] })).toBeNull()
    expect(asFactInventedRefusal({ code: 'fact_invented' })).toBeNull()
    expect(asFactInventedRefusal({ code: 'fact_invented', invented_numbers: [] })).toBeNull()
    expect(asFactInventedRefusal({ code: 'fact_invented', invented_numbers: 'RM3.1bn' })).toBeNull()
  })

  it('drops non-string figures rather than rendering them', () => {
    expect(asFactInventedRefusal({ code: 'fact_invented', invented_numbers: [null, 'RM3.1bn', 7] })).toEqual({
      figures: ['RM3.1bn'],
    })
  })

  it('reads a warning, including a figure-less one, and rejects a message-less shape', () => {
    expect(asFactWarning({ factWarning: { message: 'did not run', invented_numbers: [] } })).toEqual({
      message: 'did not run',
      figures: [],
    })
    expect(asFactWarning({ factWarning: { invented_numbers: ['RM3.1bn'] } })).toBeNull()
    expect(asFactWarning({ factWarning: { message: '   ' } })).toBeNull()
    expect(asFactWarning({})).toBeNull()
    expect(asFactWarning({ factWarning: 'nope' })).toBeNull()
  })
})
