/**
 * AI Voice Studio API
 * POST: Generate speech from text with a stock or owned cloned voice, billed per input character
 * GET:  Fetch the caller's generation history with fresh signed URLs
 *
 * Plan: historical implementation record in Git (U4)
 */

// A full-length synthesis runs minutes (ILMU generates ~2.4x realtime). The input
// cap is derived from this ceiling in ai-voice-models.ts, and a test asserts the
// number below still matches ROUTE_MAX_DURATION_S there.
export const maxDuration = 300

import { NextRequest, NextResponse } from 'next/server'
import { createHash, randomUUID } from 'node:crypto'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  AI_VOICE_BUCKET,
  AI_VOICE_MAX_OUTPUT_BYTES,
  AI_VOICE_SELECT_COLUMNS,
  DASHSCOPE_FLASH_TTS_MODEL,
  ILMU_TTS_MODEL,
  STUDIO_CLONE_LIMITS,
  SYNTHESIS_BUDGET_MS,
  billableCharacters,
  countWords,
  calculateVoiceCreditCost,
  getStockVoice,
  getVoiceModel,
  maxCharsFor,
} from '@/lib/ai/ai-voice-models'
import { chunkTextForTTS } from '@/lib/ai/audio-utils'
import { isIlmuQuotaError } from '@/lib/ai/ilmu-tts'
import {
  StudioVoiceSynthesisError,
  synthesizeStudioVoice,
  type ResolvedStudioVoice,
} from '@/lib/ai/studio-voice-synthesis'
import type { QwenTTSVoice } from '@/lib/ai/dashscope-tts'
import type { StudioVoiceSelection } from '@/lib/ai/voice-clones'
import { voiceCloneConfigFromStoredRow } from '@/lib/ai/tts-provider'
import { settleFailed, settleMediaJob } from '@/lib/media-job/settle-media-job'
import { formatUsageDollars } from '@/lib/usage/prices'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { reportProviderQuotaExhausted } from '@/lib/ops/report-provider-quota'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { unavailableResponse } from '@/lib/workspace/access-refusals'
import { checkGuestVoice } from '@/lib/workspace/guest-own-account'

// Must match the RAISE EXCEPTION text in deduct_credits()
const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'
const SIGNED_URL_TTL_SECONDS = 3600
const HISTORY_PAGE_SIZE = 50

// MP3 at 128kbps CBR = 16,000 bytes/second (approximation for display only;
// billing never derives from duration).
const MP3_BYTES_PER_SECOND = 16_000

/**
 * Classified on our own bracket TAGS, never on free text.
 *
 * The provider's message is interpolated into some of these errors and the user
 * controls the script the provider may echo, so any word-matching here is a
 * channel they can drive — a 400 whose text merely mentions "timeout" would tell
 * the user to shorten a script that was actually rejected for something else.
 * `ilmu-tts.ts` strips square brackets from all provider text, which is what makes
 * a tag trustworthy.
 */
function classifyError(error: unknown): 'quota' | 'timeout' | 'provider' {
  if (isIlmuQuotaError(error)) return 'quota'
  if (error instanceof StudioVoiceSynthesisError && error.code === 'TIMEOUT') return 'timeout'
  const msg = error instanceof Error ? error.message : String(error)
  if (msg.includes('[ilmu-timeout]') || msg.includes('[dashscope-timeout]')) return 'timeout'
  return 'provider'
}

/**
 * What the USER is told, per failure class.
 *
 * Deliberately fixed strings. The upstream provider's own error text used to be
 * interpolated straight into the 502 body and into `error_message`, which the
 * library renders — so vendor internals, and any text the provider echoed back,
 * reached the browser. Provider adapters log only fixed status/attempt/category
 * metadata, never raw provider text or user input.
 */
const USER_FACING_ERROR: Record<'quota' | 'timeout' | 'provider', string> = {
  quota: 'Voice generation is temporarily unavailable. Please try again shortly.',
  timeout: 'That script took too long to synthesise. Try splitting it into shorter pieces.',
  provider: 'Voice generation failed. Please try again.',
}

const CLONE_UNAVAILABLE_ERROR = 'That cloned voice is unavailable.'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length && actual.every((key, index) => key === expected[index])
}

