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
  { id: 'voice_1', slug: 'ilmu-female-1', label: 'Female 1', gender: 'female', sampleUrl: null },
]

function gen(over: Partial<AiVoiceGeneration> = {}): AiVoiceGeneration {
  return {
    id: 'gen-1',
    model: 'ilmu-tts-v2',
    voice_id: 'voice_1',
    input_text: 'Selamat pagi.',
    word_count: 2,
    credits_charged: 7,
    credits_refunded: false,
    status: 'failed',
    storage_path: null,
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
})
