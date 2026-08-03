/**
 * AI Voice Studio API
 * POST: Generate speech from text (ILMU ilmu-tts-v2), billed per word
 * GET:  Fetch the caller's generation history with fresh signed URLs
 *
 * Plan: docs/plans/2026-08-03-001-feat-ai-voice-studio-plan.md (U4)
 */

// A 10,000-char synthesis runs minutes (ILMU generates ~2.4x realtime).
export const maxDuration = 300

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  AI_VOICE_BUCKET,
  calculateVoiceCreditCost,
  countWords,
  isValidVoiceForModel,
  isValidVoiceModelId,
  maxCharsFor,
} from '@/lib/ai/ai-voice-models'
import { ilmuSynthesize, isIlmuQuotaError } from '@/lib/ai/ilmu-tts'
import { refundVoiceCredits } from '@/lib/credits/refund-voice-credits'
import { reportProviderQuotaExhausted } from '@/lib/ops/report-provider-quota'

// Must match the RAISE EXCEPTION text in deduct_credits()
const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'
const SIGNED_URL_TTL_SECONDS = 3600
const HISTORY_PAGE_SIZE = 50

// MP3 at 128kbps CBR = 16,000 bytes/second (approximation for display only;
// billing never derives from duration).
const MP3_BYTES_PER_SECOND = 16_000

function classifyError(error: unknown): 'quota' | 'timeout' | 'provider' {
  if (isIlmuQuotaError(error)) return 'quota'
  const msg = error instanceof Error ? error.message : String(error)
  if (/timeout|abort/i.test(msg)) return 'timeout'
  return 'provider'
}

