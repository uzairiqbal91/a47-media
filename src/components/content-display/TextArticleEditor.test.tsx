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

    it('does not open — or take focus — while the mouse button is still down', async () => {
      const { getEditor } = setup(THREE_PARAS)
      const editor = await waitForEditor(getEditor)
      const before = document.activeElement

      pressOn(editor)
      // The drag grows one character at a time, exactly as a real one does.
      selectParagraph(editor, 2)

      expect(screen.queryByRole('dialog', { name: 'Rewrite selection' })).not.toBeInTheDocument()
      // Focus has NOT moved — this is the assertion the bug would fail, and it is what keeps the
      // browser extending the selection.
      expect(document.activeElement).toBe(before)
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
      expect(document.activeElement).toBe(before)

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
})
