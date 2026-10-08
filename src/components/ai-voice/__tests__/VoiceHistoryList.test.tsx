import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { VoiceHistoryList } from '../VoiceHistoryList'
import type { AiVoiceGeneration, VoiceWithSample } from '@/lib/ai/ai-voice-models'

const downloadFileMock = vi.hoisted(() => vi.fn())
vi.mock('@/components/ai-videos/utils', () => ({
  downloadFile: downloadFileMock,
}))

const VOICES: VoiceWithSample[] = [
  {
    id: 'voice_1', slug: 'ilmu-female-1', label: 'Female 1', gender: 'female',
    provider: 'ilmu', providerLabel: 'ILMU',
    languageOrCharacter: 'Bahasa Melayu, English, and code-switched Manglish',
    characteristics: 'A natural Malaysian female voice.',
    group: 'malaysian-local', bestFor: ['News', 'Explainers'], sampleUrl: null,
  },
]

function gen(over: Partial<AiVoiceGeneration> = {}): AiVoiceGeneration {
  return {
    id: 'gen-1',
    model: 'ilmu-tts-v2',
    voice_id: 'voice_1',
    voice_label: 'Female 1',
    input_text: 'Selamat pagi.',
    word_count: 2,
    char_count: 13,
    credits_charged: 7,
    credits_refunded: false,
    status: 'failed',
    audio_format: null,
    duration_sec: null,
    error_code: 'provider',
    error_message: 'Voice generation failed. Please try again.',
    created_at: '2026-08-03T10:00:00.000Z',
    completed_at: null,
    ...over,
  }
}

const show = (g: AiVoiceGeneration) =>
  render(<VoiceHistoryList generations={[g]} voices={VOICES} onDelete={vi.fn()} />)

describe('VoiceHistoryList creation history', () => {
  it('opens a voiceover from its summary without turning delete into an open action', () => {
    const g = gen({ status: 'completed', error_code: null, error_message: null })
    const onOpen = vi.fn()
    const onDelete = vi.fn()
    render(<VoiceHistoryList generations={[g]} voices={VOICES} onOpen={onOpen} onDelete={onDelete} />)

    fireEvent.click(screen.getByText(g.input_text))
    expect(onOpen).toHaveBeenCalledWith(g)
    fireEvent.click(screen.getByRole('button', { name: 'Delete generation' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onDelete).toHaveBeenCalledWith(g.id)
  })
  it('keeps a failed voiceover in the library with its refund line', () => {
    show(gen())
    expect(screen.getByText('Selamat pagi.')).toBeTruthy()
    expect(screen.getByText(/Voice generation failed/)).toBeTruthy()
    expect(screen.getByText(/Your refund is being checked/)).toBeTruthy()
  })

  it('says nothing about money on a row whose charge is unknown', () => {
    // `validation` = the deduct errored and may or may not have committed. Asserting
    // either way would be a guess about the user's money.
    show(gen({ error_code: 'validation', credits_refunded: false }))
    expect(screen.queryByText(/could not be returned/i)).toBeNull()
    expect(screen.queryByText(/were refunded/i)).toBeNull()
  })

  it('says nothing about money when nothing was charged', () => {
    show(gen({ credits_charged: 0, credits_refunded: false }))
    expect(screen.queryByText(/could not be returned/i)).toBeNull()
    expect(screen.queryByText(/were refunded/i)).toBeNull()
  })

  it('never renders a refund verdict on a row that did not fail', () => {
    show(gen({ status: 'processing', error_code: null, error_message: null }))
    expect(screen.getByText(/generating/i)).toBeTruthy()
    expect(screen.queryByText(/refunded|could not be returned/i)).toBeNull()
  })

  it('does not offer deletion while a generation is in progress', () => {
    show(gen({ status: 'pending', error_code: null, error_message: null }))

    expect(screen.queryByLabelText('Delete generation')).toBeNull()
  })
})

describe('VoiceHistoryList voice snapshots and downloads', () => {
  it('keeps the cloned voice label after the clone is renamed or deleted', () => {
    show(gen({ status: 'completed', voice_id: 'clone-1', voice_label: 'Maya', error_message: null }))

    expect(screen.getByText(/Maya · 13 characters/)).toBeInTheDocument()
  })

  it('falls back to the stock roster for a legacy row without a snapshot', () => {
    show(gen({ status: 'completed', voice_label: null, error_message: null }))

    expect(screen.getByText(/Female 1 · 13 characters/)).toBeInTheDocument()
  })

  it('falls back to the stored voice id when a legacy voice is no longer in the roster', () => {
    show(gen({ status: 'completed', voice_id: 'legacy-voice', voice_label: null, error_message: null }))

    expect(screen.getByText(/legacy-voice · 13 characters/)).toBeInTheDocument()
  })

  it.each([
    ['wav', 'Download WAV', 'voiceover-gen-1.wav'],
    ['mp3', 'Download MP3', 'voiceover-gen-1.mp3'],
  ] as const)('uses the safe output format %s without needing a private path', (audioFormat, label, filename) => {
    downloadFileMock.mockClear()
    show(gen({
      status: 'completed',
      audio_format: audioFormat,
      audioUrl: 'https://signed.example/audio',
      error_message: null,
    }))

    fireEvent.click(screen.getByLabelText(label))
    expect(downloadFileMock).toHaveBeenCalledWith('https://signed.example/audio', filename)
  })
})

/**
 * ENG-303 U10 — the library has to read on a phone without losing a control (R23).
 *
 * `Test expectation`: the 44px hit areas and the 320px legibility are CSS-only outcomes,
 * unassertable under jsdom with `css: false` — the viewport sweep covers them. What is
 * assertable is that the restructure dropped nothing.
 */
describe('VoiceHistoryList — phone pass (ENG-303 U10)', () => {
  it('renders each generation state with its controls intact', () => {
    downloadFileMock.mockClear()
    show(gen({ status: 'completed', audioUrl: 'https://signed.example/a.mp3', error_message: null }))

    expect(screen.getByText('Selamat pagi.')).toBeTruthy()
    expect(screen.getByLabelText('Delete generation')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Download MP3'))
    expect(downloadFileMock).toHaveBeenCalledWith('https://signed.example/a.mp3', 'voiceover-gen-1.mp3')
    expect(document.querySelector('audio')?.parentElement).toHaveClass('min-w-0')
  })

  it('keeps destructive and download controls easy to target at every breakpoint', () => {
    show(gen({ status: 'completed', audioUrl: 'https://signed.example/a.mp3', error_message: null }))
    const del = screen.getByLabelText('Delete generation')
    const download = screen.getByLabelText('Download MP3')
    expect(del.className).toContain('h-11')
    expect(del.className).toContain('lg:h-9')
    expect(download.className).toContain('h-11')
    expect(download.className).toContain('lg:h-9')
  })
})
