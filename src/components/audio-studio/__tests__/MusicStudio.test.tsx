import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PublicMusicGeneration } from '@/lib/ai/music-model'
import { MusicStudio } from '../MusicStudio'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'

const credits = vi.hoisted(() => ({ balance: 50 as number | null, refresh: vi.fn() }))
const download = vi.hoisted(() => vi.fn())
vi.mock('@/components/credits/CreditBalanceProvider', () => ({ useCreditBalance: () => credits }))
vi.mock('@/components/ai-videos/utils', () => ({ downloadFile: download }))

const id = '11111111-1111-4111-8111-111111111111'
const ready: PublicMusicGeneration = {
  id, status: 'completed', trackType: 'song', length: 'full', brief: 'Warm indie pop',
  lyricMode: 'generated', providedLyrics: null, generatedLyrics: '[Verse]\nNew light',
  model: 'lyria-3.5', creditsCharged: 2, creditsRefunded: false,
  outputDurationSeconds: 118, outputUrl: 'https://signed.example/song.mp3',
  createdAt: '2026-09-24T00:00:00Z', completedAt: '2026-09-24T00:02:00Z', errorMessage: null,
}
const props = { active: true, mode: 'music' as const, onModeChange: vi.fn(),
  availableModes: ['voiceover', 'sound-scene', 'music'] as const, initialGenerations: [] }

beforeEach(() => { credits.balance = 50; credits.refresh.mockClear(); download.mockClear(); sessionStorage.clear() })
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('offers Song and instrumental Background with lyrics only for supplied-lyrics songs', async () => {
  render(<MusicStudio {...props} />)
  await userEvent.click(screen.getByRole('radio', { name: 'Song' }))
  await userEvent.click(screen.getByRole('radio', { name: 'I’ll provide them' }))
  expect(screen.getByRole('textbox', { name: /^Lyrics/ })).toBeVisible()
  await userEvent.click(screen.getByRole('radio', { name: 'Background music' }))
  expect(screen.queryByRole('textbox', { name: /^Lyrics/ })).toBeNull()
  expect(screen.getByText('Instrumental only, with no vocals or lyrics.')).toBeVisible()
})

it('keeps the Creations header and empty state inside the music library panel', () => {
  render(<MusicStudio {...props} />)
  const library = screen.getByRole('region', { name: 'Music creations library' })
  expect(within(library).getByRole('tab', { name: 'Creations' })).toHaveAttribute('aria-selected', 'true')
  expect(within(library).queryByRole('tab', { name: /Inspirations|Template/ })).toBeNull()
  expect(within(library).getByRole('combobox', { name: 'Sort tracks' })).toBeVisible()
  expect(within(library).getByRole('heading', { level: 1, name: 'Audio Studio' })).toBeVisible()
  expect(library).toHaveTextContent('Make a song or a background track, then download its MP3.')
})

it('opens a music creation from its card and deletes it from the preview', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', fetcher)
  render(<MusicStudio {...props} initialGenerations={[ready]} />)
  const library = screen.getByRole('region', { name: 'Music creations library' })
  expect(within(library).queryByRole('button', { name: /^Delete/ })).toBeNull()
  await userEvent.click(within(library).getByRole('button', { name: `Preview ${ready.brief}` }))
  const dialog = await screen.findByRole('dialog', { name: ready.brief })
  await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith(`/api/v1/music/${id}`, { method: 'DELETE' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: `Preview ${ready.brief}` })).toBeNull())
})

it('organizes music choices in the create panel', () => {
  render(<MusicStudio {...props} />)
  const controls = screen.getByRole('region', { name: 'Music creation controls' })
  expect(within(controls).getByRole('radiogroup', { name: 'Audio mode' })).toBeVisible()
  expect(within(controls).getByRole('radiogroup', { name: 'Track type' })).toBeVisible()
  expect(within(controls).getByRole('radiogroup', { name: 'Track length' })).toBeVisible()
  expect(within(controls).getByRole('radiogroup', { name: 'Lyrics' })).toBeVisible()
  expect(controls.querySelector('textarea')).toHaveAttribute('maxlength', '2000')
  expect(within(controls).getByRole('button', { name: /Generate music/ })).toHaveTextContent('$0.10')
})

it('links to Google’s official Lyria prompt guide', () => {
  render(<MusicStudio {...props} />)
  expect(screen.getByRole('link', { name: /Google’s Lyria prompt guide/i })).toHaveAttribute('href', 'https://ai.google.dev/gemini-api/docs/lyria-prompt-guide')
})

