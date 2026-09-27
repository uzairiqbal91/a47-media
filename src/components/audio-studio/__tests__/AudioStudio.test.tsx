import { useState } from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_VOICE_MODELS, ILMU_TTS_MODEL, type AiVoiceGeneration } from '@/lib/ai/ai-voice-models'
import { AudioStudio, type MusicStudioSlotProps, type SoundSceneStudioSlotProps } from '../AudioStudio'
import { AudioModeSwitcher } from '../AudioModeSwitcher'

const navigation = vi.hoisted(() => ({ mode: null as string | null, replace: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navigation.replace }),
  useSearchParams: () => new URLSearchParams(navigation.mode ? { mode: navigation.mode } : {}),
}))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({ balance: 100, refresh: vi.fn() }),
}))
vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => false }))

// Task 8 supplies this component. The shell must preserve the slot's local state.
function SceneDraft({ active, mode, onModeChange }: SoundSceneStudioSlotProps) {
  const [draft, setDraft] = useState('')
  return <div>
    <AudioModeSwitcher mode={mode} onChange={onModeChange} />
    <input aria-label="Sound Scene draft" value={draft} onChange={event => setDraft(event.target.value)} />
    <span data-testid="scene-active">{String(active)}</span>
  </div>
}

function MusicDraft({ active, mode, onModeChange, availableModes }: MusicStudioSlotProps) {
  const [draft, setDraft] = useState('')
  return <div>
    <AudioModeSwitcher mode={mode} onChange={onModeChange} availableModes={availableModes} />
    <input aria-label="Music draft" value={draft} onChange={event => setDraft(event.target.value)} />
    <span data-testid="music-active">{String(active)}</span>
  </div>
}

const props = {
  feature: { soundScene: true, imageMode: false, timing: false },
  voiceover: { stockVoices: [], initialClones: [], initialGenerations: [] },
  soundScene: { initialGenerations: [] },
  SoundSceneComponent: SceneDraft,
}