function parseVoiceSelection(value: unknown): StudioVoiceSelection | null {
  if (!isRecord(value)) return null

  if (value.type === 'stock') {
    if (!hasExactKeys(value, ['type', 'model', 'voiceId'])) return null
    return typeof value.model === 'string' && typeof value.voiceId === 'string'
      ? { type: 'stock', model: value.model, voiceId: value.voiceId }
      : null
  }

  if (value.type === 'clone') {
    if (!hasExactKeys(value, ['type', 'cloneId'])) return null
    return typeof value.cloneId === 'string' && value.cloneId.length > 0
      ? { type: 'clone', cloneId: value.cloneId }
      : null
  }

  return null
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key))
}

interface NormalizedGenerationRequest {
  selection: StudioVoiceSelection
  generationId: string
  legacyWithoutId: boolean
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function normalizeGenerationRequest(body: unknown): NormalizedGenerationRequest | null {
  if (!isRecord(body)) return null

  if ('voice' in body) {
    if (!hasOnlyKeys(body, ['text', 'voice', 'wordCount', 'generationId'])) return null
    const selection = parseVoiceSelection(body.voice)
    if (!selection || !isUuid(body.generationId)) return null
    return { selection, generationId: body.generationId, legacyWithoutId: false }
  }

  if (!hasOnlyKeys(body, ['text', 'model', 'voiceId', 'wordCount', 'generationId'])) return null
  if (typeof body.model !== 'string' || typeof body.voiceId !== 'string') return null
  if (body.generationId !== undefined && !isUuid(body.generationId)) return null
  return {
    selection: { type: 'stock', model: body.model, voiceId: body.voiceId },
    generationId: typeof body.generationId === 'string' ? body.generationId : randomUUID(),
    legacyWithoutId: body.generationId === undefined,
  }
}

/**
 * Who may synthesise with a cloned voice: the person who made it, or anyone who can reach the
 * client workspace that owns it.
 *
 * Note this decides ACCESS only. The charge still lands on the caller (`user.id`) — a teammate
 * previewing a client's voice spends their own credits, which is what the button on the Brand
 * Setup screen tells them.
 */
async function mayUseClone(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  clone: { publisher_id?: string | null; client_workspace_id?: string | null },
  actorUserId: string,
): Promise<boolean | 'unknown'> {
  // ENG-2365: never the voice of a brand this person only reviews (consent was given to that brand).
  const guest = await checkGuestVoice(service, actorUserId, clone)
  if (guest !== 'clear') return guest === 'unknown' ? 'unknown' : false
  if (clone.publisher_id === actorUserId) return true
  if (!clone.client_workspace_id) return false
  const access = await resolveWorkspaceActor(clone.client_workspace_id, actorUserId)
  return access.ok
}

function generationFingerprint(text: string, selection: StudioVoiceSelection) {
  return createHash('sha256')
    .update(JSON.stringify({ text, voice: selection }))
    .digest('hex')
}

function publicGeneration(row: Record<string, unknown>) {
  const result: Record<string, unknown> = {}
  for (const column of AI_VOICE_SELECT_COLUMNS.split(',').map((value) => value.trim())) {
    if (column === 'storage_path') continue
    result[column] = row[column] ?? null
  }
  const storagePath = typeof row.storage_path === 'string' ? row.storage_path.toLowerCase() : ''
  result.audio_format = storagePath.endsWith('.wav') ? 'wav' : storagePath.endsWith('.mp3') ? 'mp3' : null
  return result
}

function cloneInputError(text: string): string | null {
  if (text.length > STUDIO_CLONE_LIMITS.maxInputChars) {
    return `Text is ${text.length.toLocaleString()} characters — the cloned-voice limit is ${STUDIO_CLONE_LIMITS.maxInputChars.toLocaleString()}.`
  }
  if (chunkTextForTTS(text, STUDIO_CLONE_LIMITS.chunkChars).length > STUDIO_CLONE_LIMITS.maxChunks) {
    return 'That cloned-voice script needs too many audio segments. Try shorter paragraphs or sentences.'
  }
  return null
}

function userFacingError(error: unknown, errorCode: 'quota' | 'timeout' | 'provider'): string {
  if (error instanceof StudioVoiceSynthesisError) {
    if (error.code === 'OUTPUT_LIMIT') {
      return 'The generated audio is too large to save. Try a shorter script.'
    }
    if (error.code === 'INPUT_LIMIT' || error.code === 'CHUNK_LIMIT') {
      return 'That cloned-voice script is too long. Try splitting it into shorter pieces.'
    }
  }
  return USER_FACING_ERROR[errorCode]
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const externalDenial = await forbidExternalUser(user.id, 'own_account')
  if (externalDenial) return externalDenial
  return runPublisherVoicePost(request, user.id)
}

/** Shared by the cookie route and Bearer `/api/v1`. `publisherId` is the human who is charged. */
export type VoicePostOptions = {
  /** Runs the vendor call later. Validation, the row insert and the charge still answer now. */
  deferSynthesis?: (work: () => Promise<void>) => void
}

export async function runPublisherVoicePost(request: NextRequest, publisherId: string, options: VoicePostOptions = {}) {
  // Anchored once, at the top of the invocation, because every downstream budget
  // is measured against the platform ceiling — not against when the provider call
  // happened to start.
  const deadlineMs = Date.now() + SYNTHESIS_BUDGET_MS
  try { // rpc-trycatch-ok: handler-wide error boundary; the deduct_credits inside checks { error }

    const body = await request.json().catch(() => null)
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    const normalizedRequest = normalizeGenerationRequest(body)
    const selection = normalizedRequest?.selection ?? null

    // ---- Validation, all BEFORE any spend --------------------------------
    if (!selection) {
      return NextResponse.json({ error: 'Invalid voice selection' }, { status: 400 })
    }
    if (!text) {
      return NextResponse.json({ error: 'Text is required' }, { status: 400 })
    }

    if (selection.type === 'stock') {
      const stockVoice = getStockVoice(selection.model, selection.voiceId)
      const modelConfig = getVoiceModel(selection.model)
      if (!stockVoice || !modelConfig || !modelConfig.available || stockVoice.provider !== modelConfig.provider) {
        return NextResponse.json({ error: 'Unknown voice selection' }, { status: 400 })
      }
      const maxChars = maxCharsFor(selection.model)
      if (text.length > maxChars) {
        return NextResponse.json(
          { error: `Text is ${text.length.toLocaleString()} characters — the limit for this model is ${maxChars.toLocaleString()}.` },
          { status: 400 }
        )
      }
    } else {
      const inputError = cloneInputError(text)
      if (inputError) return NextResponse.json({ error: inputError }, { status: 400 })
    }

    const serviceClient = await createServiceClient()
    const generationId = normalizedRequest!.generationId
    const requestFingerprint = generationFingerprint(text, selection)

    const loadExistingGeneration = async () => serviceClient
      .from('ai_voice_generations')
      .select(`publisher_id, request_fingerprint, ${AI_VOICE_SELECT_COLUMNS}`)
      .eq('id', generationId)
      .maybeSingle()

    const respondToExistingGeneration = async (existingValue: unknown): Promise<NextResponse | null> => {
      if (!isRecord(existingValue)) return null
      if (existingValue.publisher_id !== publisherId) {
        return NextResponse.json({ error: 'That generation ID is already in use.' }, { status: 409 })
      }
      if (existingValue.request_fingerprint !== requestFingerprint) {
        return NextResponse.json(
          { error: 'That generation ID belongs to a different request.' },
          { status: 409 },
        )
      }

      const generation = publicGeneration(existingValue)
      if (existingValue.status === 'pending' || existingValue.status === 'processing') {
        return NextResponse.json({
          error: 'This generation is still being processed. Its outcome is unconfirmed; retry with the same generation ID or refresh.',
          generation,
          outcome: 'pending',
        }, { status: 202 })
      }
      if (existingValue.status === 'failed') {
        return NextResponse.json({
          error: 'This generation has already finished unsuccessfully. Start a new attempt.',
          generation,
          outcome: 'failed',
        }, { status: 409 })
      }
      if (existingValue.status === 'completed') {
        let audioUrl: string | null = null
        const storagePath = typeof existingValue.storage_path === 'string'
          && existingValue.storage_path.startsWith(`${publisherId}/`)
          ? existingValue.storage_path
          : null
        if (storagePath) {
          try {
            const { data: signed } = await serviceClient.storage
              .from(AI_VOICE_BUCKET)
              .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS)
            audioUrl = signed?.signedUrl ?? null
          } catch {
            // A completed retry remains successful even when URL minting is transiently unavailable.
          }
        }
        return NextResponse.json({ generation, audioUrl, outcome: 'completed' })
      }
      return NextResponse.json({ error: 'That generation ID is already in use.' }, { status: 409 })
    }

    // Browser-owned IDs are looked up before clone resolution or spend. A retry
    // therefore returns the original lifecycle without another debit/provider call.
    if (!normalizedRequest!.legacyWithoutId) {
      const { data: existing, error: existingError } = await loadExistingGeneration()
      if (existingError) {
        console.error('[ai-voice] generation id lookup failed')
        return NextResponse.json({ error: 'Could not verify that generation ID.' }, { status: 500 })
      }
      const existingResponse = await respondToExistingGeneration(existing)
      if (existingResponse) return existingResponse
    }

    let resolvedVoice: ResolvedStudioVoice
    let model: string
    let voiceId: string
    let voiceLabel: string
    // Clones retain their established ILMU-published price, independent of the
    // DashScope model used to render their audio. Stock selections replace this
    // with their registry model below.
    let billingModel = ILMU_TTS_MODEL

    if (selection.type === 'stock') {
      const stockVoice = getStockVoice(selection.model, selection.voiceId)
      const modelConfig = getVoiceModel(selection.model)
      if (!stockVoice || !modelConfig || !modelConfig.available || stockVoice.provider !== modelConfig.provider) {
        return NextResponse.json({ error: 'Unknown voice selection' }, { status: 400 })
      }
      if (stockVoice.provider === 'ilmu') {
        resolvedVoice = { type: 'stock', voiceId: stockVoice.id }
      } else if (modelConfig.id === DASHSCOPE_FLASH_TTS_MODEL) {
        resolvedVoice = {
          type: 'dashscope',
          voiceId: stockVoice.id as QwenTTSVoice,
          model: DASHSCOPE_FLASH_TTS_MODEL,
        }
      } else {
        return NextResponse.json({ error: 'Unknown voice selection' }, { status: 400 })
      }
      model = modelConfig.id
      billingModel = modelConfig.id
      voiceId = stockVoice.id
      voiceLabel = stockVoice.label
    } else {
      // ENG-481 PR 2 — a clone now has two possible owners. `publisher_id` is whoever recorded and
      // paid for it; `client_workspace_id` is the CLIENT whose voice it is. Brand Setup lets any
      // teammate hear a client's voice read a line, so the fence cannot be the creator alone —
      // otherwise the voice Ken recorded is unplayable by everyone else on the account. The
      // lifecycle arms stay in the query; ownership is decided below, so a caller-supplied id
      // never joins a PostgREST filter string.
      const { data: clone, error: cloneError } = await serviceClient
        .from('cloned_voices')
        .select('id, name, publisher_id, client_workspace_id, dashscope_voice_id, dashscope_model, provider_adapter')
        .eq('id', selection.cloneId)
        .eq('status', 'ready')
        .not('dashscope_voice_id', 'is', null)
        .maybeSingle()
      const cloneVoice = voiceCloneConfigFromStoredRow(clone)
      const mayUse = !cloneError && clone && cloneVoice ? await mayUseClone(serviceClient, clone, publisherId) : false
      if (mayUse === 'unknown') return unavailableResponse()
      if (!clone || !cloneVoice || !mayUse) {
        if (cloneError) console.error('[ai-voice] clone lookup failed')
        // Same 404 whether it is missing or not theirs: distinguishing them confirms an id exists.
        return NextResponse.json({ error: CLONE_UNAVAILABLE_ERROR }, { status: 404 })
      }
      resolvedVoice = cloneVoice
      model = cloneVoice.model
      voiceId = clone.id
      voiceLabel = clone.name
    }

    // Billing inputs are computed SERVER-SIDE — a client-supplied count is never trusted.
    // DashScope meters input characters, including scripts without whitespace, so the
    // direct character measure has no CJK/spaceless bypass.
    const charCount = billableCharacters(text)
    if (charCount === 0) {
      return NextResponse.json({ error: 'Text contains no billable characters' }, { status: 400 })
    }
    const wordCount = countWords(text)
    const creditCost = calculateVoiceCreditCost(billingModel, charCount)

    // ---- Pre-insert the row so its id anchors deduct idempotency ---------
    const { data: row, error: insertError } = await serviceClient
      .from('ai_voice_generations')
      .insert({
        id: generationId,
        publisher_id: publisherId,
        model,
        voice_id: voiceId,
        voice_label: voiceLabel,
        input_text: text,
        word_count: wordCount,
        char_count: charCount,
        credits_charged: creditCost,
        request_fingerprint: requestFingerprint,
        status: 'pending',
      })
      .select()
      .single()
    if (insertError || !row) {
      if (insertError?.code === 'P0001' && insertError.message === 'Voice concurrency limit reached') {
        return NextResponse.json({ error: 'Three voiceovers are already generating. Wait for one to finish.' }, { status: 429 })
      }
      if (insertError && isRecord(insertError) && insertError.code === '23505') {
        const { data: raced, error: racedError } = await loadExistingGeneration()
        if (!racedError) {
          const racedResponse = await respondToExistingGeneration(raced)
          if (racedResponse) return racedResponse
        }
      }
      console.error('[ai-voice] insert failed:', insertError)
      return NextResponse.json({ error: 'Failed to create generation record. No usage was taken.' }, { status: 500 })
    }

    // ---- Deduct upfront (atomic; dedupe on the row id) --------------------
    const { data: deductResult, error: deductError } = await serviceClient.rpc('deduct_credits', {
      p_publisher_id: publisherId,
      p_amount: creditCost,
      p_description: `AI Voice — ${charCount} characters (${model}/${voiceId}) — ${creditCost} cents`,
      p_dedupe_id: row.id,
      // related_run_id is FK'd to runs(id); voice generations are not runs.
      p_related_id: null,
    })
    if (deductError) {
      // .rpc() resolves { error } — it does NOT throw. A try/catch alone would
      // proceed as if the deduction succeeded (the PR #216 free-credit trap).
      //
      // Insufficient credits is the one DETERMINATE failure: the function raised
      // before writing anything, so nothing was charged and the placeholder row can
      // safely go.
      if (deductError.message?.includes(INSUFFICIENT_CREDITS_ERROR)) {
        const { error: cleanupError } = await serviceClient.from('ai_voice_generations').delete().eq('id', row.id)
        if (cleanupError) {
          console.error(`[ai-voice] failed to remove pending row ${row.id} after a 402:`, cleanupError)
        }
        return NextResponse.json(
          { error: `Not enough usage left. This generation needs ${formatUsageDollars(creditCost)}.`, required: creditCost },
          { status: 402 }
        )
      }

      /**
       * Any OTHER error is INDETERMINATE, and the row must survive it.
       *
       * `deduct_credits` can commit in Postgres and still hand back an error if the
       * response is lost in transit. Deleting the row then destroys the only handle
       * on that charge — `p_dedupe_id` is this row's id, and it is what
       * `credit_transactions.dedupe_id` recorded. Keeping the row failed-but-present
       * leaves the charge traceable and lets the stranded-row sweep reconcile it.
       * The message no longer promises nothing was taken, because we cannot know.
       */
      console.error('[ai-voice] deduct_credits failed (indeterminate):', deductError)
      const { error: markError } = await serviceClient.from('ai_voice_generations')
        .update({
          status: 'failed',
          error_code: 'validation',
          error_message: 'Could not start the generation.',
        })
        .eq('id', row.id)
      if (markError) {
        console.error(`[ai-voice] failed to mark ${row.id} failed after an indeterminate deduct:`, markError)
      }
      /**
       * A human reconciles this one — deliberately NOT an automatic refund.
       *
       * We cannot tell "the charge never happened" from "the charge committed and
       * the reply was lost", and the two need opposite actions. Refunding blindly
       * would mint credits for every failure that never charged; leaving it silent
       * would keep a real charge. So the row stays `failed` (out of the sweep's
       * reach, which would otherwise refund it blindly) and an alert carries the
       * generation id — which IS the `p_dedupe_id`, so `credit_transactions.dedupe_id`
       * answers definitively whether the charge landed.
       */
      await reportRefundFailure(serviceClient, {
        dedupeKey: row.id,
        message: `AI Voice deduct returned an error that may still have committed — reconcile credit_transactions.dedupe_id = ${row.id}`,
        context: { table: 'ai_voice_generations', publisherId: publisherId, amount: creditCost, error: deductError.message },
      })
      return NextResponse.json(
        { error: 'Could not start the generation. If any usage was taken, our team has been notified to return it.' },
        { status: 500 }
      )
    }

    // This row was just inserted, so a generic ledger replay sentinel cannot be
    // proof that this generation paid. Refuse provider capacity rather than turn
    // an unrelated historical debit with the same UUID into a free synthesis.
    if (deductResult === -1) {
      const { error: markError } = await serviceClient.from('ai_voice_generations')
        .update({
          status: 'failed',
          error_code: 'validation',
          error_message: 'Could not safely start the generation.',
        })
        .eq('id', row.id)
      if (markError) console.error(`[ai-voice] failed to quarantine debit collision for ${row.id}`)
      await reportRefundFailure(serviceClient, {
        dedupeKey: row.id,
        message: `AI Voice new generation received an unrelated debit replay sentinel for ${row.id}`,
        context: { table: 'ai_voice_generations', publisherId: publisherId, amount: creditCost },
      })
      return NextResponse.json(
        { error: 'That generation ID could not be used safely. Start a new attempt.' },
        { status: 409 },
      )
    }

    // ---- Charged from here on: every failure path must refund -------------
    const finish = async (): Promise<NextResponse> => {
      // Tracked so a failure AFTER the object landed can remove it. Without this a
      // failed finalize leaves a paid-for orphan in a private bucket that no row
      // points at, so nothing can ever find or clean it.
      let uploadedPath: string | null = null
      /**
       * ENG-1644 — the answer for a reading someone cancelled, or null when it was not cancelled.
       * The cancel returns the usage only for a reading that never started; one stopped while it was
       * being made is left to this request's failure path, so it is refunded HERE (`settleFailed`
       * is idempotent per generation). "Returned" is said only when the row records it.
       */
      const readRow = async () => (await serviceClient.from('ai_voice_generations')
        .select('status, credits_refunded')
        .eq('id', row.id)
        .maybeSingle()).data as { status?: string | null; credits_refunded?: boolean | null } | null
      /**
       * ENG-2487 — what the finalize write set, once it was sent. If its reply is lost but the write
       * landed, the row reads `completed`: that reading is delivered, so the catch answers it as one.
       */
      let finalizePatch: Record<string, unknown> | null = null
      /** A failed signed URL never undoes a finished reading: the library re-signs it on the next load. */
      const signFor = async (storagePath: string): Promise<string | null> => {
        try {
          const { data: signed } = await serviceClient.storage
            .from(AI_VOICE_BUCKET)
            .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS)
          return signed?.signedUrl ?? null
        } catch (signError) {
          console.error(`[ai-voice] signed URL mint failed for ${storagePath}:`, signError)
          return null
        }
      }
      const cancelledAnswer = async (): Promise<NextResponse | null> => {
        const current = await readRow()
        if (current?.status !== 'cancelled') return null
        const refunded = current.credits_refunded === true
          || await settleFailed('voice')(serviceClient, row.id, publisherId, row.credits_charged ?? creditCost, 'cancelled while being made')
          || (await readRow())?.credits_refunded === true
        return NextResponse.json({
          error: refunded
            ? 'This reading was cancelled. The usage was returned.'
            : 'This reading was cancelled. We could not return your usage automatically — our team has been notified.',
          refunded,
        })
      }
      try {
        const { data: claimed, error: processingError } = await serviceClient.from('ai_voice_generations')
          .update({ status: 'processing' })
          .eq('id', row.id)
          .eq('status', 'pending')
          .select('id')
          .maybeSingle()
        if (processingError) {
          console.error(`[ai-voice] failed to mark ${row.id} processing:`, processingError)
          throw new Error('Could not start the reading.')
        }
        if (!claimed) {
          const cancelled = await cancelledAnswer()
          if (cancelled) return cancelled
          throw new Error('Could not start the reading.')
        }

        // The provider gets the remaining budget, not a fresh per-attempt timeout.
        const synthesis = await synthesizeStudioVoice(text, resolvedVoice, deadlineMs)
        if (synthesis.audio.byteLength > AI_VOICE_MAX_OUTPUT_BYTES) {
          throw new StudioVoiceSynthesisError('OUTPUT_LIMIT')
        }

        const storagePath = `${publisherId}/${row.id}.${synthesis.extension}`
        const { error: uploadError } = await serviceClient.storage
          .from(AI_VOICE_BUCKET)
          .upload(storagePath, synthesis.audio, { contentType: synthesis.contentType, upsert: true })
        if (uploadError) {
          throw new Error(`Storage upload failed: ${uploadError.message}`)
        }
        uploadedPath = storagePath

        const durationSec = synthesis.durationSec
          ?? Math.round((synthesis.audio.byteLength / MP3_BYTES_PER_SECOND) * 10) / 10
        finalizePatch = {
          status: 'completed',
          storage_path: storagePath,
          duration_sec: durationSec > 0 ? durationSec : null,
          completed_at: new Date().toISOString(),
        }
        const { data: completed, error: completeError } = await serviceClient
          .from('ai_voice_generations')
          .update(finalizePatch)
          .eq('id', row.id)
          // CAS, mirroring the cron's mark-failed: never overwrite a terminal status
          // another writer already set. Without it a sweep that just failed-and-
          // refunded this row would be overwritten back to `completed`, delivering the
          // audio AND keeping the refund.
          .in('status', ['pending', 'processing'])
          // Same narrowed column list GET uses — a bare .select() returned every
          // column, so the two endpoints described the same resource differently.
          .select(AI_VOICE_SELECT_COLUMNS)
          .single()
        if (completeError || !completed) {
          throw new Error(`Failed to finalize generation record: ${completeError?.message ?? 'no row'}`)
        }

        /**
         * A failed signed URL must NOT undo a finished generation.
         *
         * supabase-storage-js re-throws anything that is not a StorageError, so an
         * unwrapped throw here would land in the catch below — which removes the
         * object, flips the completed row to failed and refunds. The audio exists and
         * is paid for; the worst honest outcome is a row the library re-signs on the
         * next load.
         */
        return NextResponse.json({ generation: publicGeneration(completed as Record<string, unknown>), audioUrl: await signFor(storagePath) })
      } catch (error) {
        // ENG-2487 — the finalize landed and only its reply was lost: the reading is delivered. Keep
        // the audio and the charge, and answer it as finished (never delete it, never refund it).
        if (finalizePatch && uploadedPath && (await readRow())?.status === 'completed') {
          console.error(`[ai-voice] finalize reply lost for ${row.id}, but the row reads completed: delivered`)
          return NextResponse.json({
            generation: publicGeneration({ ...(row as Record<string, unknown>), ...finalizePatch }),
            audioUrl: await signFor(uploadedPath),
          })
        }
        const errorCode = classifyError(error)
        const safeError = userFacingError(error, errorCode)
        if (error instanceof StudioVoiceSynthesisError && error.code === 'INVALID_AUDIO') {
          console.error(`[ai-voice] generation ${row.id} failed (${errorCode})`, {
            stage: 'audio-validation', status: null, code: error.code, requestId: null,
          })
        } else if (error instanceof StudioVoiceSynthesisError && error.diagnostic) {
          console.error(`[ai-voice] generation ${row.id} failed (${errorCode})`, error.diagnostic)
        } else if (selection.type === 'clone' && errorCode === 'provider') {
          // The adapter received no structured DashScope response (for example a
          // DNS/TLS connection failure). Keep the terminal trace useful without
          // emitting the raw error, which may echo script text or a provider voice ID.
          console.error(`[ai-voice] generation ${row.id} failed (${errorCode})`, {
            stage: 'transport', status: null, code: null, requestId: null,
          })
        } else {
          console.error(`[ai-voice] generation ${row.id} failed (${errorCode})`)
        }

        // The object outlived the row's usefulness — drop it before we mark the row
        // failed, so a paid-for orphan is not left behind in a private bucket.
        if (uploadedPath) {
          const { error: orphanError } = await serviceClient.storage.from(AI_VOICE_BUCKET).remove([uploadedPath])
          if (orphanError) {
            console.error(`[ai-voice] failed to remove orphaned object ${uploadedPath}:`, orphanError)
          }
        }

        // An empty prepaid pool fails everyone at once — one deduped ops alert (R18),
        // never one per user; the user-facing message stays generic.
        if (errorCode === 'quota') {
          await reportProviderQuotaExhausted(serviceClient, 'ilmu', safeError)
        }

        // The RETURN VALUE is load-bearing. The settle answers `refunded` only when this call
        // gave the usage back; `refundVoiceCredits` under it resolves false for a
        // failed RPC, a missing credits row, the 100,000-credit balance ceiling, and
        // for the "already refunded" sentinel a concurrent DELETE produces. Telling
        // the user their credits came back in any of those cases is the one lie this
        // path must never tell — they have no other way to find out.
        // The amount is read back from the ROW, never recomputed: `refund-voice-credits`
        // states that invariant because the per-model rate is config-driven and can
        // drift between the charge and the refund.
        const cancelled = await cancelledAnswer()
        if (cancelled) return cancelled

        // ENG-2487 — settled, not refunded blindly: a row that reads `completed` is a delivered
        // reading, so it is escalated, never refunded. "Returned" is said when this call returned
        // it, or the row records an earlier refund (the stranded sweep's, which answers -1 here).
        const settled = await settleMediaJob(
          serviceClient,
          'voice',
          { id: row.id, publisherId, amount: row.credits_charged ?? creditCost },
          { kind: 'failed', reason: errorCode },
        )
        const refunded = settled === 'refunded'
          || (settled === 'not_refunded' && (await readRow())?.credits_refunded === true)

        const refundNote = refunded
          ? 'Your usage has been returned.'
          : 'We could not return your usage automatically — our team has been notified.'

        const { error: failedWriteError } = await serviceClient.from('ai_voice_generations')
          .update({
            status: 'failed',
            error_code: errorCode,
            // The FAILURE REASON only — no refund verdict. `credits_refunded` is the
            // single renderer of refund state (VoiceHistoryList reads that column), and
            // freezing a verdict here would both duplicate that sentence in the UI and
            // keep asserting "not refunded" forever after an operator remediates.
            error_message: safeError.slice(0, 500),
          })
          .eq('id', row.id)
          .in('status', ['pending', 'processing'])
        if (failedWriteError) {
          // Loud: the row is now charged-and-refunded (or charged-and-not) while
          // still reading as in-flight, which is exactly what the stranded-row sweep
          // has to clean up later.
          console.error(`[ai-voice] failed to mark ${row.id} failed:`, failedWriteError)
        }

        return NextResponse.json(
          { error: `${safeError} ${refundNote}`, refunded },
          { status: 502 }
        )
      }
    }

