import { VOICE_CLONE_COST } from '@/lib/ai/voice-clones'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { VoiceStudio, type VoiceStudioGallery } from '../VoiceStudio'
import {
  calculateVoiceCreditCost,
  countWords,
  DASHSCOPE_FLASH_TTS_MODEL,
  ILMU_TTS_MODEL,
  type AiVoiceGeneration,
  type VoiceWithSample,
} from '@/lib/ai/ai-voice-models'
import type { StudioClonedVoice } from '@/lib/ai/voice-clones'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
const creditState = vi.hoisted(() => ({ balance: null as number | null }))
const viewportState = vi.hoisted(() => ({ isPhone: false }))
const audioSampleMocks = vi.hoisted(() => ({
  inspect: vi.fn(async () => ({ durationSeconds: 16 })),
  normalize: vi.fn(async (file: File) => ({
    file: new File([file], 'recording.wav', { type: 'audio/wav' }),
    durationSeconds: 16,
  })),
}))
vi.mock('@/lib/audio/browser-pcm-wav', () => ({
  inspectBrowserVoiceSample: audioSampleMocks.inspect,
  normalizeBrowserVoiceSample: audioSampleMocks.normalize,
}))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({ balance: creditState.balance, refresh: vi.fn() }),
}))
vi.mock('@/hooks/useIsPhoneViewport', () => ({
  useIsPhoneViewport: () => viewportState.isPhone,
}))
import { toast } from 'sonner'

const VOICES: VoiceWithSample[] = [
  {
    id: 'voice_1', slug: 'ilmu-female-1', label: 'Female 1', gender: 'female' as const,
    provider: 'ilmu' as const, providerLabel: 'ILMU',
    languageOrCharacter: 'Bahasa Melayu, English, and code-switched Manglish',
    characteristics: 'A natural Malaysian female voice.',
    group: 'malaysian-local' as const, bestFor: ['News', 'Explainers'] as const, sampleUrl: null,
  },
  {
    id: 'voice_2', slug: 'ilmu-male-1', label: 'Male 1', gender: 'male' as const,
    provider: 'ilmu' as const, providerLabel: 'ILMU',
    languageOrCharacter: 'Bahasa Melayu, English, and code-switched Manglish',
    characteristics: 'A natural Malaysian male voice.',
    group: 'malaysian-local' as const, bestFor: ['News', 'Explainers'] as const, sampleUrl: null,
  },
]

const DASH_VOICE: VoiceWithSample = {
  id: 'Neil', slug: 'dashscope-neil', label: 'Neil', gender: 'male',
  provider: 'dashscope', providerLabel: 'DashScope Qwen', languageOrCharacter: 'English',
  characteristics: 'Professional news anchor.', group: 'news-documentary',
  bestFor: ['News', 'Explainers'], sampleUrl: null,
}

const READY_CLONE: StudioClonedVoice = {
  id: 'clone-1', name: 'Maya', status: 'ready', sampleDurationSeconds: 24,
  sampleUrl: null, creditsCharged: 5, creditsRefunded: false, errorCode: null,
  errorMessage: null, createdAt: '2026-08-18T00:00:00.000Z',
}

function studio(
  clones: StudioClonedVoice[] = [],
  initialGenerations: AiVoiceGeneration[] = [],
  stockVoices: VoiceWithSample[] = VOICES,
) {
  return <VoiceStudio stockVoices={stockVoices} initialClones={clones} initialGenerations={initialGenerations} />
}

function setup(initialGenerations: AiVoiceGeneration[] = [], clones: StudioClonedVoice[] = [], stockVoices: VoiceWithSample[] = VOICES) {
  return render(studio(clones, initialGenerations, stockVoices))
}

const scriptBox = () => screen.getByPlaceholderText(/paste or write the script/i)
const generateButton = () => screen.getByRole('button', { name: /generate voiceover/i })
const voicePickerSurface = () => viewportState.isPhone
  ? screen.queryByRole('region', { name: 'Choose a voice' })
  : screen.queryByRole('dialog', { name: 'Choose a voice' })
async function openVoicePicker(tab?: 'My voices' | 'Stock voices') {
  await waitFor(() => expect(voicePickerSurface()).not.toBeInTheDocument())
  await userEvent.click(screen.getByRole('button', { name: /choose voice.*selected/i }))
  await waitFor(() => expect(voicePickerSurface()).toBeVisible())
  if (tab) await userEvent.click(screen.getByRole('tab', { name: tab }))
}
async function closeVoicePicker() {
  if (viewportState.isPhone) {
    await userEvent.click(screen.getByRole('button', { name: /choose voice.*selected/i }))
  } else {
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
  }
  await waitFor(() => expect(voicePickerSurface()).not.toBeInTheDocument())
}

function lastGenerationRequest() {
  return (fetch as ReturnType<typeof vi.fn>).mock.calls
    .map((call) => call[1])
    .filter((options): options is RequestInit => options?.method === 'POST')
    .at(-1)
}

