import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SoundSceneStudio } from '../SoundSceneStudio'
import type { PublicAudioScene } from '@/lib/ai/audio-scene-model'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { StrictMode } from 'react'
import { inspirationCatalog } from '@/lib/dashboard/inspiration-catalog'

const credits = vi.hoisted(() => ({ balance: 100 as number | null, refresh: vi.fn() }))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({ useCreditBalance: () => credits }))
const props = { active: true, mode: 'sound-scene' as const, onModeChange: vi.fn(), availableModes: ['sound-scene', 'voiceover'] as const, feature: { soundScene: true, imageMode: false, timing: false }, initialGenerations: [] }
const scene: PublicAudioScene = { id: 'd5c97bb5-5a7d-46f8-85ad-ffab3eb2d9d0', prompt: 'Rain', status: 'queued', requestedDurationSeconds: 30, outputDurationSeconds: null,
  creditsCharged: 1, creditsRefunded: false, sourceMode: 'text', model: 'seed-audio-1.0', createdAt: '2026-09-15T00:00:00Z', completedAt: null, outputUrl: null, errorMessage: null }
const completed = { ...scene, status: 'completed' as const, outputUrl: 'https://example.com/rain.mp3' }
async function enterScene(text: string) {
  const input = await screen.findByRole('textbox', { name: 'Describe your sound scene' })
  input.innerHTML = `<p>${text}</p>`
  fireEvent.input(input)
  await waitFor(() => expect(screen.getByTestId('scene-character-count')).toHaveTextContent(text.length.toLocaleString()))
}
/** GenerateButton: label left, cost right ("Generate sound scene" + "$0.30"). */
const generate = () => screen.getByRole('button', { name: /^Generate sound scene/ })
const expectGenerate = (cost: string) => expect(generate()).toHaveTextContent(cost)
/** A running card's progress line leads with "Queued" or "Checking whether it finished". */
const runningLine = (title = 'Rain') => screen.getByRole('progressbar', { name: `Generating ${title}` }).getAttribute('aria-valuetext')
const openInspirations = async () => {
  const stage = screen.getByRole('region', { name: 'Sound scene media panel' })
  await userEvent.click(within(stage).getByRole('tab', { name: 'Inspirations' }))
  return stage
}
beforeEach(() => { credits.balance = 100; credits.refresh.mockClear() })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })
describe('SoundSceneStudio', () => {
  it('opens an audio inspiration in the template preview from the stage', async () => {
    const item = inspirationCatalog.find(entry => entry.type === 'audio')
    if (!item || item.type !== 'audio') throw new Error('Missing audio inspiration fixture')
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} />)

    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    const stage = screen.getByRole('region', { name: 'Sound scene media panel' })
    expect(within(stage).getByRole('tab', { name: 'Creations' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(within(stage).getByRole('button', { name: 'Browse all sounds' }))
    expect(within(stage).getByRole('tab', { name: 'Inspirations' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(within(stage).getByRole('button', { name: `Explore ${item.title}` }))

    const preview = await screen.findByRole('dialog', { name: item.title })
    expect(within(preview).getByRole('button', { name: `Play ${item.title}` })).toBeInTheDocument()
    expect(within(preview).getByRole('button', { name: 'Use template' })).toBeVisible()
  })

  it('switches between inspirations and creations on the stage', async () => {
    render(<SoundSceneStudio {...props} initialGenerations={[completed]} />)
    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    const stage = screen.getByRole('region', { name: 'Sound scene media panel' })
    expect(within(stage).getByRole('tab', { name: /Creations/ })).toHaveAttribute('aria-selected', 'true')
    await openInspirations()
    expect(within(stage).getByRole('tab', { name: 'Inspirations' })).toHaveAttribute('aria-selected', 'true')
    expect(within(stage).getByText('Listen to a scene and see the prompt behind it.')).toBeVisible()
    await userEvent.click(within(stage).getByRole('tab', { name: /Creations/ }))
    expect(within(stage).getByRole('button', { name: 'Preview Rain' })).toBeVisible()
  })

  it('places the structured inspiration in the editor without generating audio', async () => {
    const item = inspirationCatalog.find(entry => entry.type === 'audio')
    if (!item || item.type !== 'audio') throw new Error('Missing audio inspiration fixture')
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} />)
    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    await openInspirations()
    await userEvent.click(screen.getByRole('button', { name: `Explore ${item.title}` }))
    await userEvent.click(screen.getByRole('button', { name: 'Use template' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent(item.promptParts[0].type === 'text' ? item.promptParts[0].text : '')
    expect(screen.getByLabelText('Exact length (seconds)')).toHaveValue(item.durationSeconds)
    expect(screen.getAllByRole('textbox', { name: 'Start time in seconds' })[0]).toHaveValue('2')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('keeps an existing draft when replacing it is cancelled', async () => {
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} />)
    await enterScene('My own rain scene')
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await openInspirations()
    await userEvent.click(screen.getByRole('button', { name: 'Explore Midnight casefile' }))
    await userEvent.click(screen.getByRole('button', { name: 'Use template' }))

    expect(window.confirm).toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Midnight casefile' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent('My own rain scene')
  })

  it('removes unavailable timing cues from a copied inspiration', async () => {
    render(<SoundSceneStudio {...props} />)
    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    await openInspirations()
    await userEvent.click(screen.getByRole('button', { name: 'Explore Midnight casefile' }))
    await userEvent.click(screen.getByRole('button', { name: 'Use template' }))

    expect(screen.getByText('Timing cues were removed because timing is not available here.')).toBeVisible()
    expect(screen.queryByRole('textbox', { name: 'Start time in seconds' })).not.toBeInTheDocument()
    expectGenerate('$0.45')
    expect(generate()).toBeEnabled()
  })

  it('opens the library-style preview when a completed creation is selected', async () => {
    render(<SoundSceneStudio {...props} initialGenerations={[completed]} />)

    await userEvent.click(screen.getByRole('button', { name: 'Preview Rain' }))

    const dialog = await screen.findByRole('dialog', { name: 'Rain' })
    expect(within(dialog).getByRole('group', { name: 'Audio viewer' })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Edit scene' })).toBeVisible()
  })

  it('puts the scene text into the composer from the preview without leaving the studio', async () => {
    render(<SoundSceneStudio {...props} initialGenerations={[{ ...completed, prompt: 'Rain at dawn' }]} />)

    await userEvent.click(screen.getByRole('button', { name: 'Preview Rain at dawn' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Rain at dawn' })).getByRole('button', { name: 'Edit scene' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await screen.findByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent('Rain at dawn')
  })

  it('preserves the saved brief when React replays mount effects', async () => {
    saveCreationPrefill({ mode: 'sound-scene', prompt: 'Rain at dawn' })
    render(<StrictMode><SoundSceneStudio {...props} /></StrictMode>)
    expect(await screen.findByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent('Rain at dawn')
    expectGenerate('$0.30')
    expect(generate()).toBeEnabled()
  })
  it('loads a saved scene brief as plain editor text and submits it', async () => {
    saveCreationPrefill({ mode: 'sound-scene', prompt: '<rain> & thunder' })
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: scene }) })
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} />)
    expect(await screen.findByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent('<rain> & thunder')
    fireEvent.click(generate())
    await waitFor(() => expect(fetcher).toHaveBeenCalled())
    expect(JSON.parse(fetcher.mock.calls[0][1].body).promptParts).toEqual([{ type: 'text', text: '<rain> & thunder' }])
  })
  it('restores an inspiration duration, timestamp, and audio reference as structured input', async () => {
    const promptParts = [
      { type: 'text' as const, text: 'Use ' },
      { type: 'reference' as const, referenceKey: 'stock-voice:ilmu-male-1' },
      { type: 'text' as const, text: '. ' },
      { type: 'timing' as const, startMilliseconds: 2_000, endMilliseconds: 12_000 },
      { type: 'text' as const, text: 'Narrator speaks.' },
    ]
    const references = [{ referenceKey: 'stock-voice:ilmu-male-1', clipStartSeconds: 0, clipDurationSeconds: 3 }]
    saveCreationPrefill({
      mode: 'sound-scene',
      prompt: 'Use @Malaysian Male. [2.0s–12.0s] Narrator speaks.',
      durationSeconds: 45,
      promptParts,
      references,
      referenceLabels: { 'stock-voice:ilmu-male-1': 'Malaysian Male' },
    })
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: scene }) })
    vi.stubGlobal('fetch', fetcher)

    render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} />)

    expect(await screen.findByText('@Malaysian Male')).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Start time in seconds' })).toHaveValue('2')
    expect(screen.getByRole('textbox', { name: 'End time in seconds' })).toHaveValue('12')
    expect(screen.getByLabelText('Exact length (seconds)')).toHaveValue(45)
    expect(screen.getByRole('slider', { name: 'Length' })).toHaveAttribute('aria-valuetext', '45 seconds')
    expectGenerate('$0.45')
    fireEvent.click(generate())
    await waitFor(() => expect(fetcher).toHaveBeenCalled())
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toMatchObject({
      promptParts,
      references,
      requestedDurationSeconds: 45,
    })
  })
  it('prices duration live, validates bounds and disables insufficient credits', async () => {
    credits.balance = 40
    render(<SoundSceneStudio {...props} />)
    await enterScene('Rain')
    expectGenerate('$0.30')
    expect(generate()).toBeEnabled()
    fireEvent.change(screen.getByRole('slider', { name: 'Length' }), { target: { value: '120' } })
    expectGenerate('$1.20')
    expect(generate()).toBeDisabled()
    expect(screen.getByText(/you don.t have enough left/i)).toBeVisible()
    fireEvent.change(screen.getByLabelText('Exact length (seconds)'), { target: { value: '4' } })
    expect(screen.getByText('Choose a whole number from 5 to 120 seconds.')).toBeVisible()
    expect(screen.getByText('More settings').closest('details')).not.toHaveAttribute('open')
    expect(screen.queryByRole('radiogroup', { name: 'Scene source' })).not.toBeInTheDocument()
  })
  it('keeps text and image drafts separate and posts one UUID request with exclusive sources', async () => {
    const fetcher = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => init.body instanceof FormData
      ? { ok: true, json: async () => ({ asset: { id: '22cb49e9-2896-4e4e-954c-e822d9739bf0', displayName: 'rain.png' } }) }
      : { ok: true, json: async () => ({ generation: scene }) })
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, imageMode: true }} />)
    await enterScene('Text rain')
    fireEvent.click(screen.getByRole('radio', { name: 'Image' }))
    fireEvent.change(screen.getByLabelText('Describe the image sound'), { target: { value: 'Image rain' } })
    fireEvent.change(screen.getByLabelText('Upload image'), { target: { files: [new File(['image'], 'rain.png', { type: 'image/png' })] } })
    await screen.findByText('rain.png')
    fireEvent.click(screen.getByRole('radio', { name: 'Text' }))
    expect(screen.getByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent('Text rain')
    fireEvent.click(screen.getByRole('radio', { name: 'Image' }))
    expect(screen.getByLabelText('Describe the image sound')).toHaveValue('Image rain')
    expectGenerate('$0.30')
    const button = generate()
    fireEvent.click(button); fireEvent.click(button)
    await waitFor(() => expect(runningLine('Image rain')).toMatch(/^Queued/))
    const submissions = fetcher.mock.calls.filter(([url]) => url === '/api/audio-scenes')
    expect(submissions).toHaveLength(1)
    expect(JSON.parse(submissions[0][1].body)).toMatchObject({ generationId: expect.stringMatching(/^[0-9a-f-]{36}$/), sourceMode: 'image', promptParts: [{ type: 'text', text: 'Image rain' }], references: [], imageAssetId: '22cb49e9-2896-4e4e-954c-e822d9739bf0' })
    expect(credits.refresh).toHaveBeenCalled()
  })
  it('presents image uploads as a drop zone with clear status feedback', async () => {
    let resolveUpload: ((value: unknown) => void) | undefined
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { resolveUpload = resolve })))
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, imageMode: true }} />)

    fireEvent.click(screen.getByRole('radio', { name: 'Image' }))
    expect(screen.getByText('Click or drag an image here')).toBeVisible()
    expect(screen.getByText('PNG, JPEG or WebP · up to 10 MB')).toBeVisible()

    fireEvent.change(screen.getByLabelText('Upload image'), { target: { files: [new File(['image'], 'rain.png', { type: 'image/png' })] } })
    expect(screen.getByText('Uploading image…')).toBeVisible()

    resolveUpload?.({ ok: true, json: async () => ({ asset: { id: '22cb49e9-2896-4e4e-954c-e822d9739bf0', displayName: 'rain.png' } }) })
    expect(await screen.findByText('rain.png')).toBeVisible()
  })
  it('previews an uploaded image, keeps its limits visible, and lets the user remove it', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:rain-preview')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ asset: { id: '22cb49e9-2896-4e4e-954c-e822d9739bf0', displayName: 'rain.png' } }) }))
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, imageMode: true }} />)

    fireEvent.click(screen.getByRole('radio', { name: 'Image' }))
    fireEvent.change(screen.getByLabelText('Upload image'), { target: { files: [new File(['image'], 'rain.png', { type: 'image/png' })] } })

    expect(await screen.findByRole('img', { name: 'Uploaded image: rain.png' })).toHaveAttribute('src', 'blob:rain-preview')
    expect(screen.getByText('PNG, JPEG or WebP · up to 10 MB')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Remove image' }))
    expect(screen.queryByRole('img', { name: 'Uploaded image: rain.png' })).not.toBeInTheDocument()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:rain-preview')
  })
  it('keeps the image drop target active while moving across its contents', () => {
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, imageMode: true }} />)
    fireEvent.click(screen.getByRole('radio', { name: 'Image' }))

    const upload = screen.getByLabelText('Upload image')
    const dropTarget = upload.parentElement!
    fireEvent.dragOver(dropTarget)
    expect(screen.getByText('Drop image here')).toBeVisible()

    const leave = new Event('dragleave', { bubbles: true })
    Object.defineProperty(leave, 'relatedTarget', { value: screen.getByText('Drop image here') })
    fireEvent(dropTarget, leave)
    expect(screen.getByText('Drop image here')).toBeVisible()
  })
  it('blocks overlong prompts and preserves uncertain submission without retrying POST', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('lost response'))
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} />)
    await enterScene('a'.repeat(3001))
    expect(generate()).toBeDisabled()
    await enterScene('Rain')
    fireEvent.click(generate())
    await waitFor(() => expect(runningLine()).toMatch(/^Checking whether it finished/))
    expect(generate()).toBeDisabled()
    expect(screen.queryByRole('button', { name: /retry|try again/i })).not.toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('polls only active pending rows and stops after completion', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: { ...scene, status: 'completed', outputUrl: '/signed.mp3' } }) })
    vi.stubGlobal('fetch', fetcher)
    const view = render(<SoundSceneStudio {...props} active={false} initialGenerations={[scene]} />)
    await act(() => vi.advanceTimersByTimeAsync(10000))
    expect(fetcher).not.toHaveBeenCalled()
    view.rerender(<SoundSceneStudio {...props} initialGenerations={[scene]} />)
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(screen.getByRole('button', { name: 'Preview Rain' })).toBeVisible()
    await act(() => vi.advanceTimersByTimeAsync(60000))
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('bounds checking polling and aborts when the studio becomes inactive', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: { ...scene, status: 'indeterminate' } }) })
    vi.stubGlobal('fetch', fetcher)
    const view = render(<SoundSceneStudio {...props} initialGenerations={[{ ...scene, status: 'indeterminate' }]} />)
    await act(() => vi.advanceTimersByTimeAsync(6 * 60000))
    const count = fetcher.mock.calls.length
    expect(count).toBeGreaterThan(0)
    await act(() => vi.advanceTimersByTimeAsync(6 * 60000))
    expect(fetcher).toHaveBeenCalledTimes(count)
    expect(runningLine()).toMatch(/^Checking whether it finished/)
    view.rerender(<SoundSceneStudio {...props} active={false} initialGenerations={[scene]} />)
    expect(fetcher.mock.calls.at(-1)![1].signal.aborted).toBe(true)
  })
  it('observes a failed generation until its refund settles', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: { ...scene, status: 'failed', creditsRefunded: true } }) })
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} initialGenerations={[{ ...scene, status: 'failed' }]} />)
    expect(screen.getByText('Refund being checked')).toBeVisible()
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(screen.getByText('$0.01 returned')).toBeVisible()
    expect(credits.refresh).toHaveBeenCalled()
  })
  it('keeps a newly failed scene in Creations with its refund line', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      generation: { ...scene, status: 'failed', creditsRefunded: true, errorMessage: 'The audio service rejected this scene.' },
    }) }))
    render(<SoundSceneStudio {...props} initialGenerations={[scene]} />)
    await act(() => vi.advanceTimersByTimeAsync(2000))
    const stage = screen.getByRole('region', { name: 'Sound scene media panel' })
    expect(within(stage).getByText('Didn’t work')).toBeVisible()
    expect(within(stage).getByText('$0.01 returned')).toBeVisible()
    expect(within(stage).getByText('Rain')).toBeVisible()
  })
  it('moves a submission with no response to checking after thirty seconds', async () => {
    const fetcher = vi.fn().mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} />)
    await enterScene('Rain')
    vi.useFakeTimers()
    fireEvent.click(generate())
    await act(() => vi.advanceTimersByTimeAsync(30000))
    expect(runningLine()).toMatch(/^Checking whether it finished/)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('deletes a settled scene through the private endpoint and retains it on failure', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true })
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} initialGenerations={[{ ...scene, status: 'completed', outputUrl: '/signed.mp3' }]} />)
    await userEvent.click(screen.getByRole('button', { name: 'Preview Rain' }))
    const dialog = await screen.findByRole('dialog', { name: 'Rain' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not delete this sound scene. Please try again.')
    expect(screen.getByRole('button', { name: 'Preview Rain', hidden: true })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Preview Rain', hidden: true })).not.toBeInTheDocument())
    expect(fetcher).toHaveBeenLastCalledWith(`/api/audio-scenes/${scene.id}`, { method: 'DELETE' })
  })
  it('submits an enabled timing window as structured prompt data', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: scene }) })
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} />)
    const textbox = await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    textbox.focus()
    await userEvent.type(textbox, '/', { skipClick: true })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Insert timing' }))
    const start = await screen.findByRole('textbox', { name: 'Start time in seconds' })
    // The new token hands focus to its start field and keeps it: an editor focus queued for the
    // next frame used to pull it back mid-typing, sending '.2' into the prompt text.
    await waitFor(() => expect(start).toHaveFocus())
    await new Promise(resolve => requestAnimationFrame(resolve))
    expect(start).toHaveFocus()
    await userEvent.type(start, '2.2')
    await userEvent.type(await screen.findByRole('textbox', { name: 'End time in seconds' }), '9')
    textbox.focus()
    await userEvent.type(textbox, 'Detective speaks.', { skipClick: true })
    fireEvent.click(generate())
    await waitFor(() => expect(fetcher).toHaveBeenCalled())
    expect(JSON.parse(fetcher.mock.calls[0][1].body).promptParts).toEqual([
      { type: 'timing', startMilliseconds: 2200, endMilliseconds: 9000 },
      { type: 'text', text: 'Detective speaks.' },
    ])
  })
  it('does not allow an incomplete inline timing token to be submitted', async () => {
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} />)
    const textbox = await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    textbox.focus()
    await userEvent.type(textbox, 'Rain /', { skipClick: true })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Insert timing' }))
    await userEvent.type(await screen.findByRole('textbox', { name: 'Start time in seconds' }), '2')
    expect(generate()).toBeDisabled()
  })
  it('aborts a hanging status read at the polling deadline', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn().mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} initialGenerations={[{ ...scene, status: 'indeterminate' }]} />)
    await act(() => vi.advanceTimersByTimeAsync(6 * 60000))
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true)
    expect(runningLine()).toMatch(/^Checking whether it finished/)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('submits supported tuning values from the collapsed More settings', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: scene }) })
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} />)
    await enterScene('Rain')
    const more = screen.getByText('More settings').closest('details')!
    expect(more).not.toHaveAttribute('open')
    fireEvent.click(screen.getByText('More settings'))
    fireEvent.change(screen.getByLabelText(/^Speech rate \(%\)/), { target: { value: '-25' } })
    fireEvent.change(screen.getByLabelText(/^Loudness \(%\)/), { target: { value: '75' } })
    fireEvent.change(screen.getByLabelText(/^Pitch \(semitones\)/), { target: { value: '7' } })
    fireEvent.click(generate())
    await waitFor(() => expect(runningLine()).toMatch(/^Queued/))
    expect(JSON.parse(fetcher.mock.calls[0][1].body).config).toEqual({ speechRate: -25, loudness: 75, pitch: 7, format: 'mp3', sampleRate: 44100 })
  })
  it('blocks invalid tuning and permits the exact supported bounds', async () => {
    render(<SoundSceneStudio {...props} />)
    await enterScene('Rain')
    fireEvent.click(screen.getByText('More settings'))
    for (const [label, invalid, valid] of [[/^Speech rate \(%\)/, '-51', '-50'], [/^Loudness \(%\)/, '101', '100'], [/^Pitch \(semitones\)/, '12.5', '12']] as const) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: invalid } })
      expect(generate()).toBeDisabled()
      fireEvent.change(screen.getByLabelText(label), { target: { value: valid } })
      expect(generate()).toBeEnabled()
    }
    expect(screen.getByLabelText(/^Speech rate \(%\)/)).toHaveAttribute('max', '100')
    expect(screen.getByLabelText(/^Loudness \(%\)/)).toHaveAttribute('min', '-50')
    expect(screen.getByLabelText(/^Pitch \(semitones\)/)).toHaveAttribute('min', '-12')
  })
  it.each([
    [/^Speech rate \(%\)/, 'Adjust how fast speech sounds. 0 keeps its natural pace.'],
    [/^Loudness \(%\)/, 'Adjust volume. 0 keeps the natural level.'],
    [/^Pitch \(semitones\)/, 'Raise or lower the voice. 0 keeps its natural pitch.'],
  ])('explains %s inline under More settings', async (label, description) => {
    render(<SoundSceneStudio {...props} />)
    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    await userEvent.click(screen.getByText('More settings'))
    expect(screen.getByLabelText(label).closest('label')).toHaveTextContent(description)
  })
})


