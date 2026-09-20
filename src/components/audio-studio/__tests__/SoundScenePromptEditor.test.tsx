import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioReferenceNode, AudioTimingNode, editorToPromptParts, canInsertReference, getSuggestionMenuPosition, getSuggestionPosition, SoundScenePromptEditor } from '../SoundScenePromptEditor'

afterEach(() => vi.unstubAllGlobals())

describe('structured Sound Scene prompt', () => {
  it('positions a prompt menu beside the active cursor instead of beneath the editor', () => {
    const cursor = { top: 160, bottom: 184, left: 96 }
    expect(getSuggestionMenuPosition(cursor, 200)).toEqual({ top: 192, left: 96, maxHeight: 560 })
  })
  it('keeps a reference menu below a lower-half cursor when it fits there', () => {
    const cursor = { top: 640, bottom: 660, left: 96 }
    expect(getSuggestionMenuPosition(cursor, 80)).toEqual({ top: 668, left: 96, maxHeight: 84 })
  })
  it('flips a reference menu above a lower-half cursor when it cannot fit below', () => {
    const cursor = { top: 640, bottom: 660, left: 96 }
    expect(getSuggestionMenuPosition(cursor, 300)).toEqual({ bottom: 136, left: 96, maxHeight: 616 })
  })
  it('keeps a reference menu within the right viewport margin', () => {
    const cursor = { top: 160, bottom: 184, left: 900 }
    expect(getSuggestionMenuPosition(cursor, 200)).toEqual({ top: 192, left: 624, maxHeight: 560 })
  })
  it('uses the editor cursor when the suggestion decoration has no rectangle', () => {
    const props = {
      clientRect: () => null,
      range: { from: 4, to: 5 },
      editor: { view: { coordsAtPos: () => ({ top: 160, bottom: 184, left: 96 }) } },
    }
    expect(getSuggestionPosition(props as never)).toEqual({ top: 192, left: 96, maxHeight: 560 })
  })
  it('repositions the open reference menu when the visual viewport pans', async () => {
    const addEventListener = vi.fn()
    const removeEventListener = vi.fn()
    vi.stubGlobal('visualViewport', { addEventListener, removeEventListener })
    render(<SoundScenePromptEditor onChange={() => {}} />)
    const textbox = await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    textbox.focus()
    await userEvent.type(textbox, '@', { skipClick: true })
    await screen.findByRole('region', { name: 'Audio references' })
    expect(addEventListener).toHaveBeenCalledWith('scroll', expect.any(Function))
  })
  it('keeps stable identities through text edits and removes them when the atom is deleted', () => {
    const editor = new Editor({ extensions: [StarterKit, AudioReferenceNode, AudioTimingNode], content: { type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'Use ' }, { type: 'audioReference', attrs: { referenceKey: 'stock-voice:alice', label: 'Alice' } },
    ] }] } })
    editor.commands.insertContentAt(1, 'New ')
    expect(editorToPromptParts(editor.getJSON())).toEqual([{ type: 'text', text: 'New Use ' }, { type: 'reference', referenceKey: 'stock-voice:alice' }])
    expect(editor.schema.nodes.audioReference.spec.atom).toBe(true)
    editor.commands.deleteRange({ from: 9, to: 10 })
    expect(editorToPromptParts(editor.getJSON())).toEqual([{ type: 'text', text: 'New Use ' }])
    editor.destroy()
  })
  it('allows repeated mentions but blocks a fourth unique reference', () => {
    const parts = ['a', 'b', 'c'].map(referenceKey => ({ type: 'reference' as const, referenceKey }))
    expect(canInsertReference(parts, 'b')).toBe(true)
    expect(canInsertReference(parts, 'd')).toBe(false)
  })
  it('serializes structured timing windows without interpreting visible @ text', () => {
    expect(editorToPromptParts({ type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: '@Alice ' }, { type: 'audioTiming', attrs: { startMilliseconds: 1200, endMilliseconds: 2500 } },
    ] }] })).toEqual([{ type: 'text', text: '@Alice ' }, { type: 'timing', startMilliseconds: 1200, endMilliseconds: 2500 }])
  })
  it('opens grouped results from @ and emits one selection for repeated atoms', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: [
      { referenceKey: 'stock-voice:alice', label: 'Alice', kind: 'stock-voice', group: 'My Voices', durationSeconds: 10, previewUrl: '/signed.mp3', requiresClip: false },
    ] }) }))
    const onChange = vi.fn()
    const view = render(<SoundScenePromptEditor onChange={onChange} />)
    const textbox = await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    textbox.focus()
    await userEvent.type(textbox, '@', { skipClick: true })
    expect(await screen.findByText('My Voices')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Use Alice' }))
    await waitFor(() => expect(view.container.querySelectorAll('[data-reference-key]')).toHaveLength(1))
    textbox.focus()
    await userEvent.type(textbox, '@', { skipClick: true })
    fireEvent.click(await screen.findByRole('button', { name: 'Use Alice' }))
    await waitFor(() => expect(view.container.querySelectorAll('[data-reference-key]')).toHaveLength(2))
    expect(onChange.mock.calls.at(-1)![0].references).toEqual([{ referenceKey: 'stock-voice:alice', clipStartSeconds: 0, clipDurationSeconds: 10 }])
    expect(onChange.mock.calls.at(-1)![0].parts.filter((part: { type: string }) => part.type === 'reference')).toHaveLength(2)
  })
  it('explains the keyboard shortcuts without rendering a separate reference button', async () => {
    render(<SoundScenePromptEditor onChange={() => {}} />)
    expect(await screen.findByText(/Use @ to add up to three audio references, or \/ to add timing\./)).toBeVisible()
    expect(screen.queryByRole('button', { name: '@ Add reference' })).not.toBeInTheDocument()
  })
  it('shows only Insert timing for slash and keeps it disabled by default', async () => {
    render(<SoundScenePromptEditor onChange={() => {}} />)
    const textbox = await screen.findByRole('textbox')
    textbox.focus()
    await userEvent.type(textbox, '/', { skipClick: true })
    expect(await screen.findByRole('menuitem', { name: 'Insert timing' })).toBeDisabled()
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  })
  it('preselects the compact Insert timing command when slash opens', async () => {
    render(<SoundScenePromptEditor timingEnabled onChange={() => {}} />)
    const textbox = await screen.findByRole('textbox')
    textbox.focus()
    await userEvent.type(textbox, '/', { skipClick: true })
    const command = await screen.findByRole('menuitem', { name: 'Insert timing' })
    expect(command).toHaveFocus()
    expect(command).toHaveClass('text-sm')
  })
  it('replaces slash with inline timing fields that accept only one decimal place', async () => {
    const onChange = vi.fn()
    render(<SoundScenePromptEditor timingEnabled onChange={onChange} />)
    const textbox = await screen.findByRole('textbox')
    textbox.focus()
    await userEvent.type(textbox, '/', { skipClick: true })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Insert timing' }))
    const start = await screen.findByRole('textbox', { name: 'Start time in seconds' })
    const end = screen.getByRole('textbox', { name: 'End time in seconds' })
    expect(start).toHaveAttribute('style', expect.stringContaining('field-sizing: content'))
    expect(end).toHaveAttribute('style', expect.stringContaining('field-sizing: content'))
    await waitFor(() => expect(start).toHaveFocus())
    await userEvent.type(start, 'a2.55')
    await userEvent.type(end, '8')
    expect(start).toHaveValue('2.5')
    expect(end).toHaveValue('8')
    expect(screen.queryByRole('button', { name: 'Add timing' })).not.toBeInTheDocument()
    expect(onChange.mock.calls.at(-1)![0].parts).toEqual([{ type: 'timing', startMilliseconds: 2500, endMilliseconds: 8000 }])
  })
  it('hydrates saved reference and timing atoms without losing their metadata on edit', async () => {
    const onChange = vi.fn()
    const initialDraft = {
      parts: [
        { type: 'text' as const, text: 'Use ' },
        { type: 'reference' as const, referenceKey: 'stock-voice:ilmu-male-1' },
        { type: 'text' as const, text: '. ' },
        { type: 'timing' as const, startMilliseconds: 2_000, endMilliseconds: 12_000 },
        { type: 'text' as const, text: 'Narrator speaks.' },
      ],
      references: [{ referenceKey: 'stock-voice:ilmu-male-1', clipStartSeconds: 0, clipDurationSeconds: 3 }],
      referenceLabels: { 'stock-voice:ilmu-male-1': 'Malaysian Male' },
      text: 'Use @Malaysian Male. 2.0s–12.0s Narrator speaks.',
    }

    const view = render(<SoundScenePromptEditor timingEnabled initialDraft={initialDraft} onChange={onChange} />)
    expect(await screen.findByText('@Malaysian Male')).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Start time in seconds' })).toHaveValue('2')
    expect(screen.getByRole('textbox', { name: 'End time in seconds' })).toHaveValue('12')
    expect(view.container.querySelectorAll('[data-reference-key="stock-voice:ilmu-male-1"]')).toHaveLength(1)

    const textbox = screen.getByRole('textbox', { name: 'Describe your sound scene' })
    textbox.focus()
    await userEvent.type(textbox, '!', { skipClick: true })
    await waitFor(() => expect(onChange.mock.calls.at(-1)![0]).toMatchObject({ references: initialDraft.references }))
    expect(onChange.mock.calls.at(-1)![0].parts).toEqual(expect.arrayContaining([
      { type: 'reference', referenceKey: 'stock-voice:ilmu-male-1' },
      { type: 'timing', startMilliseconds: 2_000, endMilliseconds: 12_000 },
    ]))
  })
  it('blocks a fourth unique insertion and removes deleted references from submitted selections', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: ['Alice', 'Bob', 'Carol', 'David'].map(label => ({
      referenceKey: `stock-voice:${label.toLowerCase()}`, label, kind: 'stock-voice', group: 'My Voices', durationSeconds: 10, previewUrl: '/signed.mp3', requiresClip: false,
    })) }) }))
    const onChange = vi.fn()
    render(<SoundScenePromptEditor onChange={onChange} />)
    const textbox = await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    for (const label of ['Alice', 'Bob', 'Carol', 'David']) {
      textbox.focus()
      await userEvent.type(textbox, '@', { skipClick: true })
      fireEvent.click(await screen.findByRole('button', { name: `Use ${label}` }))
    }
    expect(screen.getByRole('alert')).toHaveTextContent('three unique')
    expect(onChange.mock.calls.at(-1)![0].references).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Close audio references' }))
    textbox.innerHTML = '<p>Rain</p>'
    fireEvent.input(textbox)
    await waitFor(() => expect(onChange.mock.calls.at(-1)![0].references).toEqual([]))
  })
  it('restores clip metadata when deleting a reference is undone', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: [{
      referenceKey: 'stock-voice:alice', label: 'Alice', kind: 'stock-voice', group: 'My Voices', durationSeconds: 10, previewUrl: '/signed.mp3', requiresClip: false,
    }] }) }))
    const onChange = vi.fn()
    render(<SoundScenePromptEditor onChange={onChange} />)
    const textbox = await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    textbox.focus()
    await userEvent.type(textbox, '@', { skipClick: true })
    fireEvent.click(await screen.findByRole('button', { name: 'Use Alice' }))
    await new Promise(resolve => setTimeout(resolve, 550))
    textbox.innerHTML = '<p>Rain</p>'
    fireEvent.input(textbox)
    await waitFor(() => expect(onChange.mock.calls.at(-1)![0].references).toEqual([]))
    textbox.focus()
    fireEvent.keyDown(textbox, { key: 'z', ctrlKey: true })
    await waitFor(() => expect(onChange.mock.calls.at(-1)![0].references).toEqual([{ referenceKey: 'stock-voice:alice', clipStartSeconds: 0, clipDurationSeconds: 10 }]))
  })
  it('replaces an earlier clip when the same reference is deleted and selected again', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: [{
      referenceKey: 'stock-voice:alice', label: 'Alice', kind: 'stock-voice', group: 'My Voices', durationSeconds: 70, previewUrl: '/signed.mp3', requiresClip: true,
    }] }) }))
    const onChange = vi.fn()
    render(<SoundScenePromptEditor onChange={onChange} />)
    const textbox = await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    textbox.focus()
    await userEvent.type(textbox, '@', { skipClick: true })
    fireEvent.click(await screen.findByRole('button', { name: 'Use Alice' }))
    fireEvent.click(screen.getByRole('button', { name: 'Use clip' }))
    expect(onChange.mock.calls.at(-1)![0].references).toEqual([{ referenceKey: 'stock-voice:alice', clipStartSeconds: 0, clipDurationSeconds: 30 }])
    textbox.innerHTML = '<p>Rain</p>'
    fireEvent.input(textbox)
    await waitFor(() => expect(onChange.mock.calls.at(-1)![0].references).toEqual([]))
    textbox.focus()
    await userEvent.type(textbox, '@', { skipClick: true })
    fireEvent.click(await screen.findByRole('button', { name: 'Use Alice' }))
    fireEvent.change(screen.getByLabelText('Clip start (seconds)'), { target: { value: '40' } })
    fireEvent.change(screen.getByLabelText('Clip duration (seconds)'), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use clip' }))
    expect(onChange.mock.calls.at(-1)![0].references).toEqual([{ referenceKey: 'stock-voice:alice', clipStartSeconds: 40, clipDurationSeconds: 20 }])
  })
})
