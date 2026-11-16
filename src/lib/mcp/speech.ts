import { randomUUID } from 'node:crypto'
import { after, NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { runPublisherVoicePost } from '@/app/api/v1/ai-voice/route'
import {
  DASHSCOPE_FLASH_TTS_MODEL,
  ILMU_TTS_MODEL,
  billableCharacters,
  calculateVoiceCreditCost,
  getStockVoice,
  getVoiceModel,
  maxCharsFor,
} from '@/lib/ai/ai-voice-models'
import {
  LINK_NOT_READY,
  generationViewItem,
  withCheckLink,
  type MediaLinkResult,
} from '@/lib/mcp/b2c-media-links'
import { formatUsageDollars } from '@/lib/usage/prices'

/** Stock models this MCP server can read aloud. Clones stay on the studio route. */
const MCP_SPEECH_MODEL_IDS = [ILMU_TTS_MODEL, DASHSCOPE_FLASH_TTS_MODEL] as const

export const MCP_DEFAULT_SPEECH_MODEL = DASHSCOPE_FLASH_TTS_MODEL
export const MCP_DEFAULT_SPEECH_VOICE_ID = 'Maia'

/**
 * Scripts longer than this return before the provider finishes.
 * The voice route may run for minutes; the caller polls get_generation_link.
 */
export const MCP_SPEECH_DEFER_AFTER_CHARS = 280

/** Same generation ids the voice route will store and replay. */
const GENERATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const speechStartSchema = z.strictObject({
  text: z.string(),
  model: z.string().optional(),
  voiceId: z.string().optional(),
  confirmedUsageCents: z.number().optional(),
  idempotencyKey: z.uuid().refine((value) => GENERATION_ID.test(value)).optional(),
})

export type SpeechStartInput = z.infer<typeof speechStartSchema>

export type McpSpeechVoice = {
  model: string
  voiceId: string
  label: string
}

/** Body `runPublisherVoicePost` accepts for a stock reading. */
export type McpSpeechRequestBody = {
  text: string
  voice: { type: 'stock'; model: string; voiceId: string }
  generationId: string
}

export type McpSpeechQuote =
  | {
      ok: true
      usageCents: number
      usageDollars: string
      generationId: string
      body: McpSpeechRequestBody
    }
  | { ok: false; message: string }

export type SpeechScheduler = (work: () => Promise<void>) => void

function requestFor(body: McpSpeechRequestBody): NextRequest {
  return new NextRequest('http://localhost/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

async function readResponse(res: NextResponse): Promise<{ status: number; body: Record<string, unknown> | null }> {
  try {
    const body = await res.json()
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { status: res.status, body: null }
    return { status: res.status, body: body as Record<string, unknown> }
  } catch {
    return { status: res.status, body: null }
  }
}

function errorText(body: Record<string, unknown> | null): string | null {
  const error = body?.error
  return typeof error === 'string' && error.length > 0 ? error : null
}

function failed(text: string): MediaLinkResult {
  return { text, error: true }
}

function resolveStockSelection(
  modelInput: string | undefined,
  voiceInput: string | undefined,
): { modelId: string; voiceId: string } | { message: string } {
  const askedModel = modelInput?.trim() ?? ''
  const askedVoice = voiceInput?.trim() ?? ''
  if (askedModel && !(MCP_SPEECH_MODEL_IDS as readonly string[]).includes(askedModel)) {
    return { message: 'That model is not available.' }
  }
  if (!askedModel && !askedVoice) {
    return { modelId: MCP_DEFAULT_SPEECH_MODEL, voiceId: MCP_DEFAULT_SPEECH_VOICE_ID }
  }
  if (askedModel && !askedVoice) {
    const model = getVoiceModel(askedModel)
    if (!model?.available) return { message: 'That model is not available.' }
    const voiceId = askedModel === MCP_DEFAULT_SPEECH_MODEL
      ? MCP_DEFAULT_SPEECH_VOICE_ID
      : model.voices[0]?.id
    if (!voiceId) return { message: 'That voice is not available.' }
    return { modelId: askedModel, voiceId }
  }
  if (!askedModel && askedVoice) {
    for (const modelId of MCP_SPEECH_MODEL_IDS) {
      const model = getVoiceModel(modelId)
      const voice = getStockVoice(modelId, askedVoice)
      if (voice && model?.available && voice.provider === model.provider) {
        return { modelId, voiceId: voice.id }
      }
    }
    return { message: 'That voice is not available.' }
  }
  return { modelId: askedModel, voiceId: askedVoice }
}

function quoteLine(cents: number): string {
  return `This would use ${formatUsageDollars(cents)}. Say yes to read it. confirmedUsageCents: ${cents}.`
}

function startedText(cents: number, id: string, audioUrl?: string | null): string {
  const usage = `Voice started. This used ${formatUsageDollars(cents)}.`
  if (audioUrl) return `${usage}\n${audioUrl}\nid: ${id}`
  return `${usage}\n${LINK_NOT_READY}\nid: ${id}`
}

function scheduleAfterResponse(work: () => Promise<void>): void {
  after(work)
}

export function listMcpVoices(): { voices: McpSpeechVoice[] } {
  const voices: McpSpeechVoice[] = []
  for (const modelId of MCP_SPEECH_MODEL_IDS) {
    const model = getVoiceModel(modelId)
    if (!model?.available) continue
    for (const voice of model.voices) {
      voices.push({ model: model.id, voiceId: voice.id, label: voice.label })
    }
  }
  return { voices }
}

export function listVoicesText(): string {
  return JSON.stringify(listMcpVoices())
}

export async function listVoices(): Promise<MediaLinkResult> {
  return { text: listVoicesText() }
}

export function prepareMcpSpeechQuote(input: SpeechStartInput): McpSpeechQuote {
  const text = input.text.trim()
  if (!text) return { ok: false, message: 'Text is required.' }

  if (input.idempotencyKey !== undefined && !GENERATION_ID.test(input.idempotencyKey)) {
    return { ok: false, message: 'idempotencyKey must be a uuid.' }
  }

  const picked = resolveStockSelection(input.model, input.voiceId)
  if ('message' in picked) return { ok: false, message: picked.message }
  const { modelId, voiceId } = picked
  const model = getVoiceModel(modelId)
  if (!model?.available) return { ok: false, message: 'That model is not available.' }
  const voice = getStockVoice(model.id, voiceId)
  if (!voice || voice.provider !== model.provider) {
    return { ok: false, message: 'That voice is not available.' }
  }

  const maxChars = maxCharsFor(model.id)
  if (text.length > maxChars) {
    return { ok: false, message: `That script is longer than ${maxChars} characters.` }
  }

  const usageCents = calculateVoiceCreditCost(model.id, billableCharacters(text))
  const generationId = input.idempotencyKey ?? randomUUID()
  const body: McpSpeechRequestBody = {
    text,
    voice: { type: 'stock', model: model.id, voiceId: voice.id },
    generationId,
  }
  return {
    ok: true,
    usageCents,
    usageDollars: formatUsageDollars(usageCents),
    generationId,
    body,
  }
}

function generationFrom(body: Record<string, unknown> | null): { id: string; status: string } | null {
  const generation = body?.generation
  if (!generation || typeof generation !== 'object' || Array.isArray(generation)) return null
  const row = generation as { id?: unknown; status?: unknown }
  if (typeof row.id !== 'string' || row.id.length === 0) return null
  return { id: row.id, status: typeof row.status === 'string' ? row.status : 'processing' }
}

export async function startSpeech(
  publisherId: string,
  input: SpeechStartInput,
  schedule: SpeechScheduler = scheduleAfterResponse,
): Promise<MediaLinkResult> {
  const parsed = speechStartSchema.safeParse(input)
  if (!parsed.success) return failed('That request is not a voice reading.')

  const quote = prepareMcpSpeechQuote(parsed.data)
  if (!quote.ok) return failed(quote.message)
  // ENG-2120: a quote is a normal answer, not a tool error.
  if (parsed.data.confirmedUsageCents !== quote.usageCents) return { text: quoteLine(quote.usageCents) }

  const voiceItem = (id: string, status: string) => generationViewItem({
    id,
    type: 'voice',
    status,
    title: quote.body.text,
  })

  // A long script waits only for the vendor. Checks, the row and the charge answer now, so a 402
  // or 429 reaches the person instead of being dropped in the background (ENG-1983).
  const defer = quote.body.text.length > MCP_SPEECH_DEFER_AFTER_CHARS
  const started = await runPublisherVoicePost(
    requestFor(quote.body),
    publisherId,
    defer ? { deferSynthesis: schedule } : {},
  )
  const { status, body } = await readResponse(started)
  if (status >= 400) return failed(errorText(body) ?? 'The voice did not start.')
  const row = generationFrom(body)
  if (!row || row.status === 'failed') return failed(errorText(body) ?? 'The voice did not start.')
  if (body?.outcome === 'pending') {
    return {
      text: await withCheckLink(`This voice already started. No new charge.\n${LINK_NOT_READY}\nid: ${row.id}`, row.id),
      item: voiceItem(row.id, row.status),
    }
  }

  const completed = row.status === 'completed' || body?.outcome === 'completed'
  const audioUrl = completed && typeof body?.audioUrl === 'string' ? body.audioUrl.trim() : ''
  const text = await withCheckLink(
    startedText(quote.usageCents, row.id, completed && audioUrl ? audioUrl : null),
    row.id,
  )
  return {
    text,
    item: voiceItem(row.id, completed ? 'completed' : row.status),
  }
}