it('restores persisted sound-scene references, timing, duration and tuning without generating', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const referenceKey = 'stock-voice:ilmu-male-1'
  render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} initialRecreation={{ kind: 'sound-scene', id: scene.id, sourceMode: 'text', prompt: 'Original rain with a narrator', durationSeconds: 45, promptParts: [{ type: 'text', text: 'Original ' }, { type: 'reference', referenceKey }, { type: 'timing', startMilliseconds: 2000, endMilliseconds: 12000 }], references: [{ referenceKey, clipStartSeconds: 1, clipDurationSeconds: 3 }], referenceLabels: { [referenceKey]: 'Narrator' }, config: { speechRate: 15, loudness: -5, pitch: 2, format: 'mp3', sampleRate: 44100 }, imageAsset: null }} />)
  expect(await screen.findByText('@Narrator')).toBeVisible()
  expect(screen.getByLabelText('Exact length (seconds)')).toHaveValue(45)
  expect(screen.getByRole('textbox', { name: 'Start time in seconds' })).toHaveValue('2')
  fireEvent.click(screen.getByText('More settings'))
  expect(screen.getByLabelText(/^Speech rate \(%\)/)).toHaveValue(15)
  expect(screen.getByLabelText(/^Loudness \(%\)/)).toHaveValue(-5)
  expect(screen.getByLabelText(/^Pitch \(semitones\)/)).toHaveValue(2)
  expect(fetcher.mock.calls.filter(call => call[1]?.method === 'POST')).toHaveLength(0)
})
