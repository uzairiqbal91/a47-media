import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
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
    creditsCharged: 5,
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
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open clone sheet</button>
      <VoiceCloneSheet
        open={open}
        initialName={props.initialName}
        onOpenChange={(next) => {
          setOpen(next)
          props.onOpenChange?.(next)
        }}
        onCreateStarted={props.onCreateStarted ?? vi.fn()}
        onCreated={props.onCreated ?? vi.fn()}
        onCreateFinished={props.onCreateFinished ?? vi.fn()}
      />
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
  expect(await screen.findByText('Step 3 of 3')).toBeVisible()
}

beforeEach(() => {
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder)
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

  it('does not call the API before the final action', async () => {
    const user = userEvent.setup()
    renderSheet()

    await goToCapture(user)

    expect(fetch).not.toHaveBeenCalled()
    expect(screen.getByText('Step 2 of 3')).toBeVisible()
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

  it('shows 10–60 second guidance and the exact one-time price separate from generation pricing', async () => {
    const user = userEvent.setup()
    renderSheet()
    await goToCapture(user)
    expect(screen.getByText('Use 10–60 seconds with one clear speaker and little background noise.')).toBeVisible()

    await uploadSample(user)
    expect(screen.getByText('Creating a voice clone costs 5 credits once. Voice generation pricing remains separate.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' })).toBeEnabled()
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

  it('rejects unsupported extensions and files over 10 MB before review', async () => {
    const user = userEvent.setup()
    renderSheet()
    await goToCapture(user)

    fireEvent.change(screen.getByLabelText('Voice sample upload'), {
      target: { files: [new File(['audio'], 'sample.ogg', { type: 'audio/ogg' })] },
    })
    expect(screen.getByRole('alert')).toHaveTextContent('WAV, MP3, M4A, or WebM')

    const large = new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'sample.wav', { type: 'audio/wav' })
    fireEvent.change(screen.getByLabelText('Voice sample upload'), { target: { files: [large] } })
    expect(screen.getByRole('alert')).toHaveTextContent('10 MB or smaller')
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

  it('closes with Escape and returns focus to the opener through Radix', async () => {
    const user = userEvent.setup()
    renderSheet({ open: false })
    const opener = screen.getByRole('button', { name: 'Open clone sheet' })
    await user.click(opener)
    expect(await screen.findByRole('dialog', { name: 'Clone your voice' })).toBeVisible()

    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() => expect(opener).toHaveFocus())
  })
})

describe('VoiceCloneSheet create contract', () => {
  it('submits the durable clone ID, trimmed name, optional transcript, and audio only at final action', async () => {
    const user = userEvent.setup()
    const onCreateStarted = vi.fn()
    renderSheet({ onCreateStarted })
    await goToReview(user)
    await user.type(screen.getByLabelText(/transcript/i), '  Hello newsroom.  ')

    await user.click(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' }))

    expect(onCreateStarted).toHaveBeenCalledWith({ cloneId: CLONE_ID, name: 'Maya' })
    const init = vi.mocked(fetch).mock.calls[0]?.[1]
    const form = init?.body as FormData
    expect(form.get('clone_id')).toBe(CLONE_ID)
    expect(form.get('name')).toBe('Maya')
    expect(form.get('ref_text')).toBe('Hello newsroom.')
    expect(form.get('audio')).toBeInstanceOf(File)
    expect([...form.keys()].sort()).toEqual(['audio', 'clone_id', 'name', 'ref_text'])
  })

  it('retains one clone ID across an ambiguous network retry', async () => {
    const user = userEvent.setup()
    const onCreateStarted = vi.fn()
    vi.mocked(fetch)
      .mockRejectedValueOnce(new TypeError('connection lost'))
      .mockResolvedValueOnce(response(200, { voice: voice() }))
    renderSheet({ onCreateStarted })
    await goToReview(user)
    await user.type(screen.getByLabelText(/transcript/i), 'Original words')

    await user.click(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm/i)
    expect(screen.getByLabelText(/transcript/i)).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Replace sample' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Remove sample' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Play sample' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Retry “Maya” — 5 credits' }))

    const ids = vi.mocked(fetch).mock.calls.map(([, init]) => (init?.body as FormData).get('clone_id'))
    expect(ids).toEqual([CLONE_ID, CLONE_ID])
    expect(vi.mocked(fetch).mock.calls.map(([, init]) => (init?.body as FormData).get('name'))).toEqual(['Maya', 'Maya'])
    expect(vi.mocked(fetch).mock.calls.map(([, init]) => (init?.body as FormData).get('ref_text'))).toEqual(['Original words', 'Original words'])
    const audios = vi.mocked(fetch).mock.calls.map(([, init]) => (init?.body as FormData).get('audio'))
    expect(audios.map((audio) => (audio as File).name)).toEqual(['maya.mp3', 'maya.mp3'])
    expect(audios[1]).toBe(audios[0])
    expect(crypto.randomUUID).toHaveBeenCalledOnce()
    expect(onCreateStarted).toHaveBeenCalledOnce()
  })

  it('isolates a late ambiguous response after close from a reopened fresh attempt', async () => {
    const user = userEvent.setup()
    let resolveFirst!: (value: Response) => void
    const firstRequest = new Promise<Response>((resolve) => { resolveFirst = resolve })
    vi.mocked(fetch)
      .mockReturnValueOnce(firstRequest)
      .mockResolvedValueOnce(response(200, { voice: voice({ id: SECOND_CLONE_ID, name: 'Nova' }) }))
    const onCreateFinished = vi.fn()
    renderSheet({ onCreateFinished })
    await goToReview(user)
    await user.click(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' }))
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'Open clone sheet' }))
    await user.type(screen.getByLabelText(/voice name/i), 'Nova')

    await act(async () => resolveFirst(response(502, { error: 'raw provider error' })))

    expect(screen.getByLabelText(/voice name/i)).toHaveValue('Nova')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue' }))
    await uploadSample(user, new File(['new'], 'nova.wav', { type: 'audio/wav' }))
    await user.click(screen.getByRole('button', { name: 'Create “Nova” — 5 credits' }))
    const ids = vi.mocked(fetch).mock.calls.map(([, init]) => (init?.body as FormData).get('clone_id'))
    expect(ids).toEqual([CLONE_ID, SECOND_CLONE_ID])
    expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome: 'ambiguous' })
  })

  it('uses a new clone ID after a definitive failure', async () => {
    const user = userEvent.setup()
    vi.mocked(fetch)
      .mockResolvedValueOnce(response(422, { voice: voice({ status: 'failed', creditsCharged: 0, errorCode: 'validation' }) }))
      .mockResolvedValueOnce(response(200, { voice: voice({ id: SECOND_CLONE_ID }) }))
    renderSheet()
    await goToReview(user)

    await user.click(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' }))
    await screen.findByText(/sample was not accepted/i)
    await user.click(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' }))

    const ids = vi.mocked(fetch).mock.calls.map(([, init]) => (init?.body as FormData).get('clone_id'))
    expect(ids).toEqual([CLONE_ID, SECOND_CLONE_ID])
  })

  it('uses a new clone ID after cancelling a retained ambiguous attempt', async () => {
    const user = userEvent.setup()
    vi.mocked(fetch)
      .mockRejectedValueOnce(new TypeError('connection lost'))
      .mockResolvedValueOnce(response(200, { voice: voice({ id: SECOND_CLONE_ID, name: 'Nova' }) }))
    renderSheet()
    await goToReview(user)
    await user.click(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' }))
    await screen.findByText(/could not confirm/i)
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'Open clone sheet' }))
    await goToCapture(user, 'Nova')
    await uploadSample(user, new File(['new'], 'nova.wav', { type: 'audio/wav' }))

    await user.click(screen.getByRole('button', { name: 'Create “Nova” — 5 credits' }))

    const ids = vi.mocked(fetch).mock.calls.map(([, init]) => (init?.body as FormData).get('clone_id'))
    expect(ids).toEqual([CLONE_ID, SECOND_CLONE_ID])
  })

  it('maps a successful safe response, closes, cleans up, and reports completion', async () => {
    const user = userEvent.setup()
    const onCreated = vi.fn()
    const onCreateFinished = vi.fn()
    const onOpenChange = vi.fn()
    renderSheet({ onCreated, onCreateFinished, onOpenChange })
    await goToReview(user)
    const previewUrl = mockCreateObjectURL.mock.results[0]?.value

    await user.click(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' }))

    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(voice()))
    expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome: 'created' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mockRevokeObjectURL).toHaveBeenCalledWith(previewUrl)
  })

  it.each([
    [402, { required: 5, voice: voice({ status: 'failed', creditsCharged: 0 }) }, /need 5 credits.*not charged/i, 'definitive-failure'],
    [200, { voice: voice({ status: 'failed', creditsCharged: 0, errorCode: 'insufficient_credits', errorMessage: 'safe' }) }, /need 5 credits.*not charged/i, 'definitive-failure'],
    [422, { voice: voice({ status: 'failed', creditsCharged: 0, errorCode: 'validation', errorMessage: 'safe' }) }, /sample was not accepted.*not charged/i, 'definitive-failure'],
    [502, { voice: voice({ status: 'failed', creditsCharged: 0, errorCode: 'timeout', errorMessage: 'safe' }) }, /provider response is being checked/i, 'ambiguous'],
    [502, { voice: voice({ status: 'failed', creditsCharged: 5, creditsRefunded: true, errorCode: 'provider' }) }, /5 credits were refunded/i, 'definitive-failure'],
    [502, { voice: voice({ status: 'failed', creditsCharged: 5, creditsRefunded: false, errorCode: 'provider' }) }, /refund is still being checked/i, 'ambiguous'],
    [500, { voice: voice({ status: 'failed', creditsCharged: 0, errorCode: 'credit_indeterminate' }) }, /credit charge is being checked/i, 'ambiguous'],
  ])('shows safe failure copy for HTTP %s and reports %s', async (status, body, copy, outcome) => {
    const user = userEvent.setup()
    const onCreated = vi.fn()
    const onCreateFinished = vi.fn()
    vi.mocked(fetch).mockResolvedValue(response(status, { ...body, error: 'raw provider secret request xyz' }))
    renderSheet({ onCreated, onCreateFinished })
    await goToReview(user)

    await user.click(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(copy)
    expect(screen.queryByText(/raw provider secret|request xyz/i)).not.toBeInTheDocument()
    expect(onCreated).toHaveBeenCalledWith(body.voice)
    expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome })
  })

  it('never uses refund language for a charged row that is still registering', async () => {
    const user = userEvent.setup()
    const onCreateFinished = vi.fn()
    vi.mocked(fetch).mockResolvedValue(response(409, {
      voice: voice({ status: 'registering', creditsCharged: 5, creditsRefunded: true, errorCode: 'provider' }),
    }))
    renderSheet({ onCreateFinished })
    await goToReview(user)

    await user.click(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/still in progress/i)
    expect(alert).not.toHaveTextContent(/refund/i)
    expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome: 'ambiguous' })
  })

  it('uses generic retry copy and keeps the optimistic clone for an untrusted malformed response', async () => {
    const user = userEvent.setup()
    const onCreated = vi.fn()
    const onCreateFinished = vi.fn()
    vi.mocked(fetch).mockResolvedValue(response(502, { error: 'provider token abc123', voice: { status: 'oops' } }))
    renderSheet({ onCreated, onCreateFinished })
    await goToReview(user)

    await user.click(screen.getByRole('button', { name: 'Create “Maya” — 5 credits' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not confirm/i)
    expect(screen.queryByText(/provider token|abc123/i)).not.toBeInTheDocument()
    expect(onCreated).not.toHaveBeenCalled()
    expect(onCreateFinished).toHaveBeenCalledWith({ cloneId: CLONE_ID, outcome: 'ambiguous' })
  })
})
