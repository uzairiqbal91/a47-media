import { VOICE_CLONE_COST } from '@/lib/ai/voice-clones'
import { formatUsageDollars } from '@/lib/usage/prices'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VoiceCloneSheet } from '../VoiceCloneSheet'
import type { StudioClonedVoice } from '@/lib/ai/voice-clones'

const CLONE_ID = '11111111-1111-4111-8111-111111111111'
const SECOND_CLONE_ID = '22222222-2222-4222-8222-222222222222'

const mockGetUserMedia = vi.fn()
const mockCreateObjectURL = vi.fn(() => `blob:sample-${mockCreateObjectURL.mock.calls.length}`)
const mockRevokeObjectURL = vi.fn()
const mockAudioPlay = vi.fn(async () => undefined)
const mockAudioPause = vi.fn()

class FakeAudio {
  onended: (() => void) | null = null
  onerror: (() => void) | null = null
  play = mockAudioPlay
  pause = mockAudioPause
}

/**
 * jsdom has no Web Audio at all, and `browser-pcm-wav` decodes EVERY sample — uploaded or recorded —
 * through it. Without this stub every path past sample selection throws before the language selector
 * renders, so the whole suite fails on an error that has nothing to do with what it is testing.
 * 20s at 24kHz mono sits inside VOICE_CLONE_MIN_SECONDS..MAX_SECONDS so validation passes.
 */
const FAKE_DECODE_RATE = 24_000

class FakeAudioContext {
  /** What the decoder reports. Set per-test where the assertion is about the measured duration. */
  static durationSeconds = 20
  static closed = 0
  async decodeAudioData(_data: ArrayBuffer): Promise<AudioBuffer> {
    const frames = Math.round(FakeAudioContext.durationSeconds * FAKE_DECODE_RATE)
    const channel = new Float32Array(frames)
    return {
      sampleRate: FAKE_DECODE_RATE,
      numberOfChannels: 1,
      length: frames,
      duration: FakeAudioContext.durationSeconds,
      getChannelData: () => channel,
    } as unknown as AudioBuffer
  }
  async close() {
    FakeAudioContext.closed += 1
  }
}

class FakeMediaRecorder {
  static supported = new Set(['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'])
  static instances: FakeMediaRecorder[] = []
  static throwOnConstruct = false
  static throwOnStart = false
  static throwOnStop = false
  static isTypeSupported = vi.fn((type: string) => FakeMediaRecorder.supported.has(type))

  mimeType: string
  state: RecordingState = 'inactive'
  ondataavailable: ((event: BlobEvent) => void) | null = null
  onstop: (() => void) | null = null
  onerror: ((event: Event) => void) | null = null

  constructor(
    readonly stream: MediaStream,
    options?: MediaRecorderOptions,
  ) {
    if (FakeMediaRecorder.throwOnConstruct) throw new DOMException('construction failed')
    this.mimeType = options?.mimeType ?? ''
    FakeMediaRecorder.instances.push(this)
  }

  start() {
    if (FakeMediaRecorder.throwOnStart) throw new DOMException('start failed')
    this.state = 'recording'
  }

  stop() {
    if (FakeMediaRecorder.throwOnStop) throw new DOMException('stop failed')
    if (this.state === 'inactive') return
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['recorded'], { type: this.mimeType }) } as BlobEvent)
    this.onstop?.()
  }
}

function response(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response
}

function voice(overrides: Partial<StudioClonedVoice> = {}): StudioClonedVoice {
  return {
    id: CLONE_ID,
    name: 'Maya',
    status: 'ready',
    sampleDurationSeconds: null,
    sampleUrl: null,
    creditsCharged: VOICE_CLONE_COST,
    creditsRefunded: false,
    errorCode: null,
    errorMessage: null,
    createdAt: '2026-08-18T00:00:00.000Z',
    ...overrides,
  }
}

function makeStream() {
  const stop = vi.fn()
  return { stream: { getTracks: () => [{ stop }] } as unknown as MediaStream, stop }
}

