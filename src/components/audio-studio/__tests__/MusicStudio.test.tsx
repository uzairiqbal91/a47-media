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
  await userEvent.click(screen.getByRole('button', { name: 'Song' }))
  await userEvent.click(screen.getByRole('radio', { name: 'I will provide lyrics' }))
  expect(screen.getByRole('textbox', { name: /Lyrics/ })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Background music' }))
  expect(screen.queryByRole('textbox', { name: /Lyrics/ })).toBeNull()
  expect(screen.getByText('Instrumental only, with no vocals or lyrics.')).toBeVisible()
})

it('keeps the Creations header and empty state inside the music library panel', () => {
  render(<MusicStudio {...props} />)
  const library = screen.getByRole('region', { name: 'Music creations library' })
  expect(library).toHaveClass('rounded-2xl', 'border')
  expect(library.parentElement).toHaveClass('max-w-[96rem]', 'lg:flex-row')
  expect(library).toHaveTextContent('Creations')
  expect(library).toHaveTextContent('0 tracks')
  expect(screen.getByRole('combobox', { name: 'Sort tracks' })).toBeVisible()
  expect(library).toHaveTextContent('Your songs and background music appear here.')
})

it('opens a music creation from its thumbnail and keeps delete separate', async () => {
  const fetcher = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', fetcher)
  render(<MusicStudio {...props} initialGenerations={[ready]} />)
  expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: `Open music: ${ready.brief}` }))
  expect(screen.getByRole('dialog')).toBeVisible()
  expect(screen.getByRole('dialog')).toHaveTextContent(ready.brief)
  await userEvent.click(screen.getAllByRole('button', { name: 'Close detail' })[0])
  await userEvent.click(screen.getByRole('button', { name: 'Delete music' }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith(`/api/v1/music/${id}`, { method: 'DELETE' }))
  expect(screen.queryByRole('button', { name: `Open music: ${ready.brief}` })).toBeNull()
})

it('organizes music choices and keeps Generate in the controls footer', () => {
  render(<MusicStudio {...props} />)
  const controls = screen.getByRole('region', { name: 'Music creation controls' })
  expect(screen.getByRole('group', { name: 'Track type' })).toBeVisible()
  expect(screen.getByRole('group', { name: 'Track length' })).toBeVisible()
  expect(controls.querySelector('textarea')).toHaveAttribute('maxlength', '2000')
  const footer = screen.getByRole('button', { name: /Generate music · \$0\.10/i }).parentElement
  expect(footer).toHaveClass('border-t')
})

it('links to Google’s official Lyria prompt guide', () => {
  render(<MusicStudio {...props} />)
  expect(screen.getByRole('link', { name: /Google’s Lyria prompt guide/i })).toHaveAttribute('href', 'https://ai.google.dev/gemini-api/docs/lyria-prompt-guide')
})

it('prefills Music from a library Make another draft', async () => {
  saveCreationPrefill({ mode: 'music', brief: 'Gentle piano', trackType: 'background', length: 'full', lyricMode: null, providedLyrics: null })
  render(<MusicStudio {...props} />)
  expect(screen.getByRole('textbox', { name: 'Describe your music' })).toHaveValue('Gentle piano')
  expect(screen.getByRole('button', { name: 'Background music' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: /Generate music · \$0\.20/i })).toBeEnabled()
})

it('shows fixed clip and longer prices and blocks insufficient balance', async () => {
  credits.balance = 15
  render(<MusicStudio {...props} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe your music' }), { target: { value: 'Piano and drums' } })
  expect(screen.getByRole('button', { name: /Generate music · \$0\.10/i })).toBeEnabled()
  await userEvent.click(screen.getByRole('radio', { name: /Longer track/i }))
  expect(screen.getByRole('button', { name: /Generate music · \$0\.20/i })).toBeDisabled()
  expect(screen.getByText(/duration is approximate/i)).toBeVisible()
})

it('submits one UUID and retains the same queued record after an uncertain response', async () => {
  const fetcher = vi.fn().mockRejectedValue(new Error('network timeout'))
  vi.stubGlobal('fetch', fetcher)
  render(<MusicStudio {...props} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Describe your music' }), { target: { value: 'Piano and drums' } })
  const button = screen.getByRole('button', { name: /Generate music · \$0\.10/i })
  fireEvent.click(button); fireEvent.click(button)
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
  expect(JSON.parse(fetcher.mock.calls[0][1].body).generationId).toMatch(/^[0-9a-f-]{36}$/)
  expect(await screen.findByText('Checking submission')).toBeVisible()
  expect(screen.getByText(/confirming whether the request was saved/i)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Make another' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Open music: Piano and drums' }))
  expect(screen.getAllByText(/confirming whether the request was saved/i).length).toBeGreaterThan(1)
})