it('prefills Music from a library Make another draft', async () => {
  saveCreationPrefill({ mode: 'music', brief: 'Gentle piano', trackType: 'background', length: 'full', lyricMode: null, providedLyrics: null })
  render(<MusicStudio {...props} />)
  expect(screen.getByRole('textbox', { name: /^Describe your music/ })).toHaveValue('Gentle piano')
  expect(screen.getByRole('radio', { name: 'Background music' })).toHaveAttribute('aria-checked', 'true')
  const generate = screen.getByRole('button', { name: /Generate music/ })
  expect(generate).toHaveTextContent('$0.20')
  expect(generate).toBeEnabled()
})

it('shows fixed clip and longer prices and blocks insufficient balance', async () => {
  credits.balance = 15
  render(<MusicStudio {...props} />)
  fireEvent.change(screen.getByRole('textbox', { name: /^Describe your music/ }), { target: { value: 'Piano and drums' } })
  const generate = () => screen.getByRole('button', { name: /Generate music/ })
  expect(generate()).toHaveTextContent('$0.10')
  expect(generate()).toBeEnabled()
  await userEvent.click(screen.getByRole('radio', { name: /Longer track/i }))
  expect(generate()).toHaveTextContent('$0.20')
  expect(generate()).toBeDisabled()
  expect(screen.getByText(/duration is approximate/i)).toBeVisible()
  expect(screen.getByText(/you don.t have enough left/i)).toBeVisible()
})

it('submits one UUID and retains the same queued record after an uncertain response', async () => {
  const fetcher = vi.fn().mockRejectedValue(new Error('network timeout'))
  vi.stubGlobal('fetch', fetcher)
  render(<MusicStudio {...props} />)
  fireEvent.change(screen.getByRole('textbox', { name: /^Describe your music/ }), { target: { value: 'Piano and drums' } })
  const button = screen.getByRole('button', { name: /Generate music/ })
  fireEvent.click(button); fireEvent.click(button)
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
  expect(JSON.parse(fetcher.mock.calls[0][1].body).generationId).toMatch(/^[0-9a-f-]{36}$/)
  const tile = await screen.findByRole('button', { name: 'Open Piano and drums, generating' })
  expect(screen.getByRole('progressbar', { name: 'Generating Piano and drums' })).toHaveAttribute('aria-valuetext', expect.stringMatching(/^Checking whether it finished/))
  await userEvent.click(tile)
  const dialog = await screen.findByRole('dialog', { name: 'Piano and drums' })
  expect(dialog).toHaveTextContent('Checking generation')
  expect(within(dialog).queryByRole('button', { name: 'Delete' })).toBeNull()
})

it('shows an uncertain generation as still being checked, not as ready', () => {
  render(<MusicStudio {...props} initialGenerations={[{
    ...ready, status: 'indeterminate', outputUrl: null, outputDurationSeconds: null,
    errorMessage: 'Music generation is still being checked.',
  }]} />)
  expect(screen.getByRole('progressbar', { name: `Generating ${ready.brief}` })).toHaveAttribute('aria-valuetext', expect.stringMatching(/^Checking whether it finished/))
  expect(screen.queryByRole('button', { name: `Preview ${ready.brief}` })).toBeNull()
  expect(screen.queryByRole('button', { name: /^Download/ })).toBeNull()
})

it('offers lyrics, copy, download and a fresh draft from the preview', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  render(<MusicStudio {...props} initialGenerations={[ready]} />)
  await userEvent.click(screen.getByRole('button', { name: `Preview ${ready.brief}` }))
  const dialog = await screen.findByRole('dialog', { name: ready.brief })
  expect(within(dialog).getByRole('button', { name: `Play ${ready.brief}` })).toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Copy lyrics' }))
  expect(writeText).toHaveBeenCalledWith('[Verse]\nNew light')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Download MP3' }))
  expect(download).toHaveBeenCalledWith(ready.outputUrl, expect.stringMatching(/\.mp3$/))
  fireEvent.change(screen.getByRole('textbox', { name: /^Describe your music/, hidden: true }), { target: { value: 'Something else' } })
  await userEvent.click(within(dialog).getByRole('button', { name: 'Make another' }))
  expect(screen.getByRole('textbox', { name: /^Describe your music/ })).toHaveValue('Warm indie pop')
})

