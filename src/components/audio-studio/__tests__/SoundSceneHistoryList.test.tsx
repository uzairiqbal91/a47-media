import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PublicAudioScene } from '@/lib/ai/audio-scene-model'
import { SoundSceneHistoryList } from '../SoundSceneHistoryList'

const scene: PublicAudioScene = { id: 'd5c97bb5-5a7d-46f8-85ad-ffab3eb2d9d0', prompt: 'Rain', status: 'completed', requestedDurationSeconds: 30, outputDurationSeconds: 28,
  creditsCharged: 1, creditsRefunded: false, sourceMode: 'text', model: 'seed-audio-1.0', createdAt: '2026-09-15T00:00:00Z', completedAt: '2026-09-15T00:01:00Z', outputUrl: '/signed.mp3', errorMessage: null }
describe('SoundSceneHistoryList', () => {
  it('plays completed audio, downloads MP3 and deletes only settled rows', () => {
    const onDelete = vi.fn()
    const view = render(<SoundSceneHistoryList generations={[scene]} onDelete={onDelete} />)
    expect(screen.getByText('Ready')).toBeVisible()
    expect(view.container.querySelector('audio')).toHaveAttribute('src', '/signed.mp3')
    expect(screen.getByRole('link', { name: 'Download MP3' })).toHaveAttribute('download', 'sound-scene-d5c97bb5.mp3')
    fireEvent.click(screen.getByRole('button', { name: 'Delete sound scene' }))
    expect(onDelete).toHaveBeenCalledWith(scene.id)
    fireEvent.error(view.container.querySelector('audio')!)
    expect(screen.getByText(/playback link has expired/i)).toBeVisible()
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
})