it('explains that an uncertain generation awaits review without a running spinner', () => {
  render(<MusicStudio {...props} initialGenerations={[{
    ...ready, status: 'indeterminate', outputUrl: null, outputDurationSeconds: null,
    errorMessage: 'Music generation is still being checked.',
  }]} />)
  expect(screen.getByText('Needs review')).toBeVisible()
  expect(screen.getByText(/manual review/i)).toBeVisible()
  expect(screen.getByText('Needs review').querySelector('.animate-spin')).toBeNull()
})

it('pauses ready audio when inactive and offers lyrics, copy, download, and a fresh draft', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  const view = render(<MusicStudio {...props} initialGenerations={[ready]} />)
  const audio = screen.getByLabelText('Music playback') as HTMLAudioElement
  const pause = vi.spyOn(audio, 'pause').mockImplementation(() => undefined)
  await userEvent.click(screen.getByRole('button', { name: `Open music: ${ready.brief}` }))
  await userEvent.click(screen.getByRole('button', { name: 'Copy lyrics' }))
  expect(writeText).toHaveBeenCalledWith('[Verse]\nNew light')
  await userEvent.click(screen.getByRole('button', { name: 'Download creation' }))
  expect(download).toHaveBeenCalledWith(ready.outputUrl, expect.stringMatching(/\.mp3$/))
  view.rerender(<MusicStudio {...props} active={false} initialGenerations={[ready]} />)
  expect(pause).toHaveBeenCalled()
  expect(screen.queryByLabelText('Music playback')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Make another' }))
  expect(screen.getByRole('textbox', { name: 'Describe your music' })).toHaveValue('Warm indie pop')
})

it('keeps a failed track in Creations with its refund line', () => {
  render(<MusicStudio {...props} initialGenerations={[
    { ...ready, id: 'other', generatedLyrics: null, outputUrl: null },
    { ...ready, status: 'failed', generatedLyrics: null, creditsRefunded: true, errorMessage: 'Could not generate.' },
  ]} />)
  expect(screen.queryByRole('button', { name: 'Copy lyrics' })).toBeNull()
  expect(screen.getByRole('region', { name: 'Music creations library' })).toHaveTextContent('2 tracks')
  expect(screen.getByText(/Could not generate/)).toBeVisible()
  expect(screen.getByText(/\$0\.02 returned/)).toBeVisible()
})

it('keeps a failed track in Creations after polling', async () => {
  vi.useFakeTimers()
  const queued = { ...ready, status: 'generating' as const, outputUrl: null, completedAt: null }
  const failed = { ...queued, status: 'failed' as const, creditsRefunded: true,
    errorMessage: 'Blocked by a content rule. Try a small change to the description or lyrics.' }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ generation: failed }) }))
  render(<MusicStudio {...props} initialGenerations={[queued]} />)
  await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
  expect(screen.getByText(/Blocked by a content rule/)).toBeVisible()
  expect(screen.getByText(/\$0\.02 returned/)).toBeVisible()
  expect(screen.getByRole('region', { name: 'Music creations library', hidden: true })).toHaveTextContent('1 track')
  expect(screen.getByRole('button', { name: `Open music: ${ready.brief}` })).toBeVisible()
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
  await userEvent.click(screen.getByRole('button', { name: `Open music: ${ready.brief}` }))
  await userEvent.click(screen.getByRole('button', { name: 'Make another' }))
  await userEvent.click(screen.getByRole('button', { name: /Generate music · \$0\.20/i }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledWith('/api/music', expect.any(Object)))
  const body = JSON.parse(fetcher.mock.calls[0][1].body)
  expect(body.brief).toBe('Warm indie pop')
  expect(body.generationId).not.toBe(ready.id)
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
  render(<MusicStudio {...props} newDirection />)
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