describe('VoiceStudio', () => {
  it('opens the library-style detail modal when a voiceover creation is selected', async () => {
    setup([{
      id: 'voice-generation-1', model: ILMU_TTS_MODEL, voice_id: 'voice_1', voice_label: 'Female 1',
      input_text: 'A short narration', word_count: 3, char_count: 17, credits_charged: 1,
      credits_refunded: false, status: 'completed', audio_format: 'mp3', duration_sec: 4,
      error_code: null, error_message: null, created_at: '2026-09-19T00:00:00.000Z',
      completed_at: '2026-09-19T00:01:00.000Z', audioUrl: 'https://example.com/voice.mp3',
    }])

    await userEvent.click(screen.getByText('A short narration'))

    expect(screen.getByRole('dialog')).toBeVisible()
    expect(screen.getByRole('complementary', { name: 'Creation details' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Edit script' })).toBeVisible()
  })

  it('replaces the composer heading with the supplied mode switcher', () => {
    render(<VoiceStudio stockVoices={VOICES} initialClones={[]} initialGenerations={[]}
      modeSwitcher={<button>Audio mode: Voiceover</button>} />)
    expect(screen.getByRole('button', { name: 'Audio mode: Voiceover' })).toBeVisible()
    expect(screen.queryByRole('heading', { name: 'Create voiceover' })).not.toBeInTheDocument()
  })

  it('pauses pending clone polling while inactive and resumes without losing the script', async () => {
    vi.useFakeTimers()
    const pending = { ...READY_CLONE, status: 'registering' as const }
    const props = { stockVoices: VOICES, initialClones: [pending], initialGenerations: [] }
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ voices: [pending] }) } as Response)
    try {
      const view = render(<VoiceStudio {...props} active={false} />)
      fireEvent.change(scriptBox(), { target: { value: 'Keep this script' } })
      await act(async () => { await vi.advanceTimersByTimeAsync(2000) })
      expect(fetch).not.toHaveBeenCalled()
      view.rerender(<VoiceStudio {...props} active />)
      await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
      expect(fetch).toHaveBeenCalledWith('/api/voices', expect.objectContaining({ signal: expect.any(AbortSignal) }))
      const count = vi.mocked(fetch).mock.calls.length
      view.rerender(<VoiceStudio {...props} active={false} />)
      await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
      expect(fetch).toHaveBeenCalledTimes(count)
      expect(scriptBox()).toHaveValue('Keep this script')
    } finally { vi.useRealTimers() }
  })

  it('retains the character price and Voiceover request payload with a mode switcher', async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: 'Not generated' }) } as Response)
    render(<VoiceStudio stockVoices={VOICES} initialClones={[]} initialGenerations={[]}
      modeSwitcher={<button>Audio mode: Voiceover</button>} />)
    const text = 'a'.repeat(1501)
    fireEvent.change(scriptBox(), { target: { value: text } })
    expect(screen.getByTestId('credit-cost')).toHaveTextContent('$0.08')
    await userEvent.click(generateButton())
    expect(fetch).toHaveBeenCalledWith('/api/v1/ai-voice', expect.objectContaining({ method: 'POST' }))
    expect(JSON.parse(lastGenerationRequest()?.body as string)).toEqual({
      generationId: expect.any(String), text,
      voice: { type: 'stock', model: ILMU_TTS_MODEL, voiceId: 'voice_1' },
    })
  })

  it('shows the switcher on mobile and hides the creation portal when its mode becomes inactive', async () => {
    viewportState.isPhone = true
    const props = { stockVoices: VOICES, initialClones: [], initialGenerations: [],
      modeSwitcher: <button>Audio mode: Voiceover</button> }
    const view = render(<VoiceStudio {...props} active />)
    expect(screen.getByRole('button', { name: 'Audio mode: Voiceover' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Create voiceover' }))
    expect(within(screen.getByRole('dialog', { name: 'New voiceover' }))
      .getByRole('button', { name: 'Audio mode: Voiceover' })).toBeVisible()
    fireEvent.change(scriptBox(), { target: { value: 'Keep my mobile script' } })
    view.rerender(<VoiceStudio {...props} active={false} />)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New voiceover' })).not.toBeInTheDocument())
    view.rerender(<VoiceStudio {...props} active />)
    await waitFor(() => expect(scriptBox()).toHaveValue('Keep my mobile script'))
  })

  beforeEach(() => {
    vi.clearAllMocks()
    creditState.balance = null
    viewportState.isPhone = false
    vi.stubGlobal('fetch', vi.fn())
    audioSampleMocks.inspect.mockResolvedValue({ durationSeconds: 16 })
    audioSampleMocks.normalize.mockImplementation(async (file: File) => ({
      file: new File([file], 'recording.wav', { type: 'audio/wav' }),
      durationSeconds: 16,
    }))
  })

  it('uses the shared two-container desktop hierarchy and creations toolbar', () => {
    setup()

    const creationControls = screen.getByRole('region', { name: 'Voice creation controls' })
    expect(creationControls).toBeVisible()
    expect(within(creationControls).queryByText('Create', { exact: true })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Create voiceover' })).toBeVisible()
    expect(screen.getByRole('region', { name: 'Voice creations library' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Creations' })).toBeVisible()
    expect(screen.getByRole('combobox', { name: 'Sort voiceovers' })).toHaveTextContent('Newest')
  })

  it('keeps voice cloning inside the selected-voice picker', async () => {
    setup()

    expect(screen.queryByRole('dialog', { name: 'Choose a voice' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /choose voice.*female 1 selected/i }))

    const pickerDialog = screen.getByRole('dialog', { name: 'Choose a voice' })
    expect(pickerDialog).toBeVisible()
    expect(screen.getByRole('tab', { name: 'My voices' })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'Stock voices' })).toBeVisible()
    expect(screen.getByRole('button', { name: /new voice clone/i })).toBeVisible()

    await userEvent.click(screen.getByRole('button', { name: /new voice clone/i }))

    expect(screen.getByRole('dialog', { name: 'Clone your voice' })).toBe(pickerDialog)
    expect(screen.getByRole('button', { name: /back to choose a voice/i })).toBeVisible()
    expect(screen.queryByRole('dialog', { name: 'Choose a voice' })).not.toBeInTheDocument()
  })

  it('groups metadata-rich stock voices and submits the selected provider model', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false, status: 500, json: async () => ({ error: 'not generated' }),
    })
    setup([], [], [...VOICES, DASH_VOICE])

    await openVoicePicker('Stock voices')

    expect(screen.getByRole('heading', { name: 'News & documentary' })).toBeVisible()
    expect(screen.getByText(/DashScope Qwen.*male.*English/i)).toBeVisible()
    expect(screen.getAllByText(/Malaysian.*Bahasa Melayu/i)).not.toHaveLength(0)

    await userEvent.click(screen.getByRole('button', { name: /select neil/i }))
    expect(screen.getByRole('button', { name: /choose voice.*neil selected/i })).toHaveTextContent(/DashScope Qwen.*Professional news anchor/i)
    await userEvent.type(scriptBox(), 'A short report.')
    await userEvent.click(generateButton())

    expect(JSON.parse(lastGenerationRequest()?.body as string).voice).toEqual({
      type: 'stock', model: DASHSCOPE_FLASH_TTS_MODEL, voiceId: 'Neil',
    })
  })

  it('shows provider marks in the selected voice and stock-voice menu', async () => {
    const view = setup([], [], [...VOICES, DASH_VOICE])

    expect(screen.getByRole('button', { name: /choose voice.*female 1 selected/i }).querySelector('img'))
      .toHaveAttribute('src', '/provider-marks/ilmu.svg')

    await openVoicePicker('Stock voices')
    const neilRow = screen.getByRole('button', { name: 'Select Neil' }).closest('div')
    expect(neilRow?.querySelector('img')).toHaveAttribute('src', '/provider-marks/qwen.svg')
    expect(view.container.querySelectorAll('img[src="/provider-marks/ilmu.svg"]')).not.toHaveLength(0)
  })

  it('truncates selected voice metadata within the desktop composer', async () => {
    setup([], [], [...VOICES, DASH_VOICE])

    await openVoicePicker('Stock voices')
    await userEvent.click(screen.getByRole('button', { name: /select neil/i }))

    expect(screen.getByText(/DashScope Qwen.*Professional news anchor/i)).toHaveClass('truncate')
  })

  it('shows the selected model limit and approved DashScope price', async () => {
    setup([], [], [...VOICES, DASH_VOICE])

    await openVoicePicker('Stock voices')
    await userEvent.click(screen.getByRole('button', { name: /select neil/i }))
    fireEvent.change(scriptBox(), { target: { value: 'x'.repeat(601) } })

    expect(screen.getByText(/601\/600 billable characters.*over the model limit/i)).toBeVisible()
    expect(screen.getByTestId('credit-cost')).toHaveTextContent('$0.03')
    expect(generateButton()).toBeDisabled()
  })

  it('shows a dash for an empty script on priced stock and cloned voices', async () => {
    const stockView = setup()
    expect(screen.getByTestId('credit-cost')).toHaveTextContent('—')

    stockView.unmount()
    setup([], [READY_CLONE])
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /select maya/i }))

    expect(screen.getByTestId('credit-cost')).toHaveTextContent('—')
  })

  it('gives a stock selection its provider metadata as an accessible description', async () => {
    setup([], [], [...VOICES, DASH_VOICE])

    await openVoicePicker('Stock voices')

    expect(screen.getByRole('button', { name: 'Select Neil' })).toHaveAccessibleDescription(
      /DashScope Qwen.*male.*English.*Professional news anchor.*Best for: News.*Explainers/i,
    )
  })

  it('plays only one stock sample at a time', async () => {
    const play = vi.fn(async () => undefined)
    const pause = vi.fn()
    class AudioDouble {
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      play = play
      pause = pause
    }
    vi.stubGlobal('Audio', AudioDouble)
    setup([], [], [
      { ...VOICES[0], sampleUrl: 'https://signed.example/ilmu.mp3' },
      { ...DASH_VOICE, sampleUrl: 'https://signed.example/neil.wav' },
    ])

    await openVoicePicker('Stock voices')
    await userEvent.click(screen.getByRole('button', { name: /play female 1 sample/i }))
    await userEvent.click(screen.getByRole('button', { name: /play neil sample/i }))

    expect(play).toHaveBeenCalledTimes(2)
    expect(pause).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: /pause neil sample/i })).toBeVisible()
  })

  it('keeps stock cards in one column on phones', async () => {
    viewportState.isPhone = true
    setup([], [], [...VOICES, DASH_VOICE])

    await userEvent.click(screen.getByRole('button', { name: 'Create voiceover' }))
    await openVoicePicker('Stock voices')

    expect(screen.getByTestId('stock-voice-groups')).toHaveClass('grid-cols-1')
  })

  it('shows results first on phones and opens creation in a sheet', async () => {
    viewportState.isPhone = true
    setup()

    expect(screen.getByRole('heading', { name: 'My voiceovers' })).toBeVisible()
    expect(screen.queryByPlaceholderText(/paste or write the script/i)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Create voiceover' }))
    expect(screen.getByRole('dialog', { name: 'New voiceover' })).toBeVisible()
    expect(scriptBox()).toBeVisible()
  })

  it('uses the same task-first creation heading as the other studios', () => {
    setup()

    expect(screen.getByRole('heading', { level: 2, name: 'Create voiceover' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'AI Voice' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
  })

  it('sorts voiceover creations without changing the stored generation order', async () => {
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    })
    const generation = (id: string, inputText: string, createdAt: string): AiVoiceGeneration => ({
      id,
      model: ILMU_TTS_MODEL,
      voice_id: 'voice_1',
      voice_label: 'Female 1',
      input_text: inputText,
      word_count: 2,
      char_count: inputText.length,
      credits_charged: 1,
      credits_refunded: false,
      status: 'completed',
      audio_format: 'mp3',
      duration_sec: 2,
      error_code: null,
      error_message: null,
      created_at: createdAt,
      completed_at: createdAt,
      audioUrl: 'https://signed.example/audio.mp3',
    })
    setup([
      generation('new', 'Newest voiceover', '2026-08-24T10:00:00.000Z'),
      generation('old', 'Oldest voiceover', '2026-08-20T10:00:00.000Z'),
    ])

    const visibleScripts = () => within(screen.getByRole('list'))
      .getAllByRole('listitem')
      .map((item) => item.querySelector('p')?.textContent)
    expect(visibleScripts()).toEqual(['Newest voiceover', 'Oldest voiceover'])

    screen.getByRole('combobox', { name: 'Sort voiceovers' }).focus()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')

    expect(visibleScripts()).toEqual(['Oldest voiceover', 'Newest voiceover'])
  })

  // Covers R5: displayed cost matches calculateVoiceCreditCost and updates live
  it('shows the usage cost from the shared cost function as the text changes', () => {
    setup()
    const text = 'x'.repeat(3_001)
    fireEvent.change(scriptBox(), { target: { value: text } })
    const expected = calculateVoiceCreditCost(ILMU_TTS_MODEL, text.length)
    expect(expected).toBe(15)
    expect(screen.getByTestId('credit-cost').textContent).toBe('$0.15')
  })

  it('disables submit when the script is empty', () => {
    setup()
    expect(generateButton()).toBeDisabled()
  })

  it('consumes a matching one-use voice draft into the script field', async () => {
    saveCreationPrefill({ mode: 'voice', script: 'A ready-to-record introduction.' })

    setup()

    await waitFor(() => expect(scriptBox()).toHaveValue('A ready-to-record introduction.'))
    expect(sessionStorage.getItem('a47.creator-creation-prefill')).toBeNull()
  })

  it('disables submit over the character cap and names the reason', () => {
    setup()
    fireEvent.change(scriptBox(), { target: { value: 'a '.repeat(3000) + 'x'.repeat(6000) } })
    expect(generateButton()).toBeDisabled()
    expect(screen.getByText(/over the model limit/i)).toBeInTheDocument()
  })

  it('surfaces a 402 as the API-provided insufficient-credits message', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 402,
      json: async () => ({ error: 'Not enough usage left. This generation needs $0.01.', required: 1 }),
    })
    setup()
    fireEvent.change(scriptBox(), { target: { value: 'Selamat pagi semua.' } })
    fireEvent.click(generateButton())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/not enough usage left.*\$0\.01/i))
    )
  })

  it('a failed generation shows the error and leaves the library unchanged', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => ({ error: 'Generation failed: provider error. Your credits have been refunded.' }),
    })
    setup()
    fireEvent.change(scriptBox(), { target: { value: 'Ujian suara.' } })
    fireEvent.click(generateButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(screen.getByText(/your generated voiceovers appear here/i)).toBeInTheDocument()
  })

  it('keeps the queued card when a server error leaves the generation outcome unconfirmed', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Internal server error' }),
    })
    setup()
    fireEvent.change(scriptBox(), { target: { value: 'Keep this queued until its outcome is known.' } })
    fireEvent.click(generateButton())

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Internal server error'))
    expect(screen.getByRole('status', { name: 'Generating voiceover' })).toBeVisible()
  })

  it('shows a queued voiceover card while the generation request is still pending', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise(() => undefined))
    setup()

    fireEvent.change(scriptBox(), { target: { value: 'This should appear before synthesis finishes.' } })
    fireEvent.click(generateButton())

    await waitFor(() => expect(screen.getByRole('status', { name: 'Generating voiceover' })).toBeVisible())
    expect(screen.getByRole('status', { name: 'Generating voiceover' })).toHaveTextContent(
      'This should appear before synthesis finishes.',
    )
    expect(screen.getByRole('status', { name: 'Generating voiceover' })).toHaveTextContent(/generating/i)
  })

  it('accepts three different voiceovers while earlier requests run and blocks a fourth', async () => {
    const requests: Array<{ text: string; resolve: (value: unknown) => void }> = []
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation((_url: string, init: RequestInit) =>
      new Promise(resolve => requests.push({ text: JSON.parse(init.body as string).text, resolve })))
    setup()

    for (const script of ['First script.', 'Second script.', 'Third script.']) {
      fireEvent.change(scriptBox(), { target: { value: script } })
      fireEvent.click(generateButton())
    }

    expect(requests.map(request => request.text)).toEqual(['First script.', 'Second script.', 'Third script.'])
    expect(screen.getAllByRole('status', { name: 'Generating voiceover' })).toHaveLength(3)
    fireEvent.change(scriptBox(), { target: { value: 'Fourth script.' } })
    expect(generateButton()).toBeDisabled()

    requests[0].resolve({ ok: false, status: 502, json: async () => ({ error: 'Generation failed.' }) })
    await waitFor(() => expect(generateButton()).toBeEnabled())
    fireEvent.click(generateButton())
    expect(requests.map(request => request.text)).toContain('Fourth script.')
  })

  it('preserves a newer draft when an earlier voiceover completes', async () => {
    let finishFirst: (value: unknown) => void = () => {}
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation(() => new Promise(resolve => { finishFirst = resolve }))
    setup()
    fireEvent.change(scriptBox(), { target: { value: 'First script.' } })
    fireEvent.click(generateButton())
    fireEvent.change(scriptBox(), { target: { value: 'New draft.' } })
    finishFirst({ ok: true, status: 200, json: async () => ({
      generation: { id: 'voice-1', status: 'completed', input_text: 'First script.', voice_id: 'voice_1', voice_label: 'Female 1', credits_charged: 1, created_at: new Date().toISOString() },
      audioUrl: null,
    }) })
    await waitFor(() => expect(screen.getByText('First script.')).toBeInTheDocument())
    expect(scriptBox()).toHaveValue('New draft.')
  })

  it('reopens a slot when polling finds a voiceover completed in another tab', async () => {
    const pending: AiVoiceGeneration[] = [1, 2, 3].map(index => ({
      id: `voice-${index}`, model: ILMU_TTS_MODEL, voice_id: 'voice_1', voice_label: 'Female 1',
      input_text: `Script ${index}`, word_count: 2, char_count: 8, credits_charged: 1,
      credits_refunded: false, status: 'processing', audio_format: null, duration_sec: null,
      error_code: null, error_message: null, created_at: new Date().toISOString(),
      completed_at: null, audioUrl: null,
    }))
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, json: async () => ({
      generations: [{ ...pending[0], status: 'completed', audioUrl: 'https://signed.example/voice.mp3' }, ...pending.slice(1)],
    }) })
    vi.useFakeTimers()
    try {
      setup(pending)
      fireEvent.change(scriptBox(), { target: { value: 'Next script.' } })
      expect(generateButton()).toBeDisabled()
      await act(() => vi.advanceTimersByTimeAsync(5000))
      expect(generateButton()).toBeEnabled()
    } finally { vi.useRealTimers() }
  })

  it('keeps an asynchronous voiceover failure in the library with its refund line', async () => {
    const pending: AiVoiceGeneration = {
      id: 'voice-failed', model: ILMU_TTS_MODEL, voice_id: 'voice_1', voice_label: 'Female 1',
      input_text: 'A short script', word_count: 3, char_count: 14, credits_charged: 1,
      credits_refunded: false, status: 'processing', audio_format: null, duration_sec: null,
      error_code: null, error_message: null, created_at: new Date().toISOString(), completed_at: null,
    }
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, json: async () => ({
      generations: [{ ...pending, status: 'failed', credits_refunded: true,
        error_message: 'The voice service could not read this script.' }],
    }) })
    vi.useFakeTimers()
    try {
      setup([pending])
      await act(() => vi.advanceTimersByTimeAsync(5000))
      expect(screen.getByText('A short script')).toBeVisible()
      expect(screen.getByText(/The voice service could not read this script/)).toBeVisible()
      expect(screen.getByText(/\$0\.01 returned/)).toBeVisible()
    } finally { vi.useRealTimers() }
  })

  it('a successful generation lands at the top of the library', async () => {
    const generationId = '44444444-4444-4444-8444-444444444444'
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(generationId)
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        generation: {
          id: generationId, model: ILMU_TTS_MODEL, voice_id: 'voice_1', voice_label: 'Female 1', input_text: 'Ujian suara.',
          word_count: 2, credits_charged: 1, status: 'completed', audio_format: 'mp3',
          duration_sec: 2, error_message: null, created_at: new Date().toISOString(), completed_at: new Date().toISOString(),
        },
        audioUrl: 'https://signed.example/gen-1.mp3',
      }),
    })
    setup()
    fireEvent.change(scriptBox(), { target: { value: 'Ujian suara.' } })
    fireEvent.click(generateButton())
    await waitFor(() => expect(screen.getByText('Ujian suara.')).toBeInTheDocument())
    // ENG-1062 — the download is a save button now, not a link; the player carries the signed URL.
    expect(screen.getByRole('button', { name: /download mp3/i })).toBeInTheDocument()
    expect(document.querySelector('audio')).toHaveAttribute('src', 'https://signed.example/gen-1.mp3')
    // the composer clears for the next job — the script lives on in the library entry
    expect(scriptBox()).toHaveValue('')
  })

  it('a FAILED generation keeps the script so the user can retry without re-pasting', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => ({ error: 'Generation failed. Your credits have been refunded.' }),
    })
    setup()
    fireEvent.change(scriptBox(), { target: { value: 'Ujian gagal.' } })
    fireEvent.click(generateButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(scriptBox()).toHaveValue('Ujian gagal.')
  })

  it('sends a clone record ID, never a provider ID', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false, status: 500, json: async () => ({ error: 'not generated' }),
    })
    setup([], [READY_CLONE])
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /select maya/i }))
    await userEvent.type(scriptBox(), 'Ujian suara.')
    await userEvent.click(generateButton())
    const call = (fetch as ReturnType<typeof vi.fn>).mock.calls.at(-1)
    expect(JSON.parse(call?.[1]?.body as string)).toMatchObject({
      generationId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      text: 'Ujian suara.', voice: { type: 'clone', cloneId: 'clone-1' },
    })
    expect(call?.[1]?.body).not.toContain('provider')
  })

  it('preserves the stock payload and current default', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false, status: 500, json: async () => ({ error: 'not generated' }),
    })
    setup()
    expect(screen.getByRole('button', { name: /choose voice.*female 1 selected/i })).toBeVisible()
    fireEvent.change(scriptBox(), { target: { value: 'Ujian suara.' } })
    fireEvent.click(generateButton())
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(JSON.parse((fetch as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[1]?.body as string)).toMatchObject({
      generationId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      text: 'Ujian suara.',
      voice: { type: 'stock', model: ILMU_TTS_MODEL, voiceId: 'voice_1' },
    })
  })

  it.each([
    ['stock', false],
    ['clone', true],
  ])('retains one browser generation ID across a lost %s response and retry', async (_kind, useClone) => {
    const generationId = '33333333-3333-4333-8333-333333333333'
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(generationId)
    ;(fetch as ReturnType<typeof vi.fn>)
      .mockRejectedValueOnce(new TypeError('connection lost'))
      .mockResolvedValueOnce({
        ok: false,
        status: 202,
        json: async () => ({ error: 'Outcome is unconfirmed; still processing.', outcome: 'pending' }),
      })
    setup([], useClone ? [READY_CLONE] : [])
    if (useClone) {
      await openVoicePicker('My voices')
      await userEvent.click(screen.getByRole('button', { name: /select maya/i }))
    }
    fireEvent.change(scriptBox(), { target: { value: 'Ujian suara.' } })

    fireEvent.click(generateButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/outcome.*unconfirmed/i)))
    fireEvent.click(generateButton())
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))

    const bodies = (fetch as ReturnType<typeof vi.fn>).mock.calls.map((call) => JSON.parse(call[1]?.body as string))
    expect(bodies.map((body) => body.generationId)).toEqual([generationId, generationId])
    expect(globalThis.crypto.randomUUID).toHaveBeenCalledOnce()
    expect(scriptBox()).toHaveValue('Ujian suara.')
    expect(screen.getAllByRole('status', { name: 'Generating voiceover' })).toHaveLength(1)
  })

  it('uses explicit outcome-unconfirmed copy after a network loss', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockRejectedValue(new TypeError('connection lost'))
    setup()
    fireEvent.change(scriptBox(), { target: { value: 'Ujian suara.' } })
    fireEvent.click(generateButton())
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/outcome.*unconfirmed/i)))
    expect(toast.error).not.toHaveBeenCalledWith(expect.stringMatching(/nothing was generated/i))
  })

  it('disables clone creation from the known balance while stock generation stays usable', async () => {
    creditState.balance = 1
    setup()
    await openVoicePicker()
    expect(screen.getByRole('button', { name: /new voice clone/i })).toBeDisabled()
    await userEvent.click(screen.getByRole('tab', { name: 'My voices' }))
    expect(screen.getByRole('link', { name: /get more usage/i })).toHaveAttribute('href', '/dashboard/settings?tab=billing')
    await closeVoicePicker()
    fireEvent.change(scriptBox(), { target: { value: 'Stock remains usable.' } })
    expect(generateButton()).toBeEnabled()
  })

  it('does not overwrite a manual stock selection when a clone finishes registering', async () => {
    const registering = { ...READY_CLONE, status: 'registering' as const }
    const view = render(studio([registering]))
    await openVoicePicker('Stock voices')
    await userEvent.click(screen.getByRole('button', { name: 'Select Male 1' }))
    view.rerender(studio([{ ...registering, status: 'ready' }]))
    expect(screen.getByRole('button', { name: /choose voice.*male 1 selected/i })).toBeVisible()
  })

  it('reconstructs every ambiguous clone from server-safe initial rows after a full reload', async () => {
    vi.useFakeTimers()
    const ambiguous = [
      { ...READY_CLONE, id: 'clone-a', name: 'Maya', status: 'registering' as const },
      {
        ...READY_CLONE,
        id: 'clone-b',
        name: 'Rafi',
        status: 'failed' as const,
        errorCode: 'timeout' as const,
        creditsCharged: 0,
      },
    ]
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ voices: ambiguous }),
    })
    const view = render(studio(ambiguous))

    await act(async () => { await vi.advanceTimersByTimeAsync(120_000) })
    fireEvent.click(screen.getByRole('button', { name: /choose voice.*selected/i }))
    fireEvent.click(screen.getByRole('tab', { name: 'My voices' }))
    expect(screen.getByRole('button', { name: /check maya again/i })).toBeVisible()
    expect(screen.getByRole('button', { name: /check rafi again/i })).toBeVisible()
    view.unmount()
    vi.useRealTimers()
  })

  it('falls back to the first stock voice after deleting the active clone', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation(async (url: string, options?: RequestInit) => {
      if (url === '/api/voices/clone-1' && options?.method === 'DELETE') {
        return { ok: true, status: 200, json: async () => ({ success: true }) }
      }
      if (url === '/api/voices') return { ok: true, status: 200, json: async () => ({ voices: [] }) }
      return { ok: false, status: 500, json: async () => ({}) }
    })
    setup([], [READY_CLONE])
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /select maya/i }))
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /more actions for maya/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /delete maya permanently/i }))
    await closeVoicePicker()
    await waitFor(() => expect(screen.getByRole('button', { name: /choose voice.*female 1 selected/i })).toBeVisible())
  })

  it('keeps stock fallback and the durable deleting row when cleanup returns 502', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/voices/clone-1' && options?.method === 'DELETE') {
        return Promise.resolve({ ok: false, status: 502, json: async () => ({ error: 'private provider failure' }) })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ voices: [{ ...READY_CLONE, status: 'deleting', sampleUrl: null }] }),
      })
    })
    setup([], [READY_CLONE])
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /select maya/i }))
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /more actions for maya/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /delete maya permanently/i }))

    await waitFor(() => expect(screen.getByRole('button', { name: /retry cleanup for maya/i })).toBeVisible())
    expect(screen.queryByRole('button', { name: /select maya/i })).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain('private provider failure')
    await closeVoicePicker()
    expect(screen.getByRole('button', { name: /choose voice.*female 1 selected/i })).toBeVisible()
  })

  it('never revives a deleting clone when a pre-delete list request returns cached ready state', async () => {
    let resolveStaleList: ((value: unknown) => void) | undefined
    let resolveAuthoritativeList: ((value: unknown) => void) | undefined
    let listCalls = 0
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/voices/clone-1' && options?.method === 'DELETE') {
        return Promise.resolve({ ok: false, status: 502, json: async () => ({ error: 'private cleanup detail' }) })
      }
      if (url === '/api/voices') {
        listCalls += 1
        return new Promise((resolve) => {
          if (listCalls === 1) resolveStaleList = resolve
          else resolveAuthoritativeList = resolve
        })
      }
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
    })
    setup([], [READY_CLONE])

    await openVoicePicker()
    await userEvent.click(screen.getByRole('button', { name: /new voice clone/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(listCalls).toBe(1)
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /select maya/i }))
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /more actions for maya/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /delete maya permanently/i }))

    resolveStaleList?.({ ok: true, status: 200, json: async () => ({ voices: [READY_CLONE] }) })
    await waitFor(() => expect(listCalls).toBe(2))
    expect(screen.queryByRole('button', { name: /select maya/i })).not.toBeInTheDocument()

    resolveAuthoritativeList?.({
      ok: true,
      status: 200,
      json: async () => ({ voices: [{ ...READY_CLONE, status: 'deleting', sampleUrl: null }] }),
    })
    await waitFor(() => expect(screen.getByRole('button', { name: /retry cleanup for maya/i })).toBeVisible())
    expect(screen.queryByRole('button', { name: /select maya/i })).not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain('private cleanup detail')
    await closeVoicePicker()
    expect(screen.getByRole('button', { name: /choose voice.*female 1 selected/i })).toBeVisible()
  })

  it('keeps the delete tombstone through stale ready state after successful cleanup', async () => {
    let resolveStaleList: ((value: unknown) => void) | undefined
    let resolveAuthoritativeList: ((value: unknown) => void) | undefined
    let listCalls = 0
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/voices/clone-1' && options?.method === 'DELETE') {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ success: true }) })
      }
      if (url === '/api/voices') {
        listCalls += 1
        return new Promise((resolve) => {
          if (listCalls === 1) resolveStaleList = resolve
          else resolveAuthoritativeList = resolve
        })
      }
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
    })
    setup([], [READY_CLONE])

    await openVoicePicker()
    await userEvent.click(screen.getByRole('button', { name: /new voice clone/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /select maya/i }))
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /more actions for maya/i }))
    await userEvent.click(screen.getByRole('menuitem', { name: /delete/i }))
    await userEvent.click(screen.getByRole('button', { name: /delete maya permanently/i }))

    resolveStaleList?.({ ok: true, status: 200, json: async () => ({ voices: [READY_CLONE] }) })
    await waitFor(() => expect(listCalls).toBe(2))
    expect(screen.queryByRole('button', { name: /select maya/i })).not.toBeInTheDocument()

    resolveAuthoritativeList?.({ ok: true, status: 200, json: async () => ({ voices: [] }) })
    await waitFor(() => expect(screen.queryByText('Maya')).not.toBeInTheDocument())
    await closeVoicePicker()
    expect(screen.getByRole('button', { name: /choose voice.*female 1 selected/i })).toBeVisible()
  })

  it('keeps the script composer visible while My Voices is empty or creating', async () => {
    setup()
    await openVoicePicker('My voices')
    expect(screen.getByText('My Voices')).toBeVisible()
    expect(scriptBox()).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: /create your first voice/i }))
    expect(screen.getByRole('dialog', { name: /clone your voice/i })).toBeVisible()
    expect(screen.getByText(/review the usage reservation/i)).toBeVisible()
  })

  it('stops the stock preview exactly once when a clone preview starts', async () => {
    const play = vi.fn(async () => undefined)
    const pause = vi.fn()
    class AudioDouble {
      onended: (() => void) | null = null
      onerror: (() => void) | null = null
      play = play
      pause = pause
    }
    vi.stubGlobal('Audio', AudioDouble)
    render(
      <VoiceStudio
        stockVoices={[{ ...VOICES[0], sampleUrl: 'https://signed.example/stock' }]}
        initialClones={[{ ...READY_CLONE, sampleUrl: 'https://signed.example/clone' }]}
        initialGenerations={[]}
      />,
    )
    await openVoicePicker('Stock voices')
    await userEvent.click(screen.getByRole('button', { name: /play female 1 sample/i }))
    expect(pause).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('tab', { name: 'My voices' }))
    await userEvent.click(screen.getByRole('button', { name: /play maya sample/i }))
    expect(play).toHaveBeenCalledTimes(2)
    expect(pause).toHaveBeenCalledTimes(1)
  })

  it('creates one stable-ID card immediately and reconciles the returned durable row without a duplicate', async () => {
    const cloneId = '11111111-1111-4111-8111-111111111111'
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(cloneId)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    let finishPost: ((value: unknown) => void) | undefined
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/voices' && options?.method === 'POST') {
        return new Promise((resolve) => { finishPost = resolve })
      }
      if (url === '/api/voices') {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ voices: [{ ...READY_CLONE, id: cloneId, status: 'registering' }] }) })
      }
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
    })
    setup()
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /create your first voice/i }))
    await userEvent.type(screen.getByLabelText(/voice name/i), 'Maya')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.upload(screen.getByLabelText('Voice sample upload'), new File(['audio'], 'maya.mp3', { type: 'audio/mpeg' }))
    await userEvent.selectOptions(screen.getByLabelText('Language spoken in this recording'), 'en')
    await userEvent.click(screen.getByRole('button', { name: new RegExp(`create “maya” — \\$${(VOICE_CLONE_COST / 100).toFixed(2)}`, 'i') }))

    expect(document.querySelectorAll(`[data-clone-id="${cloneId}"]`)).toHaveLength(1)
    expect(document.querySelector(`[data-clone-id="${cloneId}"]`)).toHaveTextContent(/starting voice creation|usually ready/i)

    await waitFor(() => expect(finishPost).toBeTypeOf('function'))
    finishPost?.({
      ok: true,
      status: 200,
      json: async () => ({ voice: { ...READY_CLONE, id: cloneId, status: 'registering' } }),
    })
    await waitFor(() => expect(document.querySelector(`[data-clone-id="${cloneId}"]`)).toHaveTextContent(/usually ready in under a minute/i))
    expect(document.querySelectorAll(`[data-clone-id="${cloneId}"]`)).toHaveLength(1)
  })

  it('treats a successful asynchronous clone registration as a pending card, not a retryable failure', async () => {
    const cloneId = '11111111-1111-4111-8111-111111111111'
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(cloneId)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/voices' && options?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({
            voice: { ...READY_CLONE, id: cloneId, status: 'registering', requiresStatusRefresh: true },
          }),
        })
      }
      if (url === '/api/voices') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ voices: [{ ...READY_CLONE, id: cloneId, status: 'registering', requiresStatusRefresh: true }] }),
        })
      }
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
    })
    setup()
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /create your first voice/i }))
    await userEvent.type(screen.getByLabelText(/voice name/i), 'Maya')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.upload(screen.getByLabelText('Voice sample upload'), new File(['audio'], 'maya.mp3', { type: 'audio/mpeg' }))
    await userEvent.selectOptions(screen.getByLabelText('Language spoken in this recording'), 'en')
    await userEvent.click(screen.getByRole('button', { name: new RegExp(`create “maya” — \\$${(VOICE_CLONE_COST / 100).toFixed(2)}`, 'i') }))

    await waitFor(() => expect(document.querySelector(`[data-clone-id="${cloneId}"]`)).toHaveTextContent(/still being prepared/i))
    expect(document.querySelector(`[data-clone-id="${cloneId}"]`)).toHaveTextContent(/selected automatically when ready/i)
    expect(screen.queryByRole('button', { name: /select maya/i })).not.toBeInTheDocument()
  })

  it('closes the creation sheet before the provider response and keeps stock/script controls usable', async () => {
    const cloneId = '11111111-1111-4111-8111-111111111111'
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(cloneId)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/voices' && options?.method === 'POST') return new Promise(() => undefined)
      if (url === '/api/voices') return Promise.resolve({ ok: true, status: 200, json: async () => ({ voices: [] }) })
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
    })
    setup()
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /create your first voice/i }))
    await userEvent.type(screen.getByLabelText(/voice name/i), 'Maya')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.upload(screen.getByLabelText('Voice sample upload'), new File(['audio'], 'maya.mp3', { type: 'audio/mpeg' }))
    await userEvent.selectOptions(screen.getByLabelText('Language spoken in this recording'), 'en')
    await userEvent.click(screen.getByRole('button', { name: new RegExp(`create “maya” — \\$${(VOICE_CLONE_COST / 100).toFixed(2)}`, 'i') }))

    expect(screen.queryByRole('dialog', { name: /clone your voice/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /choose voice.*female 1 selected/i })).toBeEnabled()
    fireEvent.change(scriptBox(), { target: { value: 'Write while the clone is processing.' } })
    expect(scriptBox()).toHaveValue('Write while the clone is processing.')
    expect(document.querySelector(`[data-clone-id="${cloneId}"]`)).toHaveTextContent(/preparing your voice/i)
  })

  it('returns a submitted clone to visible My voices progress instead of the stock picker', async () => {
    const cloneId = '11111111-1111-4111-8111-111111111111'
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(cloneId)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/voices' && options?.method === 'POST') return new Promise(() => undefined)
      if (url === '/api/voices') return Promise.resolve({ ok: true, status: 200, json: async () => ({ voices: [] }) })
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
    })
    setup()
    await openVoicePicker()
    expect(screen.getByRole('tab', { name: 'Stock voices' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(screen.getByRole('button', { name: /new voice clone/i }))
    await userEvent.type(screen.getByLabelText(/voice name/i), 'Maya')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.upload(screen.getByLabelText('Voice sample upload'), new File(['audio'], 'maya.mp3', { type: 'audio/mpeg' }))
    await userEvent.selectOptions(screen.getByLabelText('Language spoken in this recording'), 'en')
    await userEvent.click(screen.getByRole('button', { name: new RegExp(`create “maya” — \\$${(VOICE_CLONE_COST / 100).toFixed(2)}`, 'i') }))

    expect(screen.queryByRole('dialog', { name: /clone your voice/i })).not.toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Choose a voice' })).toBeVisible()
    expect(screen.getByRole('tab', { name: 'My voices' })).toHaveAttribute('aria-selected', 'true')
    const pendingCard = document.querySelector(`[data-clone-id="${cloneId}"]`)
    expect(pendingCard).toBeVisible()
    expect(pendingCard).toHaveTextContent(
      /preparing your voice.*usually ready in under a minute.*selected automatically when ready/i,
    )
    expect(pendingCard?.querySelector('[role="status"]')).toHaveTextContent(/preparing your voice/i)
  })

  it('bounds an event storm to one active and one trailing refresh before a new cycle', async () => {
    let resolveFirst: ((value: unknown) => void) | undefined
    let resolveSecond: ((value: unknown) => void) | undefined
    let resolveThird: ((value: unknown) => void) | undefined
    let listCalls = 0
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
      if (url !== '/api/voices') return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
      listCalls += 1
      return new Promise((resolve) => {
        if (listCalls === 1) resolveFirst = resolve
        else if (listCalls === 2) resolveSecond = resolve
        else resolveThird = resolve
      })
    })
    setup()

    const triggerRefresh = async () => {
      await openVoicePicker()
      await userEvent.click(screen.getByRole('button', { name: /new voice clone/i }))
      await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    }
    await triggerRefresh()
    await triggerRefresh()
    await triggerRefresh()
    expect(listCalls).toBe(1)

    resolveFirst?.({ ok: true, status: 200, json: async () => ({ voices: [{ ...READY_CLONE, name: 'First' }] }) })
    await waitFor(() => expect(listCalls).toBe(2))
    await triggerRefresh()
    await triggerRefresh()
    await triggerRefresh()
    expect(listCalls).toBe(2)
    resolveSecond?.({ ok: true, status: 200, json: async () => ({ voices: [{ ...READY_CLONE, name: 'Newest' }] }) })
    await openVoicePicker('My voices')
    await waitFor(() => expect(within(voicePickerSurface()!).getByText('Newest')).toBeVisible())
    await waitFor(() => expect(listCalls).toBe(2))
    expect(screen.queryByText('First')).not.toBeInTheDocument()
    await closeVoicePicker()

    await triggerRefresh()
    await waitFor(() => expect(listCalls).toBe(3))
    resolveThird?.({ ok: true, status: 200, json: async () => ({ voices: [{ ...READY_CLONE, name: 'Later' }] }) })
    await openVoicePicker('My voices')
    await waitFor(() => expect(screen.getByText('Later')).toBeVisible())
  })

  it('deduplicates sheet success close and finish into one list request', async () => {
    const cloneId = '11111111-1111-4111-8111-111111111111'
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(cloneId)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sample')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    let listCalls = 0
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/voices' && options?.method === 'POST') {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ voice: { ...READY_CLONE, id: cloneId } }) })
      }
      if (url === '/api/voices') {
        listCalls += 1
        return new Promise(() => undefined)
      }
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
    })
    setup()
    await openVoicePicker('My voices')
    await userEvent.click(screen.getByRole('button', { name: /create your first voice/i }))
    await userEvent.type(screen.getByLabelText(/voice name/i), 'Maya')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.upload(screen.getByLabelText('Voice sample upload'), new File(['audio'], 'maya.mp3', { type: 'audio/mpeg' }))
    await userEvent.selectOptions(screen.getByLabelText('Language spoken in this recording'), 'en')
    await userEvent.click(screen.getByRole('button', { name: new RegExp(`create “maya” — \\$${(VOICE_CLONE_COST / 100).toFixed(2)}`, 'i') }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /clone your voice/i })).not.toBeInTheDocument())
    expect(listCalls).toBe(1)
  })

  it('aborts an in-flight list refresh on unmount', async () => {
    let signal: AbortSignal | undefined
    ;(fetch as ReturnType<typeof vi.fn>).mockImplementation((_url: string, options?: RequestInit) => {
      signal = options?.signal ?? undefined
      return new Promise(() => undefined)
    })
    const view = setup()
    await openVoicePicker()
    await userEvent.click(screen.getByRole('button', { name: /new voice clone/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(signal).toBeDefined())
    view.unmount()
    expect(signal?.aborted).toBe(true)
  })
})

