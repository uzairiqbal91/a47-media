import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SoundSceneStudio } from '../SoundSceneStudio'
import type { PublicAudioScene } from '@/lib/ai/audio-scene-model'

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
  it('prices duration live, validates bounds and disables insufficient credits', async () => {
    credits.balance = 2
    render(<SoundSceneStudio {...props} />)
    await enterScene('Rain')
    expect(screen.getByRole('button', { name: 'Generate sound scene · 1 credits' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: '120s' }))
    expect(screen.getByRole('button', { name: 'Generate sound scene · 4 credits' })).toBeDisabled()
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
    const generate = screen.getByRole('button', { name: 'Generate sound scene · 1 credits' })
    fireEvent.click(generate); fireEvent.click(generate)
    await screen.findByText('Queued')
    const submissions = fetcher.mock.calls.filter(([url]) => url === '/api/audio-scenes')
    expect(submissions).toHaveLength(1)
    expect(JSON.parse(submissions[0][1].body)).toMatchObject({ generationId: expect.stringMatching(/^[0-9a-f-]{36}$/), sourceMode: 'image', promptParts: [{ type: 'text', text: 'Image rain' }], references: [], imageAssetId: '22cb49e9-2896-4e4e-954c-e822d9739bf0' })
    expect(credits.refresh).toHaveBeenCalled()
  })
  it('blocks overlong prompts and preserves uncertain submission without retrying POST', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('lost response'))
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} />)
    await enterScene('a'.repeat(3001))
    expect(screen.getByRole('button', { name: 'Generate sound scene · 1 credits' })).toBeDisabled()
    await enterScene('Rain')
    fireEvent.click(screen.getByRole('button', { name: 'Generate sound scene · 1 credits' }))
    await screen.findByText('Checking generation')
    expect(screen.getByRole('button', { name: 'Generate sound scene · 1 credits' })).toBeDisabled()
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
    expect(screen.getByText(/1 credit refunded/)).toBeVisible()
    expect(credits.refresh).toHaveBeenCalled()
  })
  it('moves a submission with no response to checking after thirty seconds', async () => {
    const fetcher = vi.fn().mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
    }))
    vi.stubGlobal('fetch', fetcher)
    render(<SoundSceneStudio {...props} />)
    await enterScene('Rain')
    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Generate sound scene · 1 credits' }))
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
  it('keeps timing disabled while the creation endpoint cannot accept it', async () => {
    render(<SoundSceneStudio {...props} feature={{ ...props.feature, timing: true }} />)
    const textbox = await screen.findByRole('textbox', { name: 'Describe your sound scene' })
    textbox.focus()
    await userEvent.type(textbox, '/', { skipClick: true })
    expect(await screen.findByRole('menuitem', { name: 'Insert timing' })).toBeDisabled()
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
})
