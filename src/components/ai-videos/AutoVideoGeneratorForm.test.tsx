import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutoVideoPlan } from '@/lib/ai/ai-video-auto-contracts'
import { autoVideoInputsSchema } from '@/lib/ai/ai-video-auto-contracts'
import type { SubmitResult } from '@/lib/dashboard/submit-result'
import type { ClientVideoReference } from './VideoReferenceUploader'
import { AutoVideoGeneratorForm } from './AutoVideoGeneratorForm'

const refs: ClientVideoReference[] = [
  { id: '00000000-0000-4000-8000-000000000001', type: 'video', url: 'https://storage.test/clip.mp4', fileName: 'clip.mp4', durationSec: 5, width: 1920, height: 1080, routerThumbnail: 'data:image/jpeg;base64,aW1hZ2U=' },
  { id: '00000000-0000-4000-8000-000000000002', type: 'image', url: 'https://storage.test/photo.png', fileName: 'photo.png' },
  { id: '00000000-0000-4000-8000-000000000003', type: 'audio', url: 'https://storage.test/music.mp3', fileName: 'music.mp3' },
]

vi.mock('./VideoReferenceUploader', () => ({
  VideoReferenceUploader: ({ references, onChange, requireVisualCompanionForAudio, disabled, onUploadingChange }: {
    references: ClientVideoReference[]; onChange: (refs: ClientVideoReference[]) => void
    requireVisualCompanionForAudio: boolean; disabled?: boolean; onUploadingChange: (busy: boolean) => void
  }) => <div aria-label="References">
    <span data-testid="reference-count">{references.length}</span>
    <span data-testid="audio-companion">{String(requireVisualCompanionForAudio)}</span>
    <button type="button" disabled={disabled} onClick={() => onChange(refs)}>Add references</button>
    <button type="button" disabled={disabled} onClick={() => onChange([refs[2]])}>Add audio</button>
    <button type="button" disabled={disabled} onClick={() => onChange([])}>Remove references</button>
    <button type="button" disabled={disabled} onClick={() => onChange([...references].reverse())}>Reorder references</button>
    <button type="button" disabled={disabled} onClick={() => onChange(references.map(ref => ({ ...ref, durationSec: 7 })))}>Change duration</button>
    <button type="button" disabled={disabled} onClick={() => onChange(references.map(ref => ref.type === 'video' ? { ...ref, width: 1280, height: 720 } : ref))}>Change dimensions</button>
    <button type="button" disabled={disabled} onClick={() => onUploadingChange(true)}>Start upload</button>
    <button type="button" onClick={() => onUploadingChange(false)}>Finish upload</button>
  </div>,
}))

const plan: AutoVideoPlan = {
  version: 1, policyVersion: 1, inputFingerprint: 'a'.repeat(64), model: 'wan2.7-t2v',
  operation: 'create', referenceUses: [], settings: { duration: 5, ratio: '16:9', resolution: '720P', audio: 'generated' },
  quantity: 1, estimatedCredits: 40, estimateKind: 'maximum_hold', reasonCode: 'text_generation',
  reason: 'Create a new video from your prompt.', warnings: [], source: 'ai',
}
const fetchMock = vi.fn()
const response = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
function setup(props: Partial<React.ComponentProps<typeof AutoVideoGeneratorForm>> = {}) {
  const onGenerate = vi.fn().mockResolvedValue({ accepted: false, reason: 'Not enough credits' })
  const onPromptChange = vi.fn()
  const onChooseModel = vi.fn()
  const view = render(<AutoVideoGeneratorForm onGenerate={onGenerate} onPromptChange={onPromptChange} onChooseModel={onChooseModel} isSubmitting={false} availableSlots={2} {...props} />)
  return { ...view, onGenerate, onPromptChange, onChooseModel, user: userEvent.setup() }
}
async function configure(user: ReturnType<typeof userEvent.setup>) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), { target: { value: 'A camera moves through a forest' } })
  await user.click(screen.getByRole('button', { name: 'Configure' }))
  await screen.findByRole('button', { name: 'Generate' })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockResolvedValue(response({ plan }))
})
afterEach(() => vi.unstubAllGlobals())