export async function POST(request: NextRequest) {
  try { // rpc-trycatch-ok: handler-wide error boundary; the deduct_credits inside checks { error }
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json().catch(() => null)
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    const model = typeof body?.model === 'string' ? body.model : ''
    const voiceId = typeof body?.voiceId === 'string' ? body.voiceId : ''

    // ---- Validation, all BEFORE any spend --------------------------------
    if (!isValidVoiceModelId(model)) {
      return NextResponse.json({ error: `Unknown voice model: ${model}` }, { status: 400 })
    }
    if (!isValidVoiceForModel(model, voiceId)) {
      return NextResponse.json({ error: `Unknown voice for ${model}: ${voiceId}` }, { status: 400 })
    }
    if (!text) {
      return NextResponse.json({ error: 'Text is required' }, { status: 400 })
    }
    const maxChars = maxCharsFor(model)
    if (text.length > maxChars) {
      return NextResponse.json(
        { error: `Text is ${text.length.toLocaleString()} characters — the limit for this model is ${maxChars.toLocaleString()}.` },
        { status: 400 }
      )
    }

    // Billing inputs are computed SERVER-SIDE — a client-supplied count is never trusted.
    const wordCount = countWords(text)
    if (wordCount === 0) {
      return NextResponse.json({ error: 'Text contains no words' }, { status: 400 })
    }
    const creditCost = calculateVoiceCreditCost(model, wordCount)

    const serviceClient = await createServiceClient()

    // ---- Pre-insert the row so its id anchors deduct idempotency ---------
    const { data: row, error: insertError } = await serviceClient
      .from('ai_voice_generations')
      .insert({
        publisher_id: user.id,
        model,
        voice_id: voiceId,
        input_text: text,
        word_count: wordCount,
        char_count: text.length,
        credits_charged: creditCost,
        status: 'pending',
      })
      .select()
      .single()
    if (insertError || !row) {
      console.error('[ai-voice] insert failed:', insertError)
      return NextResponse.json({ error: 'Failed to create generation record. No credits were taken.' }, { status: 500 })
    }

    // ---- Deduct upfront (atomic; dedupe on the row id) --------------------
    const { error: deductError } = await serviceClient.rpc('deduct_credits', {
      p_publisher_id: user.id,
      p_amount: creditCost,
      p_description: `AI Voice — ${wordCount} words (${model}/${voiceId}) — ${creditCost} credits`,
      p_dedupe_id: row.id,
      // related_run_id is FK'd to runs(id); voice generations are not runs.
      p_related_id: null,
    })
    if (deductError) {
      // .rpc() resolves { error } — it does NOT throw. A try/catch alone would
      // proceed as if the deduction succeeded (the PR #216 free-credit trap).
      await serviceClient.from('ai_voice_generations').delete().eq('id', row.id)
      if (deductError.message?.includes(INSUFFICIENT_CREDITS_ERROR)) {
        return NextResponse.json(
          { error: `Insufficient credits. You need ${creditCost} credit${creditCost === 1 ? '' : 's'} for this generation.`, required: creditCost },
          { status: 402 }
        )
      }
      console.error('[ai-voice] deduct_credits failed:', deductError)
      return NextResponse.json({ error: 'Credit deduction failed. No credits were taken.' }, { status: 500 })
    }

    // ---- Charged from here on: every failure path must refund -------------
    try {
      await serviceClient.from('ai_voice_generations')
        .update({ status: 'processing' })
        .eq('id', row.id)

      const audio = await ilmuSynthesize(text, voiceId, 'mp3')

      const storagePath = `${user.id}/${row.id}.mp3`
      const { error: uploadError } = await serviceClient.storage
        .from(AI_VOICE_BUCKET)
        .upload(storagePath, audio, { contentType: 'audio/mpeg', upsert: true })
      if (uploadError) {
        throw new Error(`Storage upload failed: ${uploadError.message}`)
      }

      const durationSec = Math.round((audio.byteLength / MP3_BYTES_PER_SECOND) * 10) / 10
      const { data: completed, error: completeError } = await serviceClient
        .from('ai_voice_generations')
        .update({
          status: 'completed',
          storage_path: storagePath,
          duration_sec: durationSec > 0 ? durationSec : null,
          completed_at: new Date().toISOString(),
        })
        .eq('id', row.id)
        .select()
        .single()
      if (completeError || !completed) {
        throw new Error(`Failed to finalize generation record: ${completeError?.message ?? 'no row'}`)
      }

      const { data: signed } = await serviceClient.storage
        .from(AI_VOICE_BUCKET)
        .createSignedUrl(storagePath, SIGNED_URL_TTL_SECONDS)

      return NextResponse.json({ generation: completed, audioUrl: signed?.signedUrl ?? null })
    } catch (error) {
      const errorCode = classifyError(error)
      const message = error instanceof Error ? error.message : 'Generation failed'
      console.error(`[ai-voice] generation ${row.id} failed (${errorCode}):`, message)

      // An empty prepaid pool fails everyone at once — one deduped ops alert (R18),
      // never one per user; the user-facing message stays generic.
      if (errorCode === 'quota') {
        await reportProviderQuotaExhausted(serviceClient, 'ilmu', message)
      }
      await refundVoiceCredits(serviceClient, row.id, user.id, creditCost, errorCode)
      await serviceClient.from('ai_voice_generations')
        .update({
          status: 'failed',
          error_code: errorCode,
          // Strip internal tags before showing the provider message to the user.
          error_message: message.replace(/\[(non-retryable|ilmu-quota)\]\s*/g, '').slice(0, 500),
        })
        .eq('id', row.id)

      const userMessage = errorCode === 'quota'
        ? 'Voice generation is temporarily unavailable. Your credits have been refunded.'
        : `Generation failed: ${message.replace(/\[(non-retryable|ilmu-quota)\]\s*/g, '').slice(0, 200)}. Your credits have been refunded.`
      return NextResponse.json({ error: userMessage }, { status: 502 })
    }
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
      .select('id, model, voice_id, input_text, word_count, credits_charged, status, storage_path, duration_sec, error_message, created_at, completed_at')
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
        ...r,
        audioUrl: r.storage_path ? urlByPath.get(r.storage_path) ?? null : null,
      })),
    })
  } catch (error) {
    console.error('[ai-voice] unhandled error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
