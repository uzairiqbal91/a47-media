import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AI_VOICE_MODELS, type AiVoiceGeneration } from '@/lib/ai/ai-voice-models'
import type { PublicAudioScene } from '@/lib/ai/audio-scene-model'
import { inspirationCatalog } from '@/lib/dashboard/inspiration-catalog'
import { AudioStudio, type AudioStudioGallery } from '../AudioStudio'

/** Server flight promises notify `.then()` listeners and return undefined. */
function flightThenable<T>(settle: (resolve: (value: T) => void) => void): Promise<T> {
  const listeners: Array<(value: T) => void> = []
  let settled: T | undefined
  let ready = false
  const thenable = {
    then(onFulfilled?: (value: T) => unknown) {
      if (onFulfilled) {
        if (ready) onFulfilled(settled as T)
        else listeners.push(onFulfilled)
      }
      return undefined
    },
  }
  settle((value) => {
    ready = true
    settled = value
    listeners.splice(0).forEach((listener) => listener(value))
  })
  return thenable as unknown as Promise<T>
}

const navigation = vi.hoisted(() => ({ mode: null as string | null, replace: vi.fn() }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navigation.replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(navigation.mode ? { mode: navigation.mode } : {}),
}))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({ balance: 100, refresh: vi.fn() }),
}))
vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => false }))

const scene: PublicAudioScene = {
  id: 'd5c97bb5-5a7d-46f8-85ad-ffab3eb2d9d0', prompt: 'Rain on a tin roof', status: 'completed', requestedDurationSeconds: 30,
  outputDurationSeconds: 29, creditsCharged: 1, creditsRefunded: false, sourceMode: 'text', model: 'seed-audio-1.0',
  createdAt: '2026-09-15T00:00:00Z', completedAt: '2026-09-15T00:01:00Z', outputUrl: 'https://signed.example/scene.mp3', errorMessage: null,
}

const dashscope = AI_VOICE_MODELS['qwen3-tts-flash']
const voiceover: AiVoiceGeneration = {
  id: 'voice-1', model: 'qwen3-tts-flash', voice_id: 'Maia', voice_label: 'Maia', input_text: 'Meet Aurora.',
  word_count: 2, char_count: 12, credits_charged: 1, credits_refunded: false, status: 'completed', audio_format: 'wav',
  audioUrl: 'https://signed.example/voiceover.wav', duration_sec: 8, error_code: null, error_message: null,
  created_at: '2026-09-15T00:00:00Z', completed_at: null,
}

function renderStudio(overrides: { scenes?: PublicAudioScene[]; generations?: AiVoiceGeneration[] } = {}) {
  return render(
    <AudioStudio
      newDirection
      feature={{ soundScene: true, imageMode: false, timing: false }}
      voiceover={{
        stockVoices: dashscope.voices.map((voice) => ({ ...voice, provider: dashscope.provider, sampleUrl: null })) as never,
        initialClones: [],
        initialGenerations: overrides.generations ?? [],
      }}
      soundScene={{ initialGenerations: overrides.scenes ?? [] }}
    />,
  )
}