function Harness(props: Partial<React.ComponentProps<typeof VoiceCloneSheet>> = {}) {
  const [open, setOpen] = useState(props.open ?? true)
  const openerRef = useRef<HTMLButtonElement>(null)
  const close = () => {
    setOpen(false)
    openerRef.current?.focus()
  }
  return (
    <>
      <button ref={openerRef} type="button" onClick={() => setOpen(true)}>Open clone sheet</button>
      <div
        role="dialog"
        aria-label="Clone your voice"
        hidden={!open}
        onKeyDown={(event) => {
          if (event.key === 'Escape') close()
        }}
      >
        <button type="button" onClick={close}>Close</button>
        <VoiceCloneSheet
          open={open}
          initialName={props.initialName}
          availableCredits={props.availableCredits}
          onOpenChange={(next) => {
            setOpen(next)
            props.onOpenChange?.(next)
          }}
          onCreateStarted={props.onCreateStarted ?? vi.fn()}
          onCreated={props.onCreated ?? vi.fn()}
          onCreateFinished={props.onCreateFinished ?? vi.fn()}
        />
      </div>
    </>
  )
}

function renderSheet(props: Partial<React.ComponentProps<typeof VoiceCloneSheet>> = {}) {
  return render(<Harness {...props} />)
}

async function goToCapture(user: ReturnType<typeof userEvent.setup>, name = 'Maya') {
  await user.type(screen.getByLabelText(/voice name/i), name)
  await user.click(screen.getByRole('button', { name: 'Continue' }))
}

async function uploadSample(user: ReturnType<typeof userEvent.setup>, file = new File(['audio'], 'maya.mp3', { type: 'audio/mpeg' })) {
  await user.upload(screen.getByLabelText('Voice sample upload'), file)
}

async function goToReview(user: ReturnType<typeof userEvent.setup>) {
  await goToCapture(user)
  await uploadSample(user)
  await user.selectOptions(screen.getByLabelText('Language spoken in this recording'), 'en')
  expect(await screen.findByText('Step 3 of 3')).toBeVisible()
}

beforeEach(() => {
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
  vi.stubGlobal('AudioContext', FakeAudioContext)
  vi.stubGlobal('Audio', FakeAudio)
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: mockGetUserMedia },
  })
  vi.spyOn(URL, 'createObjectURL').mockImplementation(mockCreateObjectURL)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(mockRevokeObjectURL)
  vi.spyOn(globalThis.crypto, 'randomUUID')
    .mockReturnValueOnce(CLONE_ID)
    .mockReturnValue(SECOND_CLONE_ID)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(200, { voice: voice() })))
  FakeAudioContext.durationSeconds = 20
  FakeAudioContext.closed = 0
  FakeMediaRecorder.instances = []
  FakeMediaRecorder.supported = new Set(['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'])
  FakeMediaRecorder.throwOnConstruct = false
  FakeMediaRecorder.throwOnStart = false
  FakeMediaRecorder.throwOnStop = false
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  mockGetUserMedia.mockReset()
  mockCreateObjectURL.mockClear()
  mockRevokeObjectURL.mockClear()
  mockAudioPlay.mockClear()
  mockAudioPause.mockClear()
})

