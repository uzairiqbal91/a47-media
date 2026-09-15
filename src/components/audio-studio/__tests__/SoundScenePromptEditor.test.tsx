import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioReferenceNode, AudioTimingNode, editorToPromptParts, canInsertReference, SoundScenePromptEditor } from '../SoundScenePromptEditor'

afterEach(() => vi.unstubAllGlobals())

describe('structured Sound Scene prompt', () => {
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
  it('serializes structured integer timing without interpreting visible @ text', () => {
    expect(editorToPromptParts({ type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: '@Alice ' }, { type: 'audioTiming', attrs: { milliseconds: 1250 } },
    ] }] })).toEqual([{ type: 'text', text: '@Alice ' }, { type: 'timing', milliseconds: 1250 }])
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
    fireEvent.click(screen.getByRole('button', { name: '@ Add reference' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Use Alice' }))
    await waitFor(() => expect(view.container.querySelectorAll('[data-reference-key]')).toHaveLength(2))
    expect(onChange.mock.calls.at(-1)![0].references).toEqual([{ referenceKey: 'stock-voice:alice', clipStartSeconds: 0, clipDurationSeconds: 10 }])
    expect(onChange.mock.calls.at(-1)![0].parts.filter((part: { type: string }) => part.type === 'reference')).toHaveLength(2)
  })
  it('shows only Insert timing for slash and keeps it disabled by default', async () => {
    render(<SoundScenePromptEditor onChange={() => {}} />)
    const textbox = await screen.findByRole('textbox')
    textbox.focus()
    await userEvent.type(textbox, '/', { skipClick: true })
    expect(await screen.findByRole('menuitem', { name: 'Insert timing' })).toBeDisabled()
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
  })
  it('inserts integer milliseconds when timing capability is enabled', async () => {
    const onChange = vi.fn()
    render(<SoundScenePromptEditor timingEnabled onChange={onChange} />)
    const textbox = await screen.findByRole('textbox')
    textbox.focus()
    await userEvent.type(textbox, '/', { skipClick: true })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Insert timing' }))
    fireEvent.change(screen.getByLabelText('Timing (milliseconds)'), { target: { value: '1250' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add timing' }))
    expect(onChange.mock.calls.at(-1)![0].parts).toEqual([{ type: 'timing', milliseconds: 1250 }])
  })
  it('blocks a fourth unique insertion and removes deleted references from submitted selections', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: ['Alice', 'Bob', 'Carol', 'David'].map(label => ({
      referenceKey: `stock-voice:${label.toLowerCase()}`, label, kind: 'stock-voice', group: 'My Voices', durationSeconds: 10, previewUrl: '/signed.mp3', requiresClip: false,
    })) }) }))
    const onChange = vi.fn()
    render(<SoundScenePromptEditor onChange={onChange} />)
    for (const label of ['Alice', 'Bob', 'Carol', 'David']) {
      fireEvent.click(screen.getByRole('button', { name: '@ Add reference' }))
      fireEvent.click(await screen.findByRole('button', { name: `Use ${label}` }))
    }
    expect(screen.getByRole('alert')).toHaveTextContent('three unique')
    expect(onChange.mock.calls.at(-1)![0].references).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Close references' }))
    const textbox = screen.getByRole('textbox', { name: 'Describe your sound scene' })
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
    fireEvent.click(screen.getByRole('button', { name: '@ Add reference' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Use Alice' }))
    await new Promise(resolve => setTimeout(resolve, 550))
    const textbox = screen.getByRole('textbox', { name: 'Describe your sound scene' })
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
    fireEvent.click(screen.getByRole('button', { name: '@ Add reference' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Use Alice' }))
    fireEvent.click(screen.getByRole('button', { name: 'Use clip' }))
    expect(onChange.mock.calls.at(-1)![0].references).toEqual([{ referenceKey: 'stock-voice:alice', clipStartSeconds: 0, clipDurationSeconds: 30 }])
    const textbox = screen.getByRole('textbox', { name: 'Describe your sound scene' })
    textbox.innerHTML = '<p>Rain</p>'
    fireEvent.input(textbox)
    await waitFor(() => expect(onChange.mock.calls.at(-1)![0].references).toEqual([]))
    fireEvent.click(screen.getByRole('button', { name: '@ Add reference' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Use Alice' }))
    fireEvent.change(screen.getByLabelText('Clip start (seconds)'), { target: { value: '40' } })
    fireEvent.change(screen.getByLabelText('Clip duration (seconds)'), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use clip' }))
    expect(onChange.mock.calls.at(-1)![0].references).toEqual([{ referenceKey: 'stock-voice:alice', clipStartSeconds: 40, clipDurationSeconds: 20 }])
  })
})
