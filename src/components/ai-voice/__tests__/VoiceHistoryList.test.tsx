/**
 * The library is where the user learns whether their money came back.
 *
 * It used to print "Credits were refunded." on every failed row, unconditionally —
 * including the rows where the refund itself had failed, which is the one case the
 * user has no other way to discover. The verdict is now driven by the
 * `credits_refunded` COLUMN (the one the refund itself sets), so it stays truthful
 * after an operator remediates by hand, and is suppressed entirely on rows where the
 * charge is genuinely unknown.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { VoiceHistoryList } from '../VoiceHistoryList'
import type { AiVoiceGeneration, VoiceWithSample } from '@/lib/ai/ai-voice-models'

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

describe('VoiceHistoryList refund state', () => {
  it('says the credits came back when the column says they did', () => {
    show(gen({ credits_refunded: true }))
    expect(screen.getByText(/were refunded/i)).toBeTruthy()
    expect(screen.queryByText(/could not be returned/i)).toBeNull()
  })

  it('warns — and does NOT claim a refund — when the refund failed', () => {
    show(gen({ credits_refunded: false }))
    expect(screen.getByText(/could not be returned automatically/i)).toBeTruthy()
    expect(screen.queryByText(/were refunded/i)).toBeNull()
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
    show(gen({ voice_id: 'clone-1', voice_label: 'Maya' }))

    expect(screen.getByText(/Maya · 13 characters/)).toBeInTheDocument()
  })

  it('falls back to the stock roster for a legacy row without a snapshot', () => {
    show(gen({ voice_label: null }))

    expect(screen.getByText(/Female 1 · 13 characters/)).toBeInTheDocument()
  })

  it('falls back to the stored voice id when a legacy voice is no longer in the roster', () => {
    show(gen({ voice_id: 'legacy-voice', voice_label: null }))

    expect(screen.getByText(/legacy-voice · 13 characters/)).toBeInTheDocument()
  })

  it.each([
    ['wav', 'Download WAV', 'voiceover-gen-1.wav'],
    ['mp3', 'Download MP3', 'voiceover-gen-1.mp3'],
  ] as const)('uses the safe output format %s without needing a private path', (audioFormat, label, filename) => {
    show(gen({
      status: 'completed',
      audio_format: audioFormat,
      audioUrl: 'https://signed.example/audio',
      error_message: null,
    }))

    expect(screen.getByLabelText(label)).toHaveAttribute('download', filename)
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
    show(gen({ status: 'completed', audioUrl: 'https://signed.example/a.mp3', error_message: null }))

    expect(screen.getByText('Selamat pagi.')).toBeTruthy()
    expect(screen.getByLabelText('Delete generation')).toBeTruthy()
    expect(screen.getByLabelText('Download MP3')).toHaveAttribute(
      'href',
      'https://signed.example/a.mp3'
    )
    expect(document.querySelector('audio')?.parentElement).toHaveClass('min-w-0')
  })

  it('sizes the delete control for a thumb below the desktop breakpoint', () => {
    show(gen())
    const del = screen.getByLabelText('Delete generation')
    expect(del.className).toContain('h-11')
    expect(del.className).toContain('lg:h-auto')
  })
})