/**
 * ENG-303 U10 — the phone pass (R2, R6, R23). Voice now follows the results-first
 * creation-sheet pattern used by the image and video studios.
 *
 * `Test expectation`: padding, tab-bar clearance and legibility at 320px are CSS-only
 * outcomes, unassertable under jsdom with `css: false`. Real layout proof belongs to
 * the Task 9 browser walkthrough; this suite only asserts structural overflow guards
 * and touch-target classes under jsdom.
 */
describe('VoiceStudio — phone pass (ENG-303 U10)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    viewportState.isPhone = true
    vi.stubGlobal('fetch', vi.fn())
  })

  it('keeps the in-progress state on the generate button, with an accessible name', async () => {
    let release: (value: unknown) => void = () => {}
    ;(fetch as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((resolve) => {
        release = resolve
      })
    )

    setup()
    await userEvent.click(screen.getByRole('button', { name: 'Create voiceover' }))
    fireEvent.change(scriptBox(), { target: { value: 'Ujian suara.' } })
    fireEvent.click(generateButton())

    const busy = await screen.findByRole('button', { name: /generating/i })
    expect(busy).toHaveAttribute('aria-busy', 'true')

    release({
      ok: false,
      status: 502,
      json: async () => ({ error: 'The voice provider could not generate this voiceover. Your credits have been refunded.' }),
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The voice provider could not generate this voiceover. Your credits have been refunded.',
    )
    expect(screen.getByRole('dialog', { name: 'New voiceover' })).toBeVisible()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('leaves the voice picker fully operable — label and sample are separate controls', async () => {
    render(
      <VoiceStudio
        stockVoices={[{ ...VOICES[0], sampleUrl: 'https://example.test/s.mp3' }]}
        initialClones={[]}
        initialGenerations={[]}
      />
    )

    await userEvent.click(screen.getByRole('button', { name: 'Create voiceover' }))
    await openVoicePicker('Stock voices')
    const select = screen.getByRole('button', { name: 'Select Female 1' })
    const preview = screen.getByRole('button', { name: /play female 1 sample/i })
    expect(select).toHaveAttribute('aria-pressed', 'true')
    expect(select).toHaveClass('min-h-[44px]')
    expect(preview).toHaveClass('h-11', 'w-11')
    expect(`${select.className} ${preview.className}`).not.toMatch(/lg:(?:min-h-0|h-auto|w-auto)/)
    expect(select.closest('section')?.innerHTML).not.toContain('border-editorial-rule')
  })
})


it('restores the original stock voice and script without generating', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ voices: [] }) })
  vi.stubGlobal('fetch', fetcher)
  render(<VoiceStudio stockVoices={[...VOICES, DASH_VOICE]} initialClones={[]} initialGenerations={[]} initialRecreation={{ kind: 'voiceover', id: 'saved-voice', script: 'Original narration', model: DASHSCOPE_FLASH_TTS_MODEL, voiceId: DASH_VOICE.id }} />)
  expect(scriptBox()).toHaveValue('Original narration')
  expect(screen.getByRole('button', { name: /choose voice.*Neil selected/i })).toBeVisible()
  expect(fetcher.mock.calls.filter(call => call[1]?.method === 'POST')).toHaveLength(0)
})