it('keeps a failed track in Creations with its refund line', async () => {
  render(<MusicStudio {...props} initialGenerations={[
    { ...ready, id: 'other', generatedLyrics: null, outputUrl: null },
    { ...ready, status: 'failed', generatedLyrics: null, creditsRefunded: true, errorMessage: 'Could not generate.' },
  ]} />)
  const library = screen.getByRole('region', { name: 'Music creations library' })
  expect(within(library).getByRole('tab', { name: /Creations/ })).toHaveTextContent(/1\s*track$/)
  expect(within(library).getByText('$0.02 returned')).toBeVisible()
  expect(within(library).getByText('Didn’t work')).toBeVisible()
})

it('keeps a failed track in Creations after polling', async () => {
  vi.useFakeTimers()
  const queued = { ...ready, status: 'generating' as const, outputUrl: null, completedAt: null }
  const failed = { ...queued, status: 'failed' as const, creditsRefunded: true,
    errorMessage: 'Blocked by a content rule. Try a small change to the description or lyrics.' }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: failed }) }))
  render(<MusicStudio {...props} initialGenerations={[queued]} />)
  expect(screen.getByRole('button', { name: `Open ${ready.brief}, generating` })).toBeVisible()
  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  expect(screen.getByText('$0.02 returned')).toBeVisible()
  expect(screen.getByText('Didn’t work')).toBeVisible()
  expect(screen.queryByRole('button', { name: `Open ${ready.brief}, generating` })).toBeNull()
})

it('does not poll or open a failure dialog while another audio mode is active', async () => {
  vi.useFakeTimers()
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  render(<MusicStudio {...props} active={false} initialGenerations={[
    { ...ready, status: 'generating', outputUrl: null },
  ]} />)
  await act(() => vi.advanceTimersByTimeAsync(5000))
  expect(fetcher).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('makes another track with the old brief and a fresh generation ID', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: ready }) })
  vi.stubGlobal('fetch', fetcher)
  render(<MusicStudio {...props} initialGenerations={[ready]} />)
  await userEvent.click(screen.getByRole('button', { name: `Preview ${ready.brief}` }))
  await userEvent.click(within(await screen.findByRole('dialog', { name: ready.brief })).getByRole('button', { name: 'Make another' }))
  const generate = screen.getByRole('button', { name: /Generate music/ })
  expect(generate).toHaveTextContent('$0.20')
  await userEvent.click(generate)
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/music', expect.any(Object)))
  const body = JSON.parse(fetcher.mock.calls[0][1].body)
  expect(body.brief).toBe('Warm indie pop')
  expect(body.generationId).not.toBe(ready.id)
})

it('offers Try again on a failed track when the studio can recreate it', async () => {
  const onRecreate = vi.fn()
  render(<MusicStudio {...props} onRecreate={onRecreate} initialGenerations={[{ ...ready, status: 'failed', creditsRefunded: true, outputUrl: null }]} />)
  await userEvent.click(screen.getByRole('button', { name: `Try again: ${ready.brief}` }))
  expect(onRecreate).toHaveBeenCalledWith(id)
})

it('restores supplied lyrics and full-track choices without generating', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  render(<MusicStudio {...props} initialRecreation={{ kind: 'music', id, brief: 'Original song', trackType: 'song', length: 'full', lyricMode: 'provided', providedLyrics: 'Original lyrics' }} />)
  expect(screen.getByPlaceholderText('Mood, genre, instruments, and musical direction')).toHaveValue('Original song')
  expect(screen.getByRole('textbox', { name: /lyrics/i })).toHaveValue('Original lyrics')
  expect(fetcher).not.toHaveBeenCalled()
})

it('fills the panel from a starter track on the empty new-direction stage, without generating', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  render(<MusicStudio {...props} />)
  const starters = screen.getByRole('list', { name: 'Starter tracks' })
  expect(within(starters).getAllByRole('button')).toHaveLength(3)
  await userEvent.click(screen.getByRole('button', { name: /Use the Red carpet brief/ }))
  const brief = screen.getByRole('textbox', { name: /^Describe your music/ })
  expect(brief).toHaveValue('Slow cinematic strings that build to a confident swell, for a fashion film.')
  expect(screen.getByRole('radio', { name: 'Background music' })).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByRole('radio', { name: /Longer track/ })).toHaveAttribute('aria-checked', 'true')
  await waitFor(() => expect(brief).toHaveFocus())
  expect(fetcher).not.toHaveBeenCalledWith(expect.stringContaining('/api/v1/music'), expect.objectContaining({ method: 'POST' }))
})
