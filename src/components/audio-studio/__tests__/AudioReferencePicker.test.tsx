import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AudioReferencePicker } from '../AudioReferencePicker'

const option = { referenceKey: 'stock-voice:alice', label: 'Alice', kind: 'stock-voice', group: 'My Voices', durationSeconds: 10, previewUrl: '/signed.mp3', requiresClip: false }
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
describe('AudioReferencePicker', () => {
  it('loads grouped results and selects stable reference metadata', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: [option] }) }))
    const onSelect = vi.fn()
    render(<AudioReferencePicker query="ali" onSelect={onSelect} onClose={() => {}} />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(await screen.findByText('My Voices')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Use Alice' }))
    expect(onSelect).toHaveBeenCalledWith(option, { referenceKey: 'stock-voice:alice', clipStartSeconds: 0, clipDurationSeconds: 10 })
  })
  it('uses an accessible compact close control and visibly interactive reference actions', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: [option] }) }))
    const onClose = vi.fn()
    render(<AudioReferencePicker query="" onSelect={() => {}} onClose={onClose} />)

    const closeButton = screen.getByRole('button', { name: 'Close audio references' })
    fireEvent.click(closeButton)
    expect(onClose).toHaveBeenCalledOnce()

    const useButton = await screen.findByRole('button', { name: 'Use Alice' })
    expect(useButton).toHaveClass('hover:bg-accent')
    expect(screen.getByRole('button', { name: 'Preview Alice' })).toHaveClass('hover-fine:bg-muted')
  })
  it('aborts stale searches and reports empty and error states', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ references: [] }) }).mockResolvedValueOnce({ ok: false })
    vi.stubGlobal('fetch', fetcher)
    const view = render(<AudioReferencePicker query="a" onSelect={() => {}} onClose={() => {}} />)
    expect(await screen.findByText('No references found.')).toBeVisible()
    const signal = fetcher.mock.calls[0][1].signal
    view.rerender(<AudioReferencePicker query="b" onSelect={() => {}} onClose={() => {}} />)
    expect(signal.aborted).toBe(true)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load references')
  })
  it('debounces search input and reuses a fresh result without another request', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: [option] }) })
    vi.stubGlobal('fetch', fetcher)
    render(<AudioReferencePicker query="" onSelect={() => {}} onClose={() => {}} />)

    expect(fetcher).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(fetcher).toHaveBeenCalledTimes(1)

    fireEvent.change(screen.getByRole('textbox', { name: 'Search audio references' }), { target: { value: 'alice' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(249) })
    expect(fetcher).toHaveBeenCalledTimes(1)
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(fetcher).toHaveBeenCalledTimes(2)

    fireEvent.change(screen.getByRole('textbox', { name: 'Search audio references' }), { target: { value: '' } })
    await act(async () => { await Promise.resolve() })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
  it('requires upload consent and exposes PCM descriptors before uploading', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: [] }) })
    vi.stubGlobal('fetch', fetcher)
    render(<AudioReferencePicker query="" onSelect={() => {}} onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Upload audio'), { target: { files: [new File(['audio'], 'voice.pcm')] } })
    expect(screen.getByLabelText('Sample rate')).toBeVisible()
    expect(screen.getByLabelText('Channels')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Upload reference' })).toBeDisabled()
    fireEvent.click(screen.getByLabelText(/permission to use this audio/))
    expect(screen.getByRole('button', { name: 'Upload reference' })).toBeEnabled()
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
  })
  it('presents audio selection as a drag-and-drop upload area', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: [] }) }))
    render(<AudioReferencePicker query="" onSelect={() => {}} onClose={() => {}} />)

    fireEvent.click(screen.getByText('Upload a reference'))
    expect(screen.getByText('Click or drag audio here')).toBeVisible()
    expect(screen.getByText('Audio or PCM · up to 10 MB')).toBeVisible()

    fireEvent.change(screen.getByLabelText('Upload audio'), { target: { files: [new File(['audio'], 'voice.mp3', { type: 'audio/mpeg' })] } })
    expect(await screen.findByText('voice.mp3')).toBeVisible()
  })
  it('previews a signed reference and requires clipping for long sources', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: [{ ...option, durationSeconds: 70, requiresClip: true }] }) }))
    const onSelect = vi.fn()
    const view = render(<AudioReferencePicker query="" onSelect={onSelect} onClose={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Preview Alice' }))
    expect(view.container.querySelector('audio')).toHaveAttribute('src', '/signed.mp3')
    fireEvent.click(screen.getByRole('button', { name: 'Use Alice' }))
    expect(onSelect).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Clip start (seconds)'), { target: { value: '60' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use clip' }))
    expect(onSelect.mock.calls[0][1]).toEqual({ referenceKey: 'stock-voice:alice', clipStartSeconds: 60, clipDurationSeconds: 10 })
  })
  it('uploads PCM with explicit consent and valid decoding descriptors', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: [] }) })
    vi.stubGlobal('fetch', fetcher)
    render(<AudioReferencePicker query="" onSelect={() => {}} onClose={() => {}} />)
    fireEvent.change(screen.getByLabelText('Upload audio'), { target: { files: [new File(['pcm'], 'voice.pcm')] } })
    fireEvent.click(screen.getByLabelText(/permission to use this audio/))
    fireEvent.change(screen.getByLabelText('Channels'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Upload reference' }))
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url === '/api/audio-scenes/assets')).toBe(true))
    const body = fetcher.mock.calls.find(([url]) => url === '/api/audio-scenes/assets')![1].body as FormData
    expect(body.get('consentConfirmed')).toBe('true')
    expect(body.get('sampleRate')).toBe('44100')
    expect(body.get('channels')).toBe('2')
    expect(body.get('bitsPerSample')).toBe('16')
  })
  it('stops an active preview when the picker closes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ references: [option] }) }))
    const view = render(<AudioReferencePicker query="" onSelect={() => {}} onClose={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Preview Alice' }))
    const audio = view.container.querySelector('audio')!
    Object.defineProperty(audio, 'paused', { value: false })
    const pause = vi.spyOn(audio, 'pause').mockImplementation(() => {})
    view.unmount()
    expect(pause).toHaveBeenCalled()
    expect(audio).not.toHaveAttribute('src')
  })
})
