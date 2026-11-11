/**
 * @vitest-environment node
 */
import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runPublisherVoicePost } from '@/app/api/v1/ai-voice/route'
import {
  DASHSCOPE_FLASH_TTS_MODEL,
  ILMU_TTS_MODEL,
  billableCharacters,
  calculateVoiceCreditCost,
  getVoiceModel,
  maxCharsFor,
} from '@/lib/ai/ai-voice-models'
import { LINK_NOT_READY } from '@/lib/mcp/b2c-media-links'
import {
  MCP_SPEECH_DEFER_AFTER_CHARS,
  listMcpVoices,
  listVoices,
  listVoicesText,
  prepareMcpSpeechQuote,
  speechStartSchema,
  startSpeech,
  type SpeechScheduler,
} from '@/lib/mcp/speech'
import { voiceoverCents } from '@/lib/usage/prices'
import { PUBLISHER_ID } from '../v1/test-helpers'

vi.mock('@/app/api/v1/ai-voice/route', () => ({
  runPublisherVoicePost: vi.fn(),
}))

function quoteLine(cents: number): string {
  return `This would use $${(cents / 100).toFixed(2)}. Say yes to read it. confirmedUsageCents: ${cents}.`
}

function recordScheduler(): { schedule: SpeechScheduler; queued: Array<() => Promise<void>> } {
  const queued: Array<() => Promise<void>> = []
  return {
    queued,
    schedule: (work) => {
      queued.push(work)
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(runPublisherVoicePost).mockImplementation(async (request: NextRequest) => {
    const body = await request.clone().json() as { generationId?: string }
    return NextResponse.json({
      generation: { id: body.generationId, status: 'processing' },
    })
  })
})

describe('list_voices', () => {
  it('lists only the registry voices for ilmu-tts-v2 and qwen3-tts-flash', async () => {
    const listed = listMcpVoices()
    const expected = [ILMU_TTS_MODEL, DASHSCOPE_FLASH_TTS_MODEL].flatMap((modelId) => {
      const model = getVoiceModel(modelId)
      expect(model?.available).toBe(true)
      return (model?.voices ?? []).map((voice) => ({
        model: modelId,
        voiceId: voice.id,
        label: voice.label,
      }))
    })
    expect(listed.voices).toEqual(expected)
    expect(listed.voices.length).toBeGreaterThan(0)
    expect(new Set(listed.voices.map((voice) => voice.model))).toEqual(new Set([
      'ilmu-tts-v2',
      'qwen3-tts-flash',
    ]))
    expect(listed.voices.every((voice) => Object.keys(voice).sort().join() === 'label,model,voiceId')).toBe(true)
    expect(listVoicesText()).toBe(JSON.stringify(listed))
    await expect(listVoices()).resolves.toEqual({ text: listVoicesText() })
  })
})

describe('prepareMcpSpeechQuote', () => {
  it('defaults an omitted model and voice to qwen3-tts-flash and Maia', () => {
    const quote = prepareMcpSpeechQuote({ text: '  Hello from the desk  ' })
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    expect(quote.body.voice).toEqual({
      type: 'stock',
      model: 'qwen3-tts-flash',
      voiceId: 'Maia',
    })
    expect(quote.body.voice.model).toBe(DASHSCOPE_FLASH_TTS_MODEL)
    expect(quote.body.text).toBe('Hello from the desk')
    expect(quote.body.generationId).toBe(quote.generationId)
    expect(quote.generationId).toMatch(GENERATION_ID)
    expect(Object.keys(quote.body).sort()).toEqual(['generationId', 'text', 'voice'])
    expect(Object.keys(quote.body.voice).sort()).toEqual(['model', 'type', 'voiceId'])
  })

  it('picks the first voice on a named model and finds a voice id without a model', () => {
    const ilmu = prepareMcpSpeechQuote({ text: 'Hello', model: ILMU_TTS_MODEL })
    expect(ilmu.ok).toBe(true)
    if (!ilmu.ok) return
    expect(ilmu.body.voice).toEqual({ type: 'stock', model: ILMU_TTS_MODEL, voiceId: 'voice_1' })
    const byVoice = prepareMcpSpeechQuote({ text: 'Hello', voiceId: 'voice_1' })
    expect(byVoice.ok).toBe(true)
    if (!byVoice.ok) return
    expect(byVoice.body.voice.model).toBe(ILMU_TTS_MODEL)
    expect(byVoice.body.voice.voiceId).toBe('voice_1')
  })

  it('prices the billable character count with calculateVoiceCreditCost', () => {
    const text = 'a'.repeat(1000)
    const voiceId = getVoiceModel(ILMU_TTS_MODEL)?.voices[0]?.id
    expect(voiceId).toBeTruthy()
    const quote = prepareMcpSpeechQuote({ text, model: ILMU_TTS_MODEL, voiceId })
    const chars = billableCharacters(text)
    const cents = calculateVoiceCreditCost(ILMU_TTS_MODEL, chars)
    expect(cents).toBe(voiceoverCents(chars))
    expect(cents).toBe(5)
    expect(quote).toMatchObject({
      ok: true,
      usageCents: cents,
      usageDollars: '$0.05',
      body: {
        text,
        voice: { type: 'stock', model: ILMU_TTS_MODEL, voiceId },
      },
    })
  })

  it('rejects an empty script, an unknown model or voice, and text over maxCharsFor', () => {
    expect(prepareMcpSpeechQuote({ text: '   ' })).toEqual({ ok: false, message: 'Text is required.' })
    expect(prepareMcpSpeechQuote({ text: 'Hello', model: 'elevenlabs' })).toEqual({
      ok: false,
      message: 'That model is not available.',
    })
    expect(prepareMcpSpeechQuote({ text: 'Hello', voiceId: 'not-a-voice' })).toEqual({
      ok: false,
      message: 'That voice is not available.',
    })
    const limit = maxCharsFor(DASHSCOPE_FLASH_TTS_MODEL)
    const atLimit = prepareMcpSpeechQuote({
      text: 'a'.repeat(limit),
      model: DASHSCOPE_FLASH_TTS_MODEL,
      voiceId: 'Maia',
    })
    expect(atLimit.ok).toBe(true)
    const over = prepareMcpSpeechQuote({
      text: 'a'.repeat(limit + 1),
      model: DASHSCOPE_FLASH_TTS_MODEL,
      voiceId: 'Maia',
    })
    expect(over).toEqual({ ok: false, message: `That script is longer than ${limit} characters.` })
  })

  it('keeps one generationId for one idempotencyKey and mints a new id otherwise', () => {
    const key = randomUUID()
    const first = prepareMcpSpeechQuote({ text: 'Hello', idempotencyKey: key })
    const second = prepareMcpSpeechQuote({ text: 'Hello', idempotencyKey: key })
    const third = prepareMcpSpeechQuote({ text: 'Hello' })
    expect(first.ok && second.ok && third.ok).toBe(true)
    if (!first.ok || !second.ok || !third.ok) return
    expect(first.generationId).toBe(key)
    expect(second.generationId).toBe(key)
    expect(first.body.generationId).toBe(second.body.generationId)
    expect(third.generationId).not.toBe(key)
  })
})

describe('speechStartSchema', () => {
  it('rejects clone-shaped input, instructions, and format knobs', () => {
    const clone: Record<string, unknown> = { text: 'Hello', cloneId: 'clone-1', type: 'clone' }
    const nested: Record<string, unknown> = { text: 'Hello', voice: { type: 'clone', cloneId: 'clone-1' } }
    const knobs: Record<string, unknown> = { text: 'Hello', instructions: 'whisper', format: 'wav' }
    expect(speechStartSchema.safeParse(clone).success).toBe(false)
    expect(speechStartSchema.safeParse(nested).success).toBe(false)
    expect(speechStartSchema.safeParse(knobs).success).toBe(false)
    expect(speechStartSchema.safeParse({ text: 'Hello' }).success).toBe(true)
    expect(speechStartSchema.safeParse({ text: 'Hello', idempotencyKey: 'not-a-uuid' }).success).toBe(false)
  })
})

describe('startSpeech', () => {
  it('returns the quote and does not call the voice route when the price is missing or wrong', async () => {
    const text = 'a'.repeat(1000)
    const voiceId = getVoiceModel(ILMU_TTS_MODEL)?.voices[0]?.id ?? 'voice_1'
    const cents = calculateVoiceCreditCost(ILMU_TTS_MODEL, billableCharacters(text))
    const { schedule, queued } = recordScheduler()
    const missing = await startSpeech(PUBLISHER_ID, { text, model: ILMU_TTS_MODEL, voiceId }, schedule)
    const stale = await startSpeech(PUBLISHER_ID, {
      text,
      model: ILMU_TTS_MODEL,
      voiceId,
      confirmedUsageCents: cents + 1,
    }, schedule)
    expect(cents).toBe(5)
    expect(missing).toEqual({ text: quoteLine(5), error: true })
    expect(stale).toEqual({ text: 'This would use $0.05. Say yes to read it. confirmedUsageCents: 5.', error: true })
    expect(queued).toHaveLength(0)
    expect(runPublisherVoicePost).not.toHaveBeenCalled()
  })

  it('does not start a script that is over maxCharsFor', async () => {
    const limit = maxCharsFor(DASHSCOPE_FLASH_TTS_MODEL)
    const { schedule, queued } = recordScheduler()
    const result = await startSpeech(PUBLISHER_ID, {
      text: 'a'.repeat(limit + 1),
      model: DASHSCOPE_FLASH_TTS_MODEL,
      voiceId: 'Maia',
      confirmedUsageCents: 1,
    }, schedule)
    expect(result.error).toBe(true)
    expect(result.text).toBe(`That script is longer than ${limit} characters.`)
    expect(queued).toHaveLength(0)
    expect(runPublisherVoicePost).not.toHaveBeenCalled()
  })

  it('sends the default voice to the route when the confirmed price matches', async () => {
    const text = 'Hello from the desk'
    const quote = prepareMcpSpeechQuote({ text })
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    const result = await startSpeech(PUBLISHER_ID, {
      text,
      confirmedUsageCents: quote.usageCents,
      idempotencyKey: quote.generationId,
    })
    expect(result.error).toBeUndefined()
    expect(result.text).toBe(`Voice started. This used ${quote.usageDollars}.\n${LINK_NOT_READY}\nid: ${quote.generationId}`)
    expect(result.item).toMatchObject({ id: quote.generationId, type: 'voice', status: 'processing' })
    expect(runPublisherVoicePost).toHaveBeenCalledTimes(1)
    const request = vi.mocked(runPublisherVoicePost).mock.calls[0]?.[0]
    expect(vi.mocked(runPublisherVoicePost).mock.calls[0]?.[1]).toBe(PUBLISHER_ID)
    await expect(request?.json()).resolves.toEqual(quote.body)
  })

  it('charges a long script now and defers only the vendor call', async () => {
    expect(MCP_SPEECH_DEFER_AFTER_CHARS).toBe(280)
    const key = randomUUID()
    const long = 'a'.repeat(MCP_SPEECH_DEFER_AFTER_CHARS + 1)
    const quote = prepareMcpSpeechQuote({
      text: long,
      model: DASHSCOPE_FLASH_TTS_MODEL,
      voiceId: 'Maia',
      idempotencyKey: key,
    })
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    expect(long.length).toBeLessThanOrEqual(maxCharsFor(DASHSCOPE_FLASH_TTS_MODEL))
    const { schedule } = recordScheduler()
    vi.mocked(runPublisherVoicePost).mockResolvedValue(NextResponse.json(
      { generation: { id: key, status: 'pending' }, outcome: 'started' },
      { status: 202 },
    ))
    const result = await startSpeech(PUBLISHER_ID, {
      text: long,
      confirmedUsageCents: quote.usageCents,
      idempotencyKey: key,
    }, schedule)
    expect(runPublisherVoicePost).toHaveBeenCalledTimes(1)
    expect(vi.mocked(runPublisherVoicePost).mock.calls[0]?.[2]).toEqual({ deferSynthesis: schedule })
    const request = vi.mocked(runPublisherVoicePost).mock.calls[0]?.[0]
    await expect(request?.json()).resolves.toEqual({
      text: long,
      voice: { type: 'stock', model: 'qwen3-tts-flash', voiceId: 'Maia' },
      generationId: key,
    })
    expect(result.error).toBeUndefined()
    expect(result.text).toBe(`Voice started. This used ${quote.usageDollars}.\n${LINK_NOT_READY}\nid: ${key}`)
    expect(result.item).toMatchObject({ id: key, type: 'voice', status: 'pending' })
  })

  it.each([
    [402, 'Not enough usage left. This generation needs $0.10.'],
    [429, 'Three voiceovers are already generating. Wait for one to finish.'],
  ])('shows a %i on a long script to the person', async (status, message) => {
    const long = 'c'.repeat(MCP_SPEECH_DEFER_AFTER_CHARS + 1)
    const quote = prepareMcpSpeechQuote({ text: long, voiceId: 'Maia' })
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    const { schedule, queued } = recordScheduler()
    vi.mocked(runPublisherVoicePost).mockResolvedValue(NextResponse.json({ error: message }, { status }))
    const result = await startSpeech(PUBLISHER_ID, { text: long, confirmedUsageCents: quote.usageCents }, schedule)
    expect(result).toEqual({ text: message, error: true })
    expect(queued).toHaveLength(0)
  })

  it('says a retried reading already started and adds no charge', async () => {
    const key = randomUUID()
    const text = 'd'.repeat(MCP_SPEECH_DEFER_AFTER_CHARS + 1)
    const quote = prepareMcpSpeechQuote({ text, voiceId: 'Maia', idempotencyKey: key })
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    vi.mocked(runPublisherVoicePost).mockResolvedValue(NextResponse.json(
      { generation: { id: key, status: 'processing' }, outcome: 'pending', error: 'still being processed' },
      { status: 202 },
    ))
    const result = await startSpeech(PUBLISHER_ID, { text, confirmedUsageCents: quote.usageCents, idempotencyKey: key })
    expect(result.text).toContain('This voice already started. No new charge.')
    expect(result.text).not.toContain('This used')
    expect(result.item).toMatchObject({ id: key, status: 'processing' })
  })

  it('awaits a script at the defer threshold', async () => {
    const text = 'b'.repeat(MCP_SPEECH_DEFER_AFTER_CHARS)
    const quote = prepareMcpSpeechQuote({ text, voiceId: 'Maia' })
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    const { schedule, queued } = recordScheduler()
    const result = await startSpeech(PUBLISHER_ID, {
      text,
      confirmedUsageCents: quote.usageCents,
      idempotencyKey: quote.generationId,
    }, schedule)
    expect(queued).toHaveLength(0)
    expect(runPublisherVoicePost).toHaveBeenCalledTimes(1)
    expect(result.item?.id).toBe(quote.generationId)
  })

  it('calls the route once per start and keeps the generationId stable for one key', async () => {
    const key = randomUUID()
    const text = 'Read this twice'
    const quote = prepareMcpSpeechQuote({ text, idempotencyKey: key })
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    const input = { text, confirmedUsageCents: quote.usageCents, idempotencyKey: key }
    await startSpeech(PUBLISHER_ID, input)
    await startSpeech(PUBLISHER_ID, input)
    expect(runPublisherVoicePost).toHaveBeenCalledTimes(2)
    const bodies = await Promise.all(vi.mocked(runPublisherVoicePost).mock.calls.map(async (call) => {
      return call[0].json() as Promise<{ generationId?: string }>
    }))
    expect(bodies.map((body) => body.generationId)).toEqual([key, key])
  })

  it('includes the file link when the voice route already finished', async () => {
    const text = 'Hello'
    const quote = prepareMcpSpeechQuote({ text })
    expect(quote.ok).toBe(true)
    if (!quote.ok) return
    const audioUrl = 'https://proj.supabase.co/storage/v1/object/sign/ai-voice/file.mp3'
    vi.mocked(runPublisherVoicePost).mockResolvedValue(NextResponse.json({
      generation: { id: quote.generationId, status: 'completed' },
      audioUrl,
      outcome: 'completed',
    }))
    const result = await startSpeech(PUBLISHER_ID, {
      text,
      confirmedUsageCents: quote.usageCents,
      idempotencyKey: quote.generationId,
    })
    expect(result.error).toBeUndefined()
    expect(result.text).toContain(`Voice started. This used ${quote.usageDollars}.`)
    expect(result.text).toContain(audioUrl)
    expect(result.text).toContain(`id: ${quote.generationId}`)
    expect(result.text).not.toContain(LINK_NOT_READY)
    expect(result.item).toMatchObject({ type: 'voice', status: 'completed', id: quote.generationId })
  })
})

const GENERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