describe('VoiceCloneSheet guided flow', () => {
  it('starts a failed-clone retry with the prior display name but no prior sample', () => {
    renderSheet({ initialName: 'Maya' })
    expect(screen.getByLabelText(/voice name/i)).toHaveValue('Maya')
    expect(screen.queryByText(/maya\.mp3/i)).not.toBeInTheDocument()
  })

  it('uses a display class that actually hides the flow while it is inactive', () => {
    renderSheet({ open: false })

    const flow = screen.getByLabelText(/voice name/i).closest('.hidden')
    expect(flow).not.toBeNull()
    expect(flow).not.toHaveClass('flex')
  })

  it('does not call the API before the final action', async () => {
    const user = userEvent.setup()
    renderSheet()

    await goToCapture(user)

    expect(fetch).not.toHaveBeenCalled()
    expect(screen.getByText('Step 2 of 3')).toBeVisible()
  })

  it('uses the interface typeface for the clone name on review', async () => {
    const user = userEvent.setup()
    renderSheet()

    await goToReview(user)

    expect(screen.getByText('Maya', { selector: 'p' })).not.toHaveClass('font-heading')
  })

  it('rejects a blank or overlong name and announces the step error', async () => {
    const user = userEvent.setup()
    renderSheet()

    await user.type(screen.getByLabelText(/voice name/i), '   ')
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a voice name.')

    const input = screen.getByLabelText(/voice name/i)
    await user.clear(input)
    await user.type(input, 'x'.repeat(101))
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    expect(screen.getByRole('alert')).toHaveTextContent('100 characters or fewer')
  })

  it('gives Record and Upload equal button semantics, emphasis, and touch targets', async () => {
    const user = userEvent.setup()
    renderSheet()
    await goToCapture(user)

    const record = screen.getByRole('button', { name: 'Record' })
    const upload = screen.getByRole('button', { name: 'Upload' })
    expect(record).toBeEnabled()
    expect(upload).toBeEnabled()
    expect(record.className).toBe(upload.className)
    expect(record.className).toContain('min-h-[88px]')
  })

  it('moves back through all three named steps without submitting', async () => {
    const user = userEvent.setup()
    renderSheet()
    await goToReview(user)

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Step 2 of 3')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Step 1 of 3')).toBeVisible()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('describes the reservation separately from the final creation charge', async () => {
    const user = userEvent.setup()
    renderSheet()
    await goToCapture(user)
    expect(screen.getByText('Use 10–60 seconds with one clear speaker and little background noise.')).toBeVisible()

    await uploadSample(user)
    await user.selectOptions(screen.getByLabelText('Language spoken in this recording'), 'en')
    expect(screen.getByText(new RegExp(`temporarily reserves \\${formatUsageDollars(VOICE_CLONE_COST)} of usage`, 'i'))).toBeVisible()
    expect(screen.getByText(/becomes a one-time creation charge only after the provider accepts/i)).toBeVisible()
    expect(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` })).toBeEnabled()
  })

  it('disables creation and links to billing when a known balance is below the clone price', async () => {
    const user = userEvent.setup()
    renderSheet({ availableCredits: 1 })
    await goToReview(user)

    expect(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` })).toBeDisabled()
    expect(screen.getByRole('link', { name: /add extra usage/i })).toHaveAttribute(
      'href',
      '/dashboard/settings?tab=billing',
    )
  })
})