    // ENG-1983: the checks, the row and the charge above already answered synchronously; only the
    // vendor call waits. A long MCP reading returns here so a 402 or 429 still reached the caller.
    if (options.deferSynthesis) {
      options.deferSynthesis(async () => {
        try {
          await finish()
        } catch {
          console.error(`[ai-voice] deferred reading ${row.id} failed outside its own error path`)
        }
      })
      return NextResponse.json({ generation: publicGeneration(row as Record<string, unknown>), outcome: 'started' }, { status: 202 })
    }
    return await finish()
  } catch (error) {
    console.error('[ai-voice] unhandled error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // User-scoped client: RLS confines the read to the caller's own rows.
    const { data: rows, error } = await supabase
      .from('ai_voice_generations')
      .select(AI_VOICE_SELECT_COLUMNS)
      // Belt-and-braces alongside RLS, matching the ai-avatars read path: the
      // filter is what keeps this correct if the policy is ever loosened.
      .eq('publisher_id', user.id)
      .order('created_at', { ascending: false })
      .limit(HISTORY_PAGE_SIZE)
    if (error) {
      console.error('[ai-voice] history query failed:', error)
      return NextResponse.json({ error: 'Failed to load history' }, { status: 500 })
    }

    // Signed URLs come from the service client — the bucket is private.
    const serviceClient = await createServiceClient()
    const paths = (rows ?? []).filter((r) => r.storage_path).map((r) => r.storage_path as string)
    const urlByPath = new Map<string, string>()
    if (paths.length > 0) {
      const { data: signed } = await serviceClient.storage
        .from(AI_VOICE_BUCKET)
        .createSignedUrls(paths, SIGNED_URL_TTL_SECONDS)
      for (const s of signed ?? []) {
        if (s.path && s.signedUrl) urlByPath.set(s.path, s.signedUrl)
      }
    }

    return NextResponse.json({
      generations: (rows ?? []).map((r) => ({
        ...publicGeneration(r as Record<string, unknown>),
        audioUrl: r.storage_path ? urlByPath.get(r.storage_path) ?? null : null,
      })),
    })
  } catch (error) {
    console.error('[ai-voice] unhandled error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
