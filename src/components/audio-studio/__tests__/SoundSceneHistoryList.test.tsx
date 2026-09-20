import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PublicAudioScene } from '@/lib/ai/audio-scene-model'
import { SoundSceneHistoryList } from '../SoundSceneHistoryList'

const scene: PublicAudioScene = { id: 'd5c97bb5-5a7d-46f8-85ad-ffab3eb2d9d0', prompt: 'Rain', status: 'completed', requestedDurationSeconds: 30, outputDurationSeconds: 28,
  creditsCharged: 1, creditsRefunded: false, sourceMode: 'text', model: 'seed-audio-1.0', createdAt: '2026-09-15T00:00:00Z', completedAt: '2026-09-15T00:01:00Z', outputUrl: '/signed.mp3', errorMessage: null }
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })
describe('SoundSceneHistoryList', () => {
  it('plays completed audio, downloads MP3 and deletes only settled rows', () => {
    const onDelete = vi.fn()
    const view = render(<SoundSceneHistoryList generations={[scene]} onDelete={onDelete} />)
    expect(screen.getByText('Ready')).toBeVisible()
    expect(view.container.querySelector('audio')).toHaveAttribute('src', '/signed.mp3')
    expect(screen.getByRole('button', { name: 'Download MP3' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Delete sound scene' }))
    expect(onDelete).toHaveBeenCalledWith(scene.id)
    fireEvent.error(view.container.querySelector('audio')!)
    expect(screen.getByText(/playback link has expired/i)).toBeVisible()
  })
  it('opens a scene from its summary without turning playback and delete controls into open actions', () => {
    const onOpen = vi.fn()
    const onDelete = vi.fn()
    render(<SoundSceneHistoryList generations={[scene]} onOpen={onOpen} onDelete={onDelete} />)

    fireEvent.click(screen.getByText('Rain'))
    expect(onOpen).toHaveBeenCalledWith(scene)
    fireEvent.click(screen.getByRole('button', { name: 'Delete sound scene' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onDelete).toHaveBeenCalledWith(scene.id)
  })
  it('retains checking and definite failure with refund truth and no retry', () => {
    render(<SoundSceneHistoryList generations={[
      { ...scene, id: 'checking', status: 'indeterminate', outputUrl: null, errorMessage: 'Audio generation is still being checked.' },
      { ...scene, id: 'failed', status: 'failed', creditsRefunded: true, outputUrl: null, errorMessage: 'Audio generation failed.' },
    ]} onDelete={() => {}} />)
    expect(screen.getByText('Checking generation')).toBeVisible()
    expect(screen.getByText('Failed')).toBeVisible()
    expect(screen.getByText(/1 credit refunded/)).toBeVisible()
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Delete sound scene' })).toHaveLength(1)
  })
  it('stops playback when Sound Scene becomes inactive', () => {
    const view = render(<SoundSceneHistoryList generations={[scene]} onDelete={() => {}} />)
    const audio = view.container.querySelector('audio')!
    Object.defineProperty(audio, 'paused', { value: false })
    const pause = vi.spyOn(audio, 'pause').mockImplementation(() => {})
    view.rerender(<SoundSceneHistoryList generations={[scene]} active={false} onDelete={() => {}} />)
    expect(pause).toHaveBeenCalled()
  })
  it('fetches signed cross-origin bytes and saves a local blob with the MP3 filename', async () => {
    vi.useFakeTimers()
    const url = 'https://project.supabase.co/storage/v1/object/sign/audio-scenes/owned/output.mp3?token=signed'
    const blob = new Blob(['audio bytes'], { type: 'audio/mpeg' })
    const fetcher = vi.fn().mockResolvedValue({ ok: true, blob: async () => blob })
    vi.stubGlobal('fetch', fetcher)
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:scene-download')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    let downloaded: { href: string; filename: string; attached: boolean } | undefined
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloaded = { href: this.href, filename: this.download, attached: this.isConnected }
    })
    const view = render(<SoundSceneHistoryList generations={[{ ...scene, outputUrl: url }]} onDelete={() => {}} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Download MP3' })) })
    expect(downloaded).toEqual({ href: 'blob:scene-download', filename: 'sound-scene-d5c97bb5.mp3', attached: true })
    expect(fetcher).toHaveBeenCalledWith(url, expect.objectContaining({ credentials: 'omit', cache: 'no-store' }))
    expect(createObjectURL).toHaveBeenCalledWith(blob)
    expect(revokeObjectURL).not.toHaveBeenCalled()
    expect(document.querySelector('a[download]')).toBeNull()
    view.unmount()
    await act(() => vi.advanceTimersByTimeAsync(9999))
    expect(revokeObjectURL).not.toHaveBeenCalled()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:scene-download')
  })
  it('does not download an expired-link error response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 403 }))
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
    render(<SoundSceneHistoryList generations={[scene]} onDelete={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Download MP3' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not download this audio')
    expect(createObjectURL).not.toHaveBeenCalled()
  })
})