describe('VoiceCloneSheet capture', () => {
  it('records using the first server-supported MIME type and never falls back to OGG', async () => {
    const user = userEvent.setup()
    const { stream } = makeStream()
    mockGetUserMedia.mockResolvedValue(stream)
    FakeMediaRecorder.supported = new Set(['audio/mp4', 'audio/ogg'])
    renderSheet()
    await goToCapture(user)

    await user.click(screen.getByRole('button', { name: 'Record' }))

    expect(FakeMediaRecorder.instances[0]?.mimeType).toBe('audio/mp4')
    expect(FakeMediaRecorder.isTypeSupported).not.toHaveBeenCalledWith('audio/ogg')
  })

  it('keeps Upload usable when microphone permission is denied', async () => {
    const user = userEvent.setup()
    mockGetUserMedia.mockRejectedValue(new DOMException('Denied', 'NotAllowedError'))
    renderSheet()
    await goToCapture(user)

    await user.click(screen.getByRole('button', { name: 'Record' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/microphone access/i)
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled()
  })

  it('keeps Upload usable when no supported recording MIME exists and stops the acquired stream', async () => {
    const user = userEvent.setup()
    const { stream, stop } = makeStream()
    mockGetUserMedia.mockResolvedValue(stream)
    FakeMediaRecorder.supported = new Set(['audio/ogg'])
    renderSheet()
    await goToCapture(user)

    await user.click(screen.getByRole('button', { name: 'Record' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/recording is not supported/i)
    expect(stop).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled()
  })

  it('does not request microphone access when MediaRecorder is unavailable', async () => {
    const user = userEvent.setup()
    vi.stubGlobal('MediaRecorder', undefined)
    renderSheet()
    await goToCapture(user)

    await user.click(screen.getByRole('button', { name: 'Record' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/recording is not supported/i)
    expect(mockGetUserMedia).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled()
  })

  it('rejects a short recording and auto-stops an exact 60-second recording as valid', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const first = makeStream()
    const second = makeStream()
    mockGetUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream)
    renderSheet()
    await goToCapture(user)

    await user.click(screen.getByRole('button', { name: 'Record' }))
    await act(async () => vi.advanceTimersByTimeAsync(9_000))
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Record at least 10 seconds')
    expect(screen.getByText('Step 2 of 3')).toBeVisible()

    FakeAudioContext.durationSeconds = 60
    await user.click(screen.getByRole('button', { name: 'Record' }))
    await act(async () => vi.advanceTimersByTimeAsync(60_000))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('Step 3 of 3')).toBeVisible()
    expect(screen.getByText('Recording — 60 seconds')).toBeVisible()
  })

  it('cleans up and keeps Upload usable when MediaRecorder.start throws', async () => {
    const user = userEvent.setup()
    const { stream, stop } = makeStream()
    mockGetUserMedia.mockResolvedValue(stream)
    FakeMediaRecorder.throwOnStart = true
    renderSheet()
    await goToCapture(user)

    await user.click(screen.getByRole('button', { name: 'Record' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/recording could not start/i)
    expect(stop).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled()
  })

  it('cleans up and keeps Upload usable after a MediaRecorder runtime error', async () => {
    const user = userEvent.setup()
    const { stream, stop } = makeStream()
    mockGetUserMedia.mockResolvedValue(stream)
    renderSheet()
    await goToCapture(user)
    await user.click(screen.getByRole('button', { name: 'Record' }))

    await act(async () => FakeMediaRecorder.instances[0]?.onerror?.(new Event('error')))

    expect(screen.getByRole('alert')).toHaveTextContent(/recording stopped unexpectedly/i)
    expect(stop).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled()
  })

  it('cleans up and keeps Upload usable when MediaRecorder.stop throws', async () => {
    const user = userEvent.setup()
    const { stream, stop } = makeStream()
    mockGetUserMedia.mockResolvedValue(stream)
    renderSheet()
    await goToCapture(user)
    await user.click(screen.getByRole('button', { name: 'Record' }))
    FakeMediaRecorder.throwOnStop = true

    await user.click(screen.getByRole('button', { name: 'Stop recording' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/recording stopped unexpectedly/i)
    expect(stop).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled()
  })

  it.each([
    ['sample.wav', 'audio/wav'],
    ['sample.mp3', 'audio/mpeg'],
    ['sample.m4a', 'audio/mp4'],
    ['sample.webm', 'audio/webm'],
  ])('accepts supported %s uploads without pretending their duration was parsed', async (filename, type) => {
    const user = userEvent.setup()
    renderSheet()
    await goToCapture(user)

    await uploadSample(user, new File(['audio'], filename, { type }))

    expect(await screen.findByText('Step 3 of 3')).toBeVisible()
    expect(screen.getByText('The provider checks uploaded samples during creation.')).toBeVisible()
  })

  it('rejects unsupported extensions, zero-byte files, and files at or above 10 MB before review', async () => {
    const user = userEvent.setup()
    renderSheet()
    await goToCapture(user)

    fireEvent.change(screen.getByLabelText('Voice sample upload'), {
      target: { files: [new File(['audio'], 'sample.ogg', { type: 'audio/ogg' })] },
    })
    expect(screen.getByRole('alert')).toHaveTextContent('WAV, MP3, M4A, or WebM')

    const zero = new File([], 'empty.wav', { type: 'audio/wav' })
    fireEvent.change(screen.getByLabelText('Voice sample upload'), { target: { files: [zero] } })
    expect(screen.getByRole('alert')).toHaveTextContent(/cannot be empty/i)

    const large = new File([new Uint8Array(10 * 1024 * 1024)], 'sample.wav', { type: 'audio/wav' })
    fireEvent.change(screen.getByLabelText('Voice sample upload'), { target: { files: [large] } })
    expect(screen.getByRole('alert')).toHaveTextContent('under 10 MB')
    expect(screen.getByText('Step 2 of 3')).toBeVisible()
  })

  it('can replace or remove a sample and revokes its old preview URL', async () => {
    const user = userEvent.setup()
    renderSheet()
    await goToReview(user)
    const firstUrl = mockCreateObjectURL.mock.results[0]?.value

    await user.click(screen.getByRole('button', { name: 'Replace sample' }))
    expect(mockRevokeObjectURL).toHaveBeenCalledWith(firstUrl)
    expect(screen.getByText('Step 2 of 3')).toBeVisible()

    await uploadSample(user, new File(['new'], 'new.wav', { type: 'audio/wav' }))
    await user.click(screen.getByRole('button', { name: 'Remove sample' }))
    expect(screen.getByText('Step 2 of 3')).toBeVisible()
    expect(mockRevokeObjectURL).toHaveBeenCalledTimes(2)
  })
})

describe('VoiceCloneSheet cleanup and accessibility', () => {
  it('stops recording tracks on unmount and ignores the stale recorder callback', async () => {
    const user = userEvent.setup()
    const { stream, stop } = makeStream()
    mockGetUserMedia.mockResolvedValue(stream)
    const view = renderSheet()
    await goToCapture(user)
    await user.click(screen.getByRole('button', { name: 'Record' }))

    view.unmount()

    expect(stop).toHaveBeenCalledOnce()
    expect(FakeMediaRecorder.instances[0]?.state).toBe('inactive')
  })

  it('pauses preview and revokes its object URL on close', async () => {
    const user = userEvent.setup()
    renderSheet()
    await goToReview(user)
    const url = mockCreateObjectURL.mock.results[0]?.value
    await user.click(screen.getByRole('button', { name: 'Play sample' }))

    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(mockAudioPause).toHaveBeenCalled()
    expect(mockRevokeObjectURL).toHaveBeenCalledWith(url)
  })

  it('pauses preview and revokes its object URL on unmount', async () => {
    const user = userEvent.setup()
    const view = renderSheet()
    await goToReview(user)
    const url = mockCreateObjectURL.mock.results[0]?.value
    await user.click(screen.getByRole('button', { name: 'Play sample' }))

    view.unmount()

    expect(mockAudioPause).toHaveBeenCalled()
    expect(mockRevokeObjectURL).toHaveBeenCalledWith(url)
  })

  it('ignores a queued stale recorder callback without stopping a newer microphone stream', async () => {
    const user = userEvent.setup()
    const first = makeStream()
    const second = makeStream()
    mockGetUserMedia.mockResolvedValueOnce(first.stream).mockResolvedValueOnce(second.stream)
    renderSheet()
    await goToCapture(user)
    await user.click(screen.getByRole('button', { name: 'Record' }))
    const staleStop = FakeMediaRecorder.instances[0]?.onstop
    const staleData = FakeMediaRecorder.instances[0]?.ondataavailable
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'Open clone sheet' }))
    await goToCapture(user)
    await user.click(screen.getByRole('button', { name: 'Record' }))

    await act(async () => {
      staleData?.({ data: new Blob(['stale'], { type: 'audio/webm' }) } as BlobEvent)
      staleStop?.()
    })

    expect(second.stop).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Stop recording' })).toBeVisible()
  })

  it('allows its containing dialog to close with Escape and return focus to the opener', async () => {
    const user = userEvent.setup()
    renderSheet({ open: false })
    const opener = screen.getByRole('button', { name: 'Open clone sheet' })
    await user.click(opener)
    expect(await screen.findByRole('dialog', { name: 'Clone your voice' })).toBeVisible()

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Clone your voice' }), { key: 'Escape' })

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())
  })
})

describe('VoiceCloneSheet create contract', () => {
  it('submits the durable clone ID, trimmed name, optional transcript, and audio only at final action', async () => {
    const user = userEvent.setup()
    const onCreateStarted = vi.fn()
    renderSheet({ onCreateStarted })
    await goToReview(user)
    await user.selectOptions(screen.getByLabelText('Language spoken in this recording'), 'en')
    await user.type(screen.getByLabelText(/transcript/i), '  Hello newsroom.  ')

    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    expect(onCreateStarted).toHaveBeenCalledWith({ cloneId: CLONE_ID, name: 'Maya' })
    const init = vi.mocked(fetch).mock.calls[0]?.[1]
    const form = init?.body as FormData
    expect(form.get('clone_id')).toBe(CLONE_ID)
    expect(form.get('name')).toBe('Maya')
    expect(form.get('languageHint')).toBe('en')
    expect(form.get('ref_text')).toBe('Hello newsroom.')
    expect(form.get('audio')).toBeInstanceOf(File)
    // An UPLOAD carries a measured duration too (`inspectBrowserVoiceSample`), and the route stores it
    // as the display duration — it is not recording-only.
    expect([...form.keys()].sort()).toEqual(
      ['audio', 'clone_id', 'languageHint', 'name', 'ref_text', 'sample_duration_seconds'],
    )
  })

  it('asks for the language spoken in the recording and sends the selected Bahasa Melayu hint', async () => {
    const user = userEvent.setup()
    renderSheet()
    await goToReview(user)

    const language = screen.getByLabelText('Language spoken in this recording')
    expect(language).toBeVisible()
    await user.selectOptions(language, 'ms')
    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    const form = vi.mocked(fetch).mock.calls[0]?.[1]?.body as FormData
    expect(form.get('languageHint')).toBe('ms')
  })

  it('offers Arabic and sends its Qwen-Audio language hint', async () => {
    const user = userEvent.setup()
    renderSheet()
    await goToReview(user)

    const language = screen.getByLabelText('Language spoken in this recording')
    await user.selectOptions(language, 'ar')
    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    const form = vi.mocked(fetch).mock.calls[0]?.[1]?.body as FormData
    expect(form.get('languageHint')).toBe('ar')
  })

  it('submits the measured duration for a browser recording', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const { stream } = makeStream()
    mockGetUserMedia.mockResolvedValue(stream)
    renderSheet()
    await goToCapture(user)
    // The wall-clock timer (30s) and the decoder (12s) deliberately DISAGREE. The timer only gates
    // the min/max check; the duration that is SUBMITTED must come from decoding the captured audio.
    // Making them equal would let a regression that submits `elapsedRef` pass unnoticed.
    FakeAudioContext.durationSeconds = 12
    await user.click(screen.getByRole('button', { name: 'Record' }))
    await act(async () => vi.advanceTimersByTimeAsync(30_000))
    await user.click(screen.getByRole('button', { name: 'Stop recording' }))
    await user.selectOptions(await screen.findByLabelText('Language spoken in this recording'), 'en')

    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    const form = vi.mocked(fetch).mock.calls[0]?.[1]?.body as FormData
    expect(form.get('sample_duration_seconds')).toBe('12')
  })

  it('closes immediately after submission starts while preserving the durable ID for a late success', async () => {
    const user = userEvent.setup()
    const onCreateStarted = vi.fn()
    const onCreated = vi.fn()
    const onCreateFinished = vi.fn()
    let resolveRequest!: (value: Response) => void
    vi.mocked(fetch).mockReturnValue(new Promise((resolve) => { resolveRequest = resolve }))
    renderSheet({ onCreateStarted, onCreated, onCreateFinished })
    await goToReview(user)
    await user.type(screen.getByLabelText(/transcript/i), 'Original words')

    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    expect(onCreateStarted).toHaveBeenCalledWith({ cloneId: CLONE_ID, name: 'Maya' })
    expect(screen.queryByRole('dialog', { name: 'Clone your voice' })).not.toBeInTheDocument()
    expect(onCreateFinished).not.toHaveBeenCalled()

    await act(async () => resolveRequest(response(200, { voice: voice() })))
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(voice()))
    expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome: 'created' })
  })

  it.each([
    ['definitive failure', response(422, { voice: voice({ status: 'failed', creditsCharged: 0, errorCode: 'validation' }) }), 'definitive-failure'],
    ['ambiguous provider response', response(502, { voice: voice({ status: 'failed', errorCode: 'timeout' }) }), 'ambiguous'],
  ] as const)('reports a late %s after the sheet has already closed', async (_label, lateResponse, outcome) => {
    const user = userEvent.setup()
    const onCreateFinished = vi.fn()
    let resolveRequest!: (value: Response) => void
    vi.mocked(fetch).mockReturnValue(new Promise((resolve) => { resolveRequest = resolve }))
    renderSheet({ onCreateFinished })
    await goToReview(user)
    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await act(async () => resolveRequest(lateResponse))
    await waitFor(() => expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome }))
  })

  it('reopens itself after a late network ambiguity and offers a same-id Retry', async () => {
    const user = userEvent.setup()
    const onCreateFinished = vi.fn()
    let rejectRequest!: (reason: unknown) => void
    vi.mocked(fetch).mockReturnValue(new Promise((_resolve, reject) => { rejectRequest = reject }))
    renderSheet({ onCreateFinished })
    await goToReview(user)
    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await act(async () => rejectRequest(new TypeError('connection lost')))

    expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome: 'ambiguous' })
    // The optimistic close means NOTHING else has told the user this did not land, so the sheet has to
    // come back by itself — otherwise the ambiguity copy and the Retry button below are dead code.
    expect(await screen.findByRole('dialog')).toBeVisible()
    expect(screen.getByRole('alert')).toHaveTextContent(/could not confirm the result/i)
    // The sample stays locked: an ambiguous attempt must be retried with the SAME id, not a new one.
    expect(screen.getByRole('button', { name: /remove sample/i })).toBeDisabled()

    vi.mocked(fetch).mockResolvedValue(response(200, { voice: voice() }))
    await user.click(screen.getByRole('button', { name: `Retry “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    const retryForm = vi.mocked(fetch).mock.calls[1]?.[1]?.body as FormData
    expect(retryForm.get('clone_id')).toBe(CLONE_ID)
  })

  it('reopens with an unlocked sample after a definitive failure so a different sample can be chosen', async () => {
    const user = userEvent.setup()
    vi.mocked(fetch).mockResolvedValue(
      response(422, { voice: voice({ status: 'failed', creditsCharged: 0, errorCode: 'validation' }) }),
    )
    renderSheet()
    await goToReview(user)

    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    expect(await screen.findByRole('dialog')).toBeVisible()
    expect(screen.getByRole('alert')).toBeVisible()
    // A definitive failure releases the attempt — the next try is a fresh clone id, so the button is
    // "Create", not "Retry", and the sample can be swapped.
    expect(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` })).toBeInTheDocument()
  })

  it('maps a successful safe response, closes, cleans up, and reports completion', async () => {
    const user = userEvent.setup()
    const onCreated = vi.fn()
    const onCreateFinished = vi.fn()
    const onOpenChange = vi.fn()
    renderSheet({ onCreated, onCreateFinished, onOpenChange })
    await goToReview(user)
    const previewUrl = mockCreateObjectURL.mock.results[0]?.value

    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(voice()))
    expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome: 'created' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mockRevokeObjectURL).toHaveBeenCalledWith(previewUrl)
  })

  it.each([
    [402, { required: VOICE_CLONE_COST, voice: voice({ status: 'failed', creditsCharged: 0 }) }, 'definitive-failure'],
    [200, { voice: voice({ status: 'failed', creditsCharged: 0, errorCode: 'insufficient_credits', errorMessage: 'safe' }) }, 'definitive-failure'],
    [422, { voice: voice({ status: 'failed', creditsCharged: 0, errorCode: 'validation', errorMessage: 'safe' }) }, 'definitive-failure'],
    [502, { voice: voice({ status: 'failed', creditsCharged: 0, errorCode: 'timeout', errorMessage: 'safe' }) }, 'ambiguous'],
    [502, { voice: voice({ status: 'failed', creditsCharged: VOICE_CLONE_COST, creditsRefunded: true, errorCode: 'provider' }) }, 'definitive-failure'],
    [502, { voice: voice({ status: 'failed', creditsCharged: VOICE_CLONE_COST, creditsRefunded: false, errorCode: 'provider' }) }, 'ambiguous'],
    [500, { voice: voice({ status: 'failed', creditsCharged: 0, errorCode: 'credit_indeterminate' }) }, 'ambiguous'],
  ] as const)('reports the safe lifecycle outcome for HTTP %s after closing', async (status, body, outcome) => {
    const user = userEvent.setup()
    const onCreated = vi.fn()
    const onCreateFinished = vi.fn()
    vi.mocked(fetch).mockResolvedValue(response(status, { ...body, error: 'raw provider secret request xyz' }))
    renderSheet({ onCreated, onCreateFinished })
    await goToReview(user)

    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(body.voice))
    expect(screen.queryByText(/raw provider secret|request xyz/i)).not.toBeInTheDocument()
    expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome })
  })

  it('never uses refund language for a charged row that is still registering', async () => {
    const user = userEvent.setup()
    const onCreateFinished = vi.fn()
    vi.mocked(fetch).mockResolvedValue(response(409, {
      voice: voice({ status: 'registering', creditsCharged: VOICE_CLONE_COST, creditsRefunded: true, errorCode: 'provider' }),
    }))
    renderSheet({ onCreateFinished })
    await goToReview(user)

    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    await waitFor(() => expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome: 'ambiguous' }))
    expect(document.body.textContent).not.toContain('refunded')
  })

  it('uses generic retry copy and keeps the optimistic clone for an untrusted malformed response', async () => {
    const user = userEvent.setup()
    const onCreated = vi.fn()
    const onCreateFinished = vi.fn()
    vi.mocked(fetch).mockResolvedValue(response(502, { error: 'provider token abc123', voice: { status: 'oops' } }))
    renderSheet({ onCreated, onCreateFinished })
    await goToReview(user)

    await user.click(screen.getByRole('button', { name: `Create “Maya” — ${formatUsageDollars(VOICE_CLONE_COST)}` }))

    await waitFor(() => expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome: 'ambiguous' }))
    expect(screen.queryByText(/provider token|abc123/i)).not.toBeInTheDocument()
    expect(onCreated).not.toHaveBeenCalled()
  })
})