describe('AudioStudio · Creator New Direction', () => {
  beforeEach(() => { navigation.mode = null; navigation.replace.mockClear() })
  afterEach(() => { vi.restoreAllMocks() })

  it('switches mode with the Segmented radiogroup and keeps the URL contract', async () => {
    renderStudio()
    const sceneControls = await screen.findByRole('region', { name: 'Sound scene creation controls' })
    const modes = within(sceneControls).getByRole('radiogroup', { name: 'Audio mode' })
    expect(within(modes).getByRole('radio', { name: 'Sound scene' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(within(modes).getByRole('radio', { name: 'Voiceover' }))
    expect(navigation.replace).toHaveBeenCalledWith('/dashboard/ai-audio?mode=voiceover', { scroll: false })
  })

  it('opens on Creations with the intro and starter sounds when there is nothing yet', async () => {
    renderStudio()
    const stage = await screen.findByRole('region', { name: 'Sound scene media panel' })
    expect(within(stage).getByRole('tab', { name: 'Creations' })).toHaveAttribute('aria-selected', 'true')
    expect(within(stage).getByRole('heading', { level: 1, name: 'Audio Studio' })).toBeInTheDocument()
    const first = inspirationCatalog.find((item) => item.type === 'audio')!
    expect(within(stage).getByRole('button', { name: `Explore ${first.title}` })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Generate sound scene/ })).toHaveTextContent('$0.30')
  })

  it('shows a finished scene on the Image/Video card: Download only, playback in the preview (ENG-1312)', async () => {
    renderStudio({ scenes: [scene] })
    const stage = await screen.findByRole('region', { name: 'Sound scene media panel' })
    const list = within(stage).getByRole('list', { name: 'Sound scene library' })
    expect(within(list).queryByRole('button', { name: `Play ${scene.prompt}` })).not.toBeInTheDocument()
    expect(within(list).queryByRole('button', { name: /^Delete|^Recreate|^More actions/ })).not.toBeInTheDocument()
    expect(within(list).getByRole('button', { name: `Download ${scene.prompt}, MP3` })).toHaveTextContent('Download MP3')
    expect(within(list).getByText(/^Seed Audio 1\.0 · .*MP3$/)).toBeInTheDocument()
    expect(list.querySelector('img')).toHaveAttribute('src', '/studio/voice-cover.jpg')
    const open = within(list).getByRole('button', { name: `Preview ${scene.prompt}` })
    expect(open).toHaveAttribute('data-media-key', `voice:sound-scene:${scene.id}`)

    await userEvent.click(open)
    const dialog = await screen.findByRole('dialog', { name: scene.prompt })
    expect(within(dialog).getByRole('group', { name: 'Audio viewer' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: `Play ${scene.prompt}` })).toHaveFocus()
    expect(within(dialog).getByRole('button', { name: 'Edit scene' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Download MP3' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Recreate' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /Delete/ })).toBeInTheDocument()
  })

  it('gives every audio studio the Sort and grid/list header, with list rows (ENG-1312)', async () => {
    renderStudio({ scenes: [scene] })
    const stage = await screen.findByRole('region', { name: 'Sound scene media panel' })
    expect(within(stage).getByRole('combobox', { name: 'Sort sound scenes' })).toBeInTheDocument()
    await userEvent.click(within(stage).getByRole('radio', { name: 'List view' }))
    const list = within(stage).getByRole('list', { name: 'Sound scene library' })
    expect(list.querySelector('img, video, audio')).toBeNull()
    expect(within(list).getByRole('button', { name: `Download ${scene.prompt}, MP3` })).toBeInTheDocument()
  })

  it('shows a voiceover skeleton before starter voices when the gallery promise is still loading', async () => {
    navigation.mode = 'voiceover'
    let publish!: (gallery: AudioStudioGallery) => void
    const galleryPromise = flightThenable<AudioStudioGallery>((resolve) => { publish = resolve })
    render(
      <AudioStudio
        newDirection
        galleryPromise={galleryPromise}
        feature={{ soundScene: true, imageMode: false, timing: false }}
        voiceover={{
          stockVoices: dashscope.voices.map((voice) => ({ ...voice, provider: dashscope.provider, sampleUrl: null })) as never,
          initialClones: [],
          initialGenerations: [],
        }}
        soundScene={{ initialGenerations: [] }}
      />,
    )

    expect(screen.getByRole('button', { name: /Generate voiceover/ })).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Loading voiceovers' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Select Maia' })).not.toBeInTheDocument()

    publish({
      voiceover: {
        stockVoices: dashscope.voices.map((voice) => ({ ...voice, provider: dashscope.provider, sampleUrl: null })) as never,
        initialClones: [],
        initialGenerations: [],
      },
      soundScene: { initialGenerations: [] },
      music: { initialGenerations: [] },
    })

    expect(await screen.findByRole('button', { name: 'Select Maia' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Select Serena' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Select Ethan' })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading voiceovers' })).not.toBeInTheDocument()
  })

  it('shows the voiceover skeleton before starter voices when the gallery promise is already resolved', async () => {
    vi.useFakeTimers()
    navigation.mode = 'voiceover'
    try {
      const resolved = {
        voiceover: {
          stockVoices: dashscope.voices.map((voice) => ({ ...voice, provider: dashscope.provider, sampleUrl: null })) as never,
          initialClones: [],
          initialGenerations: [],
        },
        soundScene: { initialGenerations: [] },
        music: { initialGenerations: [] },
      }
      render(
        <AudioStudio
          newDirection
          galleryPromise={Promise.resolve(resolved)}
          feature={{ soundScene: true, imageMode: false, timing: false }}
          voiceover={{
            stockVoices: dashscope.voices.map((voice) => ({ ...voice, provider: dashscope.provider, sampleUrl: null })) as never,
            initialClones: [],
            initialGenerations: [],
          }}
          soundScene={{ initialGenerations: [] }}
        />,
      )

      expect(screen.getByRole('button', { name: /Generate voiceover/ })).toBeInTheDocument()
      expect(screen.getByRole('status', { name: 'Loading voiceovers' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Select Maia' })).not.toBeInTheDocument()

      await act(async () => { await vi.advanceTimersByTimeAsync(80) })

      expect(screen.getByRole('button', { name: 'Select Maia' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Select Serena' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Select Ethan' })).toBeInTheDocument()
      expect(screen.queryByRole('status', { name: 'Loading voiceovers' })).not.toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows real starter voices and names a WAV voiceover download as WAV', async () => {
    navigation.mode = 'voiceover'
    const { unmount } = renderStudio()
    const stage = await screen.findByRole('region', { name: 'Voice creations library' })
    expect(within(stage).getByRole('button', { name: 'Select Maia' })).toBeInTheDocument()
    expect(within(stage).queryByRole('button', { name: 'Select Alex' })).not.toBeInTheDocument()
    unmount()

    renderStudio({ generations: [voiceover] })
    const withRows = await screen.findByRole('region', { name: 'Voice creations library' })
    expect(within(withRows).getByRole('button', { name: `Download ${voiceover.input_text}, WAV` })).toHaveTextContent('Download WAV')
    expect(within(withRows).getByRole('button', { name: `Preview ${voiceover.input_text}` })).toHaveAttribute('data-media-key', 'voice:voice-1')
    expect(within(withRows).getByRole('combobox', { name: 'Sort voiceovers' })).toBeInTheDocument()
    expect(within(withRows).getByRole('radio', { name: 'List view' })).toBeInTheDocument()
  })

  it('steps the sound scene preview in gallery order, newest first', async () => {
    const older = { ...scene, id: '11111111-1111-4111-8111-111111111111', prompt: 'Older rain', createdAt: '2026-09-01T00:00:00Z' }
    const newer = { ...scene, id: '22222222-2222-4222-8222-222222222222', prompt: 'Newer rain', createdAt: '2026-10-01T00:00:00Z' }
    renderStudio({ scenes: [older, newer] })
    const stage = await screen.findByRole('region', { name: 'Sound scene media panel' })
    const previews = within(stage).getAllByRole('button', { name: /^Preview / })
    expect(previews[0]).toHaveAccessibleName('Preview Newer rain')

    await userEvent.click(previews[0])
    const dialog = await screen.findByRole('dialog', { name: 'Newer rain' })
    expect(within(dialog).getByText('1 of 2')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Next' }))
    expect(await screen.findByRole('dialog', { name: 'Older rain' })).toBeInTheDocument()
  })

  it('keeps a failed voiceover out of the preview, matching the gallery', async () => {
    navigation.mode = 'voiceover'
    const failed = { ...voiceover, id: 'voice-failed', status: 'failed' as const, input_text: 'Hidden failure', created_at: '2026-10-01T00:00:00Z' }
    const visible = { ...voiceover, id: 'voice-ok', input_text: 'Visible line', created_at: '2026-09-01T00:00:00Z' }
    renderStudio({ generations: [failed, visible] })
    const stage = await screen.findByRole('region', { name: 'Voice creations library' })
    expect(within(stage).queryByRole('button', { name: 'Preview Hidden failure' })).not.toBeInTheDocument()

    await userEvent.click(within(stage).getByRole('button', { name: 'Preview Visible line' }))
    const dialog = await screen.findByRole('dialog', { name: 'Visible line' })
    expect(within(dialog).queryByText('2 of 2')).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
  })

  it('does not step a sound scene list preview into a failed scene the list hides', async () => {
    const failed = { ...scene, id: '33333333-3333-4333-8333-333333333333', prompt: 'Broken scene', status: 'failed' as const, creditsRefunded: true }
    const ready = { ...scene, id: '44444444-4444-4444-8444-444444444444', prompt: 'Good scene' }
    renderStudio({ scenes: [failed, ready] })
    const stage = await screen.findByRole('region', { name: 'Sound scene media panel' })
    await userEvent.click(within(stage).getByRole('radio', { name: 'List view' }))
    const list = within(stage).getByRole('list', { name: 'Sound scene library' })
    expect(within(list).queryByText('Broken scene')).not.toBeInTheDocument()
    const open = within(list).getByRole('button', { name: /^Good scene/ })
    expect(open).toHaveAttribute('data-media-key', `voice:sound-scene:${ready.id}`)

    await userEvent.click(open)
    const dialog = await screen.findByRole('dialog', { name: 'Good scene' })
    expect(within(dialog).queryByText('2 of 2')).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
  })

  it('opens an audio inspiration in the shared template preview, like Video and Image templates', async () => {
    const item = inspirationCatalog.find((entry) => entry.type === 'audio')
    if (!item || item.type !== 'audio') throw new Error('Missing audio inspiration fixture')
    renderStudio()
    const stage = await screen.findByRole('region', { name: 'Sound scene media panel' })
    await userEvent.click(within(stage).getByRole('button', { name: `Explore ${item.title}` }))

    const dialog = await screen.findByRole('dialog', { name: item.title })
    expect(within(dialog).getByText('Audio template')).toBeInTheDocument()
    expect(within(dialog).getByRole('group', { name: 'Audio viewer' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: `Play ${item.title}` })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Copy prompt' })).toBeInTheDocument()
    expect(within(dialog).getByTitle(`Length: ${item.durationSeconds} s`)).toBeInTheDocument()
    for (const reference of item.references) {
      expect(within(dialog).getByTitle(`Reference: ${reference.label}`)).toBeInTheDocument()
    }
    expect(within(dialog).getByRole('button', { name: 'Use template' })).toBeInTheDocument()
    expect(within(dialog).getByText('It fills the studio. You review, then Generate.')).toBeInTheDocument()
    // The old white "Inspiration" card is gone in the new look.
    expect(within(dialog).queryByRole('button', { name: 'Create audio' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Start from scratch' })).not.toBeInTheDocument()
  })

  it('fills the sound scene editor from Use template without generating', async () => {
    const item = inspirationCatalog.find((entry) => entry.type === 'audio')
    if (!item || item.type !== 'audio') throw new Error('Missing audio inspiration fixture')
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    renderStudio()
    const stage = await screen.findByRole('region', { name: 'Sound scene media panel' })
    await userEvent.click(within(stage).getByRole('button', { name: `Explore ${item.title}` }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: item.title })).getByRole('button', { name: 'Use template' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const firstText = item.promptParts.find((part) => part.type === 'text')
    expect(screen.getByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent(firstText && firstText.type === 'text' ? firstText.text.slice(0, 40) : '')
    expect(fetcher).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
