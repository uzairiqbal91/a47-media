import { fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { AudioClipSelector } from '../AudioClipSelector'

describe('AudioClipSelector', () => {
  it('limits the selected clip to thirty seconds and the source end', () => {
    const onSelect = vi.fn()
    render(<AudioClipSelector previewUrl="/signed.mp3" durationSeconds={70} onSelect={onSelect} onCancel={() => {}} />)
    expect(screen.getByLabelText('Clip duration (seconds)')).toHaveValue(30)
    fireEvent.change(screen.getByLabelText('Clip start (seconds)'), { target: { value: '65' } })
    expect(screen.getByLabelText('Clip duration (seconds)')).toHaveValue(5)
    fireEvent.click(screen.getByRole('button', { name: 'Use clip' }))
    expect(onSelect).toHaveBeenCalledWith({ clipStartSeconds: 65, clipDurationSeconds: 5 })
  })
  it('waits for metadata before selecting an unknown duration', () => {
    const view = render(<AudioClipSelector previewUrl="/signed.mp3" durationSeconds={null} onSelect={() => {}} onCancel={() => {}} />)
    expect(screen.getByRole('button', { name: 'Use clip' })).toBeDisabled()
    Object.defineProperty(view.container.querySelector('audio')!, 'duration', { value: 12, configurable: true })
    fireEvent.loadedMetadata(view.container.querySelector('audio')!)
    expect(screen.getByRole('button', { name: 'Use clip' })).toBeEnabled()
  })
  it('stops playing a clip when selection closes', () => {
    const view = render(<AudioClipSelector previewUrl="/signed.mp3" durationSeconds={70} onSelect={() => {}} onCancel={() => {}} />)
    const audio = view.container.querySelector('audio')!
    Object.defineProperty(audio, 'paused', { value: false })
    const pause = vi.spyOn(audio, 'pause').mockImplementation(() => {})
    view.unmount()
    expect(pause).toHaveBeenCalled()
    expect(audio).not.toHaveAttribute('src')
  })
  it('keeps the preview source during React effect replay', () => {
    const view = render(<StrictMode><AudioClipSelector previewUrl="/signed.mp3" durationSeconds={70} onSelect={() => {}} onCancel={() => {}} /></StrictMode>)
    expect(view.container.querySelector('audio')).toHaveAttribute('src', '/signed.mp3')
  })
})