describe('AutoVideoGeneratorForm', () => {
  it('enhances the prompt before Auto chooses a model', async () => {
    fetchMock.mockResolvedValueOnce(response({ enhancedPrompt: 'A cinematic tracking shot through a misty forest' }))
    const { user } = setup()
    fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), { target: { value: 'A forest' } })

    await user.click(screen.getByRole('button', { name: 'Enhance prompt · up to $0.27' }))

    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue('A cinematic tracking shot through a misty forest'))
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/ai-videos/enhance-prompt', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ prompt: 'A forest', model: 'auto' }),
    }))
  })

  it('shows Auto in the model picker and switches directly to the chosen model', async () => {
    const { user, onChooseModel } = setup()

    expect(screen.getByRole('button', { name: 'Choose video model' })).toHaveTextContent('Auto')
    await user.click(screen.getByRole('button', { name: 'Choose video model' }))
    await user.click(screen.getByRole('option', { name: /^Seedance 2\.5(?! Flash)/i }))

    expect(onChooseModel).toHaveBeenCalledWith('seedance-2-5')
  })

  it('starts with prompt, optional references, and Configure only', () => {
    setup()
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue('')
    expect(screen.getByLabelText('References')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Configure' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('configures ordered references with ephemeral thumbnails then submits only the exact Auto body', async () => {
    const { user, onGenerate, onPromptChange } = setup()
    await user.click(screen.getByRole('button', { name: 'Add references' }))
    await configure(user)
    expect(onGenerate).not.toHaveBeenCalled()
    expect(onPromptChange).toHaveBeenCalledWith('A camera moves through a forest')
    const [url, request] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/v1/ai-videos/configure')
    expect(request.method).toBe('POST')
    const configureBody = JSON.parse(request.body)
    expect(configureBody.references).toEqual(refs.map(({ fileName: _fileName, ...ref }) => ref))
    expect(screen.getByRole('button', { name: 'Generate' })).toHaveAccessibleDescription(/Up to \$0\.40 held upfront/)
    await user.click(screen.getByRole('button', { name: 'Generate' }))
    const [envelope, optimistic] = onGenerate.mock.calls[0]
    expect(envelope.mode).toBe('auto')
    const body = JSON.parse(JSON.stringify(envelope.body))
    expect(Object.keys(body).sort()).toEqual(['autoInputs', 'autoPlan'])
    expect(body.autoPlan).toEqual(plan)
    expect(body.autoInputs).toEqual({
      prompt: configureBody.prompt,
      references: refs.map(({ id, type, url, durationSec, width, height }) => ({ id, type, url, ...(durationSec === undefined ? {} : { durationSec }),
        ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }),
      })),
    })
    expect(autoVideoInputsSchema.safeParse(body.autoInputs).success).toBe(true)
    expect(JSON.stringify(body)).not.toContain('routerThumbnail')
    expect(JSON.stringify(body)).not.toContain('fileName')
    expect(JSON.stringify(body)).not.toContain('data:image')
    expect(optimistic).toEqual({ prompt: configureBody.prompt, model: plan.model, options: { ...plan.settings, quantity: 1 }, quantity: 1 })
  })

  it('offers the configured recommendation for manual editing without discarding the prompt or references', async () => {
    const onChangeSettings = vi.fn()
    const { user } = setup({ onChangeSettings })
    await user.click(screen.getByRole('button', { name: 'Add references' }))
    await configure(user)

    await user.click(screen.getByRole('button', { name: 'Change settings' }))

    expect(onChangeSettings).toHaveBeenCalledWith(plan, {
      prompt: 'A camera moves through a forest',
      references: refs.map(({ id, type, url, durationSec, width, height }) => ({
        id, type, url, ...(durationSec === undefined ? {} : { durationSec }),
        ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }),
      })),
    })
  })

  it.each(['prompt', 'Remove references', 'Reorder references', 'Change duration', 'Change dimensions'])(
    'immediately invalidates a plan after %s changes', async change => {
      const { user } = setup()
      await user.click(screen.getByRole('button', { name: 'Add references' }))
      await configure(user)
      if (change === 'prompt') fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), { target: { value: 'New idea' } })
      else await user.click(screen.getByRole('button', { name: change }))
      expect(screen.queryByRole('region', { name: 'Automatic video configuration' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Configure' })).toBeEnabled()
    },
  )

  it('ignores an old response even if the prompt changes back and a newer configuration succeeds', async () => {
    const first = deferred<Response>()
    fetchMock.mockReturnValueOnce(first.promise)
    const { user } = setup()
    const prompt = screen.getByRole('textbox', { name: 'Prompt' })
    fireEvent.change(prompt, { target: { value: 'Original idea' } })
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    fireEvent.change(prompt, { target: { value: 'Changed idea' } })
    fireEvent.change(prompt, { target: { value: 'Original idea' } })
    fetchMock.mockResolvedValueOnce(response({ plan: { ...plan, reason: 'New configuration' } }))
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    await screen.findByText('New configuration')
    await act(async () => first.resolve(response({ plan })))
    expect(screen.getByText('New configuration')).toBeInTheDocument()
    expect(screen.queryByText(plan.reason)).not.toBeInTheDocument()
  })

  it('preserves inputs and plan on a refusal', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Add audio' }))
    await configure(user)
    await user.click(screen.getByRole('button', { name: 'Generate' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Not enough credits')
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue('A camera moves through a forest')
    expect(screen.getByTestId('reference-count')).toHaveTextContent('1')
    expect(screen.getByRole('button', { name: 'Generate' })).toBeEnabled()
  })

  it('ignores a late Configure failure after references change', async () => {
    const pending = deferred<Response>()
    fetchMock.mockReturnValueOnce(pending.promise)
    const { user } = setup()
    fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), { target: { value: 'My idea' } })
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    await user.click(screen.getByRole('button', { name: 'Add audio' }))
    await act(async () => pending.resolve(response({ error: 'Old failure' }, false)))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Configure' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument()
  })

  it('aborts pending configuration when unmounted', async () => {
    const pending = deferred<Response>()
    fetchMock.mockReturnValueOnce(pending.promise)
    const { user, unmount, onGenerate } = setup()
    fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), { target: { value: 'My idea' } })
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    const signal = fetchMock.mock.calls[0][1].signal as AbortSignal
    unmount()
    expect(signal.aborted).toBe(true)
    await act(async () => pending.resolve(response({ plan })))
    expect(onGenerate).not.toHaveBeenCalled()
  })

  it('disables form actions while the studio is submitting', () => {
    setup({ isSubmitting: true })
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Add references' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Configure' })).toBeDisabled()
  })

  it('clears only the plan on AUTO_PLAN_STALE and keeps inputs for Configure', async () => {
    const { user, onGenerate } = setup()
    onGenerate.mockResolvedValue({ accepted: false, reason: 'Video configuration changed. Configure it again.', code: 'AUTO_PLAN_STALE' })
    await user.click(screen.getByRole('button', { name: 'Add references' }))
    await configure(user)
    await user.click(screen.getByRole('button', { name: 'Generate' }))
    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Configure' })).toBeEnabled()
    expect(screen.getByRole('alert')).toHaveTextContent('Configure it again')
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue('A camera moves through a forest')
    expect(screen.getByTestId('reference-count')).toHaveTextContent('3')
  })

  it('clears prompt, references, and plan only after accepted submission', async () => {
    const pending = deferred<SubmitResult>()
    const { user, onGenerate, onPromptChange } = setup()
    onGenerate.mockReturnValue(pending.promise)
    await user.click(screen.getByRole('button', { name: 'Add audio' }))
    await configure(user)
    await user.click(screen.getByRole('button', { name: 'Generate' }))
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue('A camera moves through a forest')
    expect(screen.getByRole('button', { name: 'Generating…' })).toBeDisabled()
    await act(async () => pending.resolve({ accepted: true }))
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue('')
    expect(screen.getByTestId('reference-count')).toHaveTextContent('0')
    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument()
    expect(onPromptChange).toHaveBeenLastCalledWith('')
  })

  it('accepts audio-only references for Configure', async () => {
    const { user } = setup()
    expect(screen.getByTestId('audio-companion')).toHaveTextContent('false')
    await user.click(screen.getByRole('button', { name: 'Add audio' }))
    await configure(user)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).references).toEqual([
      { id: refs[2].id, type: 'audio', url: refs[2].url },
    ])
  })

  it('invalidates on upload start and blocks Configure until attachments settle', async () => {
    const { user } = setup()
    await configure(user)
    await user.click(screen.getByRole('button', { name: 'Start upload' }))
    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Configure' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Finish upload' }))
    expect(screen.getByRole('button', { name: 'Configure' })).toBeEnabled()
  })

  it('allows configuration but prevents paid generation when all slots are occupied', async () => {
    const { user } = setup({ availableSlots: 0 })
    await configure(user)
    expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled()
    expect(screen.getByText(/all generation slots are in use/i)).toBeInTheDocument()
  })

  it.each([
    ['Configure rejected', response({ error: 'Try again later' }, false), 'Try again later'],
    ['malformed response', response({ plan: { ...plan, options: { raw: true } } }), 'Could not configure'],
    ['unknown model', response({ plan: { ...plan, model: 'not-a-model' } }), 'Could not configure'],
  ])('preserves inputs on %s', async (_name, result, message) => {
    fetchMock.mockResolvedValueOnce(result)
    const { user } = setup()
    fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), { target: { value: 'My idea' } })
    await user.click(screen.getByRole('button', { name: 'Configure' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(String(message))
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue('My idea')
    expect(screen.queryByRole('button', { name: 'Generate' })).not.toBeInTheDocument()
  })

  it('preserves the configured inputs after a submission throws', async () => {
    const { user, onGenerate } = setup()
    onGenerate.mockRejectedValueOnce(new Error('Network unavailable'))
    await configure(user)
    await user.click(screen.getByRole('button', { name: 'Generate' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Network unavailable')
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue('A camera moves through a forest')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Generate' })).toBeEnabled())
  })
})
