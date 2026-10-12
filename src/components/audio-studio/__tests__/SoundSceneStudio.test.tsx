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
const props = { active: true, mode: 'sound-scene' as const, onModeChange: vi.fn(), feature: { soundScene: true, imageMode: false, timing: false }, initialGenerations: [] }
const scene: PublicAudioScene = { id: 'd5c97bb5-5a7d-46f8-85ad-ffab3eb2d9d0', prompt: 'Rain', status: 'queued', requestedDurationSeconds: 30, outputDurationSeconds: null,
  creditsCharged: 1, creditsRefunded: false, sourceMode: 'text', model: 'seed-audio-1.0', createdAt: '2026-09-15T00:00:00Z', completedAt: null, outputUrl: null, errorMessage: null }
async function enterScene(text: string) {
  const input = await screen.findByRole('textbox', { name: 'Describe your sound scene' })
  input.innerHTML = `<p>${text}</p>`
  fireEvent.input(input)
  await waitFor(() => expect(screen.getByTestId('scene-character-count')).toHaveTextContent(text.length.toLocaleString()))
}
beforeEach(() => { credits.balance = 100; credits.refresh.mockClear() })
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })
describe('SoundSceneStudio', () => {
  it('lets users collapse and reopen the prompt tips', async () => {
    render(<SoundSceneStudio {...props} />)
    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    const tips = screen.getByText('Tips').closest('details')
    expect(tips).toHaveAttribute('open')
    await userEvent.click(screen.getByText('Tips'))
    expect(tips).not.toHaveAttribute('open')
    await userEvent.click(screen.getByText('Tips'))
    expect(tips).toHaveAttribute('open')
  })

  it('opens an audio inspiration in the existing preview from the right panel', async () => {
    const item = inspirationCatalog.find(entry => entry.type === 'audio')
    if (!item || item.type !== 'audio') throw new Error('Missing audio inspiration fixture')
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} />)

    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    const library = screen.getByRole('region', { name: 'Sound scene media panel' })
    expect(within(library).getByRole('tab', { name: 'Inspirations' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(within(library).getByRole('button', { name: `Explore ${item.title}` }))

    const preview = screen.getByRole('dialog', { name: item.title })
    expect(within(preview).getByLabelText(`Play ${item.title}`)).toHaveAttribute('src', item.audioSrc)
    expect(within(preview).getByLabelText('Prompt used')).toHaveValue(item.prompt)
    expect(within(preview).getByRole('button', { name: 'Create audio' })).toBeVisible()
  })

  it('switches between examples and creations and links to examples from the editor', async () => {
    render(<SoundSceneStudio {...props} initialGenerations={[scene]} />)
    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    const library = screen.getByRole('region', { name: 'Sound scene media panel' })
    expect(within(library).getByRole('tab', { name: 'Creations' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Browse examples' }))
    expect(within(library).getByRole('tab', { name: 'Inspirations' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(within(library).getByRole('tab', { name: 'Creations' }))
    expect(within(library).getByText('Rain')).toBeVisible()
  })

  it('places the structured inspiration in the editor without generating audio', async () => {
    const item = inspirationCatalog.find(entry => entry.type === 'audio')
    if (!item || item.type !== 'audio') throw new Error('Missing audio inspiration fixture')
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} />)
    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    await userEvent.click(screen.getByRole('button', { name: `Explore ${item.title}` }))
    await userEvent.click(screen.getByRole('button', { name: 'Create audio' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent(item.promptParts[0].type === 'text' ? item.promptParts[0].text : '')
    expect(screen.getByLabelText('Duration (seconds)')).toHaveValue(item.durationSeconds)
    expect(screen.getAllByRole('textbox', { name: 'Start time in seconds' })[0]).toHaveValue('2')
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('keeps an existing draft when replacing it is cancelled', async () => {
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} />)
    await enterScene('My own rain scene')
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    await userEvent.click(screen.getByRole('button', { name: 'Browse examples' }))
    await userEvent.click(screen.getByRole('button', { name: 'Explore Midnight casefile' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create audio' }))

    expect(window.confirm).toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Midnight casefile' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent('My own rain scene')
  })

  it('removes unavailable timing cues from a copied inspiration', async () => {
    render(<SoundSceneStudio {...props} />)
    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    await userEvent.click(screen.getByRole('button', { name: 'Explore Midnight casefile' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create audio' }))

    expect(screen.getByText('Timing cues were removed because timing is not available here.')).toBeVisible()
    expect(screen.queryByRole('textbox', { name: 'Start time in seconds' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Generate sound scene · $0.45' })).toBeEnabled()
  })
  it('uses the voiceover-matched desktop creation and library panels', async () => {
    render(<SoundSceneStudio {...props} initialGenerations={[scene]} />)

    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    const creationControls = screen.getByRole('region', { name: 'Sound scene creation controls' })
    expect(creationControls).toHaveClass('lg:w-[320px]', 'xl:w-[360px]')
    expect(creationControls.parentElement?.parentElement).toHaveClass('lg:overflow-hidden', 'lg:px-3', 'xl:px-5')

    const library = screen.getByRole('region', { name: 'Sound scene media panel' })
    expect(library).toHaveClass('rounded-2xl', 'shadow-[0_8px_30px_rgba(20,20,20,0.05)]')
    expect(within(library).getByRole('tab', { name: 'Creations' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('1 sound scene')).toBeVisible()
    expect(screen.getByText('Tips')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Browse examples' })).toBeVisible()
  })

  it('opens the library-style detail modal when a completed creation is selected', async () => {
    render(<SoundSceneStudio {...props} initialGenerations={[{ ...scene, status: 'completed', outputUrl: 'https://example.com/rain.mp3' }]} />)

    await userEvent.click(screen.getByText('Rain'))

    expect(screen.getByRole('dialog')).toBeVisible()
    expect(screen.getByRole('complementary', { name: 'Creation details' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Edit scene' })).toBeVisible()
  })

  it('puts the scene text into the composer from the detail popup without leaving the studio', async () => {
    render(<SoundSceneStudio {...props} initialGenerations={[{ ...scene, prompt: 'Rain at dawn', status: 'completed', outputUrl: 'https://example.com/rain.mp3' }]} />)

    await userEvent.click(screen.getByText('Rain at dawn'))
    await userEvent.click(screen.getByRole('button', { name: 'Edit scene' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent('Rain at dawn')
  })

  it('preserves the saved brief when React replays mount effects', async () => {
    saveCreationPrefill({ mode: 'sound-scene', prompt: 'Rain at dawn' })
    render(<StrictMode><SoundSceneStudio {...props} /></StrictMode>)
    expect(await screen.findByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent('Rain at dawn')
    expect(screen.getByRole('button', { name: 'Generate sound scene · $0.30' })).toBeEnabled()
  })
  it('loads a saved scene brief as plain editor text and submits it', async () => {
    saveCreationPrefill({ mode: 'sound-scene', prompt: '<rain> & thunder' })
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: scene }) })
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} />)
    expect(await screen.findByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent('<rain> & thunder')
    fireEvent.click(screen.getByRole('button', { name: 'Generate sound scene · $0.30' }))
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
    expect(screen.getByLabelText('Duration (seconds)')).toHaveValue(45)
    fireEvent.click(screen.getByRole('button', { name: 'Generate sound scene · $0.45' }))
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
    expect(screen.getByRole('button', { name: 'Generate sound scene · $0.30' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '120s' }))
    expect(screen.getByRole('button', { name: 'Generate sound scene · $1.20' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Duration (seconds)'), { target: { value: '4' } })
    expect(screen.getByText('Choose a whole number from 5 to 120 seconds.')).toBeVisible()
    expect(screen.getByText('Advanced settings').closest('details')).not.toHaveAttribute('open')
    expect(screen.getByRole('button', { name: 'Image' })).toBeDisabled()
  })
  it('keeps text and image drafts separate and posts one UUID request with exclusive sources', async () => {
    const fetcher = vi.fn().mockImplementation(async (_url: string, init: RequestInit) => init.body instanceof FormData
      ? { ok: true, json: async () => ({ asset: { id: '22cb49e9-2896-4e4e-954c-e822d9739bf0', displayName: 'rain.png' } }) }
      : { ok: true, json: async () => ({ generation: scene }) })
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, imageMode: true }} />)
    await enterScene('Text rain')
    fireEvent.click(screen.getByRole('button', { name: 'Image' }))
    fireEvent.change(screen.getByLabelText('Describe the image sound'), { target: { value: 'Image rain' } })
    fireEvent.change(screen.getByLabelText('Upload image'), { target: { files: [new File(['image'], 'rain.png', { type: 'image/png' })] } })
    await screen.findByText('rain.png')
    fireEvent.click(screen.getByRole('button', { name: 'Text' }))
    expect(screen.getByRole('textbox', { name: 'Describe your sound scene' })).toHaveTextContent('Text rain')
    fireEvent.click(screen.getByRole('button', { name: 'Image' }))
    expect(screen.getByLabelText('Describe the image sound')).toHaveValue('Image rain')
    const generate = screen.getByRole('button', { name: 'Generate sound scene · $0.30' })
    fireEvent.click(generate); fireEvent.click(generate)
    await screen.findByText('Queued')
    const submissions = fetcher.mock.calls.filter(([url]) => url === '/api/audio-scenes')
    expect(submissions).toHaveLength(1)
    expect(JSON.parse(submissions[0][1].body)).toMatchObject({ generationId: expect.stringMatching(/^[0-9a-f-]{36}$/), sourceMode: 'image', promptParts: [{ type: 'text', text: 'Image rain' }], references: [], imageAssetId: '22cb49e9-2896-4e4e-954c-e822d9739bf0' })
    expect(credits.refresh).toHaveBeenCalled()
  })
  it('presents image uploads as a drop zone with clear status feedback', async () => {
    let resolveUpload: ((value: unknown) => void) | undefined
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { resolveUpload = resolve })))
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, imageMode: true }} />)

    fireEvent.click(screen.getByRole('button', { name: 'Image' }))
    expect(screen.getByText('Click or drag image here')).toBeVisible()
    expect(screen.getByText('PNG, JPEG, or WebP · up to 10 MB')).toBeVisible()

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

    fireEvent.click(screen.getByRole('button', { name: 'Image' }))
    fireEvent.change(screen.getByLabelText('Upload image'), { target: { files: [new File(['image'], 'rain.png', { type: 'image/png' })] } })

    expect(await screen.findByRole('img', { name: 'Uploaded image: rain.png' })).toHaveAttribute('src', 'blob:rain-preview')
    expect(screen.getByText('PNG, JPEG, or WebP · up to 10 MB')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Remove image' }))
    expect(screen.queryByRole('img', { name: 'Uploaded image: rain.png' })).not.toBeInTheDocument()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:rain-preview')
  })
  it('keeps the image drop target active while moving across its contents', () => {
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, imageMode: true }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Image' }))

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
    expect(screen.getByRole('button', { name: 'Generate sound scene · $0.30' })).toBeDisabled()
    await enterScene('Rain')
    fireEvent.click(screen.getByRole('button', { name: 'Generate sound scene · $0.30' }))
    await screen.findByText('Checking generation')
    expect(screen.getByRole('button', { name: 'Generate sound scene · $0.30' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument()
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
    expect(screen.getByText('Ready')).toBeVisible()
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
    expect(screen.getByText('Checking generation')).toBeVisible()
    view.rerender(<SoundSceneStudio {...props} active={false} initialGenerations={[scene]} />)
    expect(fetcher.mock.calls.at(-1)![1].signal.aborted).toBe(true)
  })
  it('observes a failed generation until its refund settles', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: { ...scene, status: 'failed', creditsRefunded: true } }) })
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} initialGenerations={[{ ...scene, status: 'failed' }]} />)
    expect(screen.getByText(/refund is being checked/i)).toBeVisible()
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(screen.getByText(/\$0\.01 returned/)).toBeVisible()
    expect(credits.refresh).toHaveBeenCalled()
  })
  it('keeps a newly failed scene in Creations with its refund line', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      generation: { ...scene, status: 'failed', creditsRefunded: true, errorMessage: 'The audio service rejected this scene.' },
    }) }))
    render(<SoundSceneStudio {...props} initialGenerations={[scene]} />)
    await act(() => vi.advanceTimersByTimeAsync(2000))
    expect(screen.getByText(/The audio service rejected this scene/)).toBeVisible()
    expect(screen.getByText(/\$0\.01 returned/)).toBeVisible()
    expect(screen.getByRole('region', { name: 'Sound scene media panel', hidden: true })).toHaveTextContent('1 sound scene')
    expect(screen.getByText('Rain')).toBeVisible()
  })
  it('moves a submission with no response to checking after thirty seconds', async () => {
    const fetcher = vi.fn().mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} />)
    await enterScene('Rain')
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Generate sound scene · $0.30' }))
    await act(() => vi.advanceTimersByTimeAsync(30000))
    expect(screen.getByText('Checking generation')).toBeVisible()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('deletes a settled scene through the private endpoint and retains it on failure', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true })
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} initialGenerations={[{ ...scene, status: 'completed', outputUrl: '/signed.mp3' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete sound scene' }))
    await screen.findByRole('alert')
    expect(screen.getByText('Ready')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Delete sound scene' }))
    await waitFor(() => expect(screen.queryByText('Ready')).not.toBeInTheDocument())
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
    fireEvent.click(screen.getByRole('button', { name: 'Generate sound scene · $0.30' }))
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
    expect(screen.getByRole('button', { name: 'Generate sound scene · $0.30' })).toBeDisabled()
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
    expect(screen.getByText('Checking generation')).toBeVisible()
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('submits supported tuning values from the collapsed advanced controls', async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: scene }) })
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} />)
    await enterScene('Rain')
    const advanced = screen.getByText('Advanced settings').closest('details')!
    expect(advanced).not.toHaveAttribute('open')
    fireEvent.click(screen.getByText('Advanced settings'))
    fireEvent.change(screen.getByLabelText('Speech rate (%)'), { target: { value: '-25' } })
    fireEvent.change(screen.getByLabelText('Loudness (%)'), { target: { value: '75' } })
    fireEvent.change(screen.getByLabelText('Pitch (semitones)'), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: 'Generate sound scene · $0.30' }))
    await screen.findByText('Queued')
    expect(JSON.parse(fetcher.mock.calls[0][1].body).config).toEqual({ speechRate: -25, loudness: 75, pitch: 7, format: 'mp3', sampleRate: 44100 })
  })
  it('blocks invalid tuning and permits the exact supported bounds', async () => {
    render(<SoundSceneStudio {...props} />)
    await enterScene('Rain')
    fireEvent.click(screen.getByText('Advanced settings'))
    for (const [label, invalid, valid] of [['Speech rate (%)', '-51', '-50'], ['Loudness (%)', '101', '100'], ['Pitch (semitones)', '12.5', '12']]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: invalid } })
      expect(screen.getByRole('button', { name: 'Generate sound scene · $0.30' })).toBeDisabled()
      fireEvent.change(screen.getByLabelText(label), { target: { value: valid } })
      expect(screen.getByRole('button', { name: 'Generate sound scene · $0.30' })).toBeEnabled()
    }
    expect(screen.getByLabelText('Speech rate (%)')).toHaveAttribute('max', '100')
    expect(screen.getByLabelText('Loudness (%)')).toHaveAttribute('min', '-50')
    expect(screen.getByLabelText('Pitch (semitones)')).toHaveAttribute('min', '-12')
  })
  it.each([
    ['Speech rate (%)', '−50 to 100%'],
    ['Loudness (%)', '−50 to 100%'],
    ['Pitch (semitones)', '−12 to 12 semitones'],
  ])('explains %s and its valid range on hover', async (label, range) => {
    render(<SoundSceneStudio {...props} />)
    await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    await userEvent.click(screen.getByText('Advanced settings'))
    await userEvent.hover(screen.getByRole('button', { name: `About ${label}` }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent(range)
  })
})


