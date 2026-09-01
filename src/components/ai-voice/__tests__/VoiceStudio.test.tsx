import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { VoiceStudio } from '../VoiceStudio'
import { calculateVoiceCreditCost, countWords, ILMU_TTS_MODEL } from '@/lib/ai/ai-voice-models'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
import { toast } from 'sonner'

const VOICES = [
  { id: 'voice_1', slug: 'ilmu-female-1', label: 'Female 1', gender: 'female' as const, sampleUrl: null },
  { id: 'voice_2', slug: 'ilmu-male-1', label: 'Male 1', gender: 'male' as const, sampleUrl: null },
]

function setup(initialGenerations = []) {
  return render(<VoiceStudio voices={VOICES} initialGenerations={initialGenerations} />)
}

const scriptBox = () => screen.getByPlaceholderText(/paste or write the script/i)
const generateButton = () => screen.getByRole('button', { name: /generate voiceover/i })

describe('VoiceStudio', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('fetch', vi.fn())
  })

  it('uses AI Voice as a studio section beneath the Create page title', () => {
    setup()

    expect(screen.getByRole('heading', { level: 2, name: 'AI Voice' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
  })

  // Covers R5: displayed cost matches calculateVoiceCreditCost and updates live
  it('shows the credit cost from the shared cost function as the text changes', () => {
    setup()
    const text = Array.from({ length: 320 }, (_, i) => `kata${i}`).join(' ')
    fireEvent.change(scriptBox(), { target: { value: text } })
    const expected = calculateVoiceCreditCost(ILMU_TTS_MODEL, countWords(text))
    expect(expected).toBe(3)
    expect(screen.getByTestId('credit-cost').textContent).toBe('3 credits')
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
      json: async () => ({ error: 'Insufficient credits. You need 1 credit for this generation.', required: 1 }),
    })
    setup()
    fireEvent.change(scriptBox(), { target: { value: 'Selamat pagi semua.' } })
    fireEvent.click(generateButton())
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/insufficient credits.*1 credit/i))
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

  it('a successful generation lands at the top of the library', async () => {
    ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        generation: {
          id: 'gen-1', model: ILMU_TTS_MODEL, voice_id: 'voice_1', input_text: 'Ujian suara.',
          word_count: 2, credits_charged: 1, status: 'completed', storage_path: 'u/gen-1.mp3',
          duration_sec: 2, error_message: null, created_at: new Date().toISOString(), completed_at: new Date().toISOString(),
        },
        audioUrl: 'https://signed.example/gen-1.mp3',
      }),
    })
    setup()
    fireEvent.change(scriptBox(), { target: { value: 'Ujian suara.' } })
    fireEvent.click(generateButton())
    await waitFor(() => expect(screen.getByText('Ujian suara.')).toBeInTheDocument())
    expect(screen.getByLabelText(/download mp3/i)).toHaveAttribute('href', 'https://signed.example/gen-1.mp3')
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
})

/**
 * ENG-303 U10 — the phone pass (R2, R6, R23). KTD4 rules out a creation sheet here and
 * leaves the synchronous generate lifecycle alone, so what is left to assert is that the
 * in-place spinner is still the feedback mechanism and still says so out loud.
 *
 * `Test expectation`: padding, tab-bar clearance and legibility at 320px are CSS-only
 * outcomes, unassertable under jsdom with `css: false` — the Verification Contract's
 * viewport sweep covers them.
 */
describe('VoiceStudio — phone pass (ENG-303 U10)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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
    fireEvent.change(scriptBox(), { target: { value: 'Ujian suara.' } })
    fireEvent.click(generateButton())

    const busy = await screen.findByRole('button', { name: /generating/i })
    expect(busy).toHaveAttribute('aria-busy', 'true')

    release({ ok: false, status: 500, json: async () => ({ error: 'nope' }) })
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
  })

  it('leaves the voice picker fully operable — label and sample are separate controls', () => {
    render(
      <VoiceStudio
        voices={[{ ...VOICES[0], sampleUrl: 'https://example.test/s.mp3' }]}
        initialGenerations={[]}
      />
    )

    expect(screen.getByRole('button', { name: 'Female 1' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /play female 1 sample/i })).toBeInTheDocument()
  })
})