describe('AudioStudio', () => {
  beforeEach(() => { navigation.mode = null; navigation.replace.mockClear() })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it.each(['stock', 'clone', 'history'] as const)('pauses playing %s audio when switching modes and preserves the script', async (source) => {
    let playing = false
    const play = vi.fn(async () => { playing = true })
    const pause = vi.fn(() => { playing = false })
    class AudioDouble {
      onended = null
      onerror = null
      play = play
      pause = pause
    }
    vi.stubGlobal('Audio', AudioDouble)
    const generation: AiVoiceGeneration = {
      id: 'voice-1', model: ILMU_TTS_MODEL, voice_id: 'voice_1', voice_label: 'Female 1',
      input_text: 'Saved voiceover', word_count: 2, char_count: 15, credits_charged: 1,
      credits_refunded: false, status: 'completed', audio_format: 'mp3', audioUrl: 'https://signed.example/history.mp3',
      duration_sec: 3, error_code: null, error_message: null, created_at: '2026-09-15T00:00:00Z', completed_at: null,
    }
    const playbackProps = { ...props, voiceover: {
      stockVoices: [{ ...AI_VOICE_MODELS[ILMU_TTS_MODEL].voices[0], sampleUrl: 'https://signed.example/stock.mp3' }],
      initialClones: [{ id: 'clone-1', name: 'Maya', status: 'ready' as const, sampleDurationSeconds: 24,
        sampleUrl: 'https://signed.example/clone.mp3', creditsCharged: 5, creditsRefunded: false,
        errorCode: null, errorMessage: null, createdAt: '2026-09-15T00:00:00Z' }],
      initialGenerations: source === 'history' ? [generation] : [],
    } }
    navigation.mode = 'voiceover'
    const view = render(<AudioStudio {...playbackProps} />)
    fireEvent.change(screen.getByPlaceholderText(/paste or write the script/i), { target: { value: 'Keep my draft' } })
    if (source === 'history') {
      const audio = view.container.querySelector('audio')!
      vi.spyOn(audio, 'play').mockImplementation(play)
      vi.spyOn(audio, 'pause').mockImplementation(pause)
      await audio.play()
    } else {
      await userEvent.click(screen.getByRole('button', { name: /choose voice.*selected/i }))
      await userEvent.click(screen.getByRole('tab', { name: source === 'stock' ? 'Stock voices' : 'My voices' }))
      await userEvent.click(screen.getByRole('button', { name: source === 'stock'
        ? `Play ${playbackProps.voiceover.stockVoices[0].label} sample` : 'Play Maya sample' }))
      await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    }
    expect(playing).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: /audio mode: voiceover/i }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Sound Scene' }))
    navigation.mode = 'sound-scene'
    view.rerender(<AudioStudio {...playbackProps} />)
    expect(playing).toBe(false)
    expect(pause).toHaveBeenCalledOnce()
    navigation.mode = 'voiceover'
    view.rerender(<AudioStudio {...playbackProps} />)
    expect(screen.getByPlaceholderText(/paste or write the script/i)).toHaveValue('Keep my draft')
    expect(playing).toBe(false)
    expect(play).toHaveBeenCalledOnce()
  })

  it('defaults enabled users to Sound Scene and honors explicit Voiceover mode', () => {
    const view = render(<AudioStudio {...props} />)
    expect(screen.getByRole('textbox', { name: 'Sound Scene draft' })).toBeVisible()
    expect(screen.getByPlaceholderText(/paste or write the script/i)).not.toBeVisible()
    navigation.mode = 'voiceover'
    view.rerender(<AudioStudio {...props} />)
    expect(screen.getByPlaceholderText(/paste or write the script/i)).toBeVisible()
    expect(screen.getByTestId('scene-active')).toHaveTextContent('false')
  })

  it('shows only Voiceover to a user outside the enabled cohort', () => {
    navigation.mode = 'sound-scene'
    render(<AudioStudio {...props} feature={{ soundScene: false, imageMode: false, timing: false }} />)
    expect(screen.getByPlaceholderText(/paste or write the script/i)).toBeVisible()
    expect(screen.queryByLabelText('Sound Scene draft')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /audio mode/i })).not.toBeInTheDocument()
  })

  it('replaces the canonical URL without scrolling and preserves both unsent drafts', async () => {
    const view = render(<AudioStudio {...props} />)
    fireEvent.change(screen.getByLabelText('Sound Scene draft'), { target: { value: 'Rain over a city' } })
    await userEvent.click(screen.getByRole('button', { name: /sound scene/i }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Voiceover' }))
    expect(navigation.replace).toHaveBeenCalledWith('/dashboard/ai-audio?mode=voiceover', { scroll: false })
    navigation.mode = 'voiceover'
    view.rerender(<AudioStudio {...props} />)
    fireEvent.change(screen.getByPlaceholderText(/paste or write the script/i), { target: { value: 'Tonight’s report' } })
    await userEvent.click(screen.getByRole('button', { name: /audio mode: voiceover/i }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Sound Scene' }))
    expect(navigation.replace).toHaveBeenLastCalledWith('/dashboard/ai-audio?mode=sound-scene', { scroll: false })
    navigation.mode = 'sound-scene'
    view.rerender(<AudioStudio {...props} />)
    expect(screen.getByLabelText('Sound Scene draft')).toHaveValue('Rain over a city')
    navigation.mode = 'voiceover'
    view.rerender(<AudioStudio {...props} />)
    expect(screen.getByPlaceholderText(/paste or write the script/i)).toHaveValue('Tonight’s report')
  })

  it('opens Music only when enabled and preserves its draft across mode switches', async () => {
    const musicProps = { ...props, music: { enabled: true, initialGenerations: [] }, MusicComponent: MusicDraft }
    navigation.mode = 'music'
    const view = render(<AudioStudio {...musicProps} />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Music draft' }), { target: { value: 'Warm piano song' } })
    await userEvent.click(screen.getByRole('button', { name: /audio mode: music/i }))
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Voiceover' }))
    expect(navigation.replace).toHaveBeenCalledWith('/dashboard/ai-audio?mode=voiceover', { scroll: false })
    navigation.mode = 'voiceover'
    view.rerender(<AudioStudio {...musicProps} />)
    expect(screen.getByTestId('music-active')).toHaveTextContent('false')
    navigation.mode = 'music'
    view.rerender(<AudioStudio {...musicProps} />)
    expect(screen.getByRole('textbox', { name: 'Music draft' })).toHaveValue('Warm piano song')
    view.rerender(<AudioStudio {...props} />)
    expect(screen.queryByRole('textbox', { name: 'Music draft' })).not.toBeInTheDocument()
  })
})