it('restores persisted sound-scene references, timing, duration and tuning without generating', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const referenceKey = 'stock-voice:ilmu-male-1'
  render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} initialRecreation={{ kind: 'sound-scene', id: scene.id, sourceMode: 'text', prompt: 'Original rain with a narrator', durationSeconds: 45, promptParts: [{ type: 'text', text: 'Original ' }, { type: 'reference', referenceKey }, { type: 'timing', startMilliseconds: 2000, endMilliseconds: 12000 }], references: [{ referenceKey, clipStartSeconds: 1, clipDurationSeconds: 3 }], referenceLabels: { [referenceKey]: 'Narrator' }, config: { speechRate: 15, loudness: -5, pitch: 2, format: 'mp3', sampleRate: 44100 }, imageAsset: null }} />)
  expect(await screen.findByText('@Narrator')).toBeVisible()
  expect(screen.getByLabelText('Duration (seconds)')).toHaveValue(45)
  expect(screen.getByRole('textbox', { name: 'Start time in seconds' })).toHaveValue('2')
  fireEvent.click(screen.getByText('Advanced settings'))
  expect(screen.getByLabelText('Speech rate (%)')).toHaveValue(15)
  expect(screen.getByLabelText('Loudness (%)')).toHaveValue(-5)
  expect(screen.getByLabelText('Pitch (semitones)')).toHaveValue(2)
  expect(fetcher.mock.calls.filter(call => call[1]?.method === 'POST')).toHaveLength(0)
})