it('requires reselection when the original cloned voice was deleted', async () => {
  render(<VoiceStudio stockVoices={VOICES} initialClones={[]} initialGenerations={[]} initialRecreation={{ kind: 'voiceover', id: 'deleted-clone', script: 'Original narration', model: 'qwen3-tts-vc-2026-01-22', voiceId: 'missing-clone' }} />)
  expect(screen.getByRole('alert')).toHaveTextContent('original voice is unavailable')
  expect(generateButton()).toBeDisabled()
})


it('blocks the default stock voice while the original clone is still loading', async () => {
  viewportState.isPhone = false
  let finishGallery: (gallery: VoiceStudioGallery) => void = () => {}
  const galleryPromise = new Promise<VoiceStudioGallery>(resolve => { finishGallery = resolve })
  render(<VoiceStudio stockVoices={VOICES} initialClones={[]} initialGenerations={[]} galleryPromise={galleryPromise} initialRecreation={{ kind: 'voiceover', id: 'loading-clone', script: 'Original narration', model: 'qwen3-tts-vc-2026-01-22', voiceId: READY_CLONE.id }} />)
  expect(scriptBox()).toHaveValue('Original narration')
  expect(generateButton()).toBeDisabled()
  expect(screen.getByText('Loading the original voice…')).toBeVisible()
  await act(async () => finishGallery({ stockVoices: VOICES, initialClones: [READY_CLONE], initialGenerations: [] }))
  await waitFor(() => expect(screen.getByRole('button', { name: /choose voice.*Maya selected/i })).toBeVisible())
  expect(generateButton()).toBeEnabled()
})
