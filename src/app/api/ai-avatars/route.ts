import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { ElevenLabsProvider, wavDurationSeconds } from '@/lib/ai/elevenlabs-tts'
import {
  isAvatarStudioEnabled,
  getPresetById,
  calculateAvatarCreditCost,
  MAX_SCRIPT_CHARS,
  AVATAR_MIN_CREDIT_FLOOR,
  MAX_HEYGEN_CONCURRENT,
  MAX_USER_HOURLY_AVATARS,
  AVATAR_RESOLUTION,
  AVATAR_ASPECT_RATIO,
} from '@/lib/ai/ai-avatar-models'
import {
  uploadAudioWav,
  uploadAsset,
  submitAvatarV2,
  submitAvatarIV,
  HeyGenAvatarError,
} from '@/lib/ai/heygen-avatar-provider'
import { refundAvatarCredits } from '@/lib/credits/refund-avatar-credits'

// TTS + HeyGen asset upload + submit happen inline before returning 202.
export const maxDuration = 300

// Must match the RAISE EXCEPTION text in deduct_credits()
const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'

// GET /api/ai-avatars — paginated history for the current user
export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const PAGE_SIZE = 50
  const offset = Math.max(0, parseInt(req.nextUrl.searchParams.get('offset') ?? '0', 10) || 0)

  const { data, count } = await supabase
    .from('ai_avatar_generations')
    .select('*', { count: 'exact' })
    .eq('publisher_id', user.id)
    .order('created_at', { ascending: false })
    .range(offset, offset + PAGE_SIZE - 1)

  const total = count ?? 0
  return NextResponse.json({
    avatars: data ?? [],
    hasMore: offset + PAGE_SIZE < total,
    total,
    maxConcurrent: MAX_HEYGEN_CONCURRENT,
  })
}

// POST /api/ai-avatars — preset-only v1 slice
export async function POST(req: NextRequest) {
  if (!isAvatarStudioEnabled()) {
    return NextResponse.json({ error: 'AI Avatars is temporarily unavailable' }, { status: 503 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: { avatarSource?: string; presetId?: string; portraitUrl?: string; uploadPath?: string; script?: string; voiceSlug?: string; consent?: boolean }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  // ---- validate, fail loud per field ----
  // Avatar source: a curated preset (v2 stock avatar), a generated portrait, or a
  // user-uploaded photo (both image sources render via v3 Avatar IV).
  const avatarSource =
    body.avatarSource === 'generated' ? 'generated'
    : body.avatarSource === 'upload' ? 'upload'
    : 'preset'
  const script = body.script?.trim()
  const voiceSlug = body.voiceSlug?.trim()

  const preset = avatarSource === 'preset' ? getPresetById(body.presetId?.trim() ?? '') : undefined
  const portraitUrl = body.portraitUrl?.trim()
  const uploadPath = body.uploadPath?.trim()
  // Generated portraits live in the PUBLIC ai_avatars bucket (AI faces); uploaded photos
  // live in the PRIVATE ai_avatar_uploads bucket and are referenced by storage path only.
  const generatedPrefix =
    `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_avatars/${user.id}/portraits/`

  if (avatarSource === 'preset') {
    if (!preset) return NextResponse.json({ error: 'Unknown avatar' }, { status: 400 })
  } else if (avatarSource === 'generated') {
    // generated: must be a portrait this user generated (own public bucket folder)
    if (!portraitUrl || !portraitUrl.startsWith(generatedPrefix)) {
      return NextResponse.json({ error: 'Generate an avatar first' }, { status: 400 })
    }
  } else {
    // upload: a path in the private bucket, scoped to this user's folder; consent required
    if (!uploadPath || !uploadPath.startsWith(`${user.id}/`) || uploadPath.includes('..')) {
      return NextResponse.json({ error: 'Upload a photo first' }, { status: 400 })
    }
    if (body.consent !== true) {
      return NextResponse.json({ error: 'Please confirm you have the right to use this photo' }, { status: 400 })
    }
  }
  if (!script) return NextResponse.json({ error: 'A script is required' }, { status: 400 })
  if (script.length > MAX_SCRIPT_CHARS) {
    return NextResponse.json({ error: `Script must be ${MAX_SCRIPT_CHARS} characters or fewer` }, { status: 400 })
  }
  if (!voiceSlug) return NextResponse.json({ error: 'A voice is required' }, { status: 400 })

  const serviceClient = await createServiceClient()

  // ---- pre-flight balance (advisory; the atomic deduct below is authoritative) ----
  const { data: creditRow } = await serviceClient
    .from('credits')
    .select('balance')
    .eq('publisher_id', user.id)
    .maybeSingle()
  if ((creditRow?.balance ?? 0) < AVATAR_MIN_CREDIT_FLOOR) {
    return NextResponse.json({ error: INSUFFICIENT_CREDITS_ERROR }, { status: 402 })
  }

  // ---- per-user hourly cap (before any paid work) ----
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { count: recentCount } = await serviceClient
    .from('ai_avatar_generations')
    .select('id', { count: 'exact', head: true })
    .eq('publisher_id', user.id)
    .gte('created_at', oneHourAgo)
  if ((recentCount ?? 0) >= MAX_USER_HOURLY_AVATARS) {
    return NextResponse.json(
      { error: 'Hourly limit reached. Please try again later.' },
      { status: 429 },
    )
  }

  // ---- reject-when-full: respect HeyGen's global 10-slot ceiling ----
  const { count: activeCount } = await serviceClient
    .from('ai_avatar_generations')
    .select('id', { count: 'exact', head: true })
    .in('status', ['processing', 'downloading'])
  if ((activeCount ?? 0) >= MAX_HEYGEN_CONCURRENT) {
    return NextResponse.json(
      { error: 'Studio busy — all avatar slots are in use. Try again shortly.' },
      { status: 429 },
    )
  }

  // ---- resolve voice (system defaults or caller-owned only) ----
  const { data: voiceRow } = await serviceClient
    .from('video_voices')
    .select('elevenlabs_voice_id')
    .eq('slug', voiceSlug)
    .eq('status', 'active')
    .or(`created_by.is.null,created_by.eq.${user.id}`)
    .maybeSingle()
  if (!voiceRow?.elevenlabs_voice_id) {
    return NextResponse.json({ error: 'Selected voice is unavailable' }, { status: 400 })
  }

  // ---- TTS (cheap; before the credit deduct) ----
  let wav: ArrayBuffer
  try {
    const tts = new ElevenLabsProvider()
    wav = await tts.synthesize(tts.prepareText(script), voiceRow.elevenlabs_voice_id)
  } catch (err) {
    console.error('[ai-avatars] TTS failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Voice synthesis failed. Try a different voice or a shorter script.' }, { status: 502 })
  }
  const audioSec = wavDurationSeconds(wav)
  const credits = calculateAvatarCreditCost(audioSec)

  // ---- insert row first, pre-stamped with the amount we are about to charge ----
  // It carries credits_charged=credits up front (not a later second write) so there is
  // no crash window where a deducted row still reads credits_charged=0 and a refund
  // path then refunds nothing. A row marked 'failed' below is terminal and is never
  // reached by any refund path (DELETE-on-failed just deletes; poll/cron skip terminal
  // rows), so stamping the amount before a *failed* deduct cannot trigger a phantom refund.
  // Card poster: preset thumbnail, the public generated portrait, or null for uploads
  // (the source photo is private and must never be exposed via the history card —
  // HeyGen supplies a thumbnail on completion).
  const poster =
    avatarSource === 'preset' ? preset!.previewUrl
    : avatarSource === 'generated' ? portraitUrl!
    : null
  const { data: inserted, error: insertErr } = await serviceClient
    .from('ai_avatar_generations')
    .insert({
      publisher_id: user.id,
      avatar_source: avatarSource,
      preset_id: avatarSource === 'preset' ? preset!.id : null,
      // generated → public URL; upload → private-bucket path; preset → null
      portrait_url: avatarSource === 'preset' ? null : avatarSource === 'generated' ? portraitUrl : uploadPath,
      // Consent is required (DB CHECK) only for real uploaded photos.
      consent_given_at: avatarSource === 'upload' ? new Date().toISOString() : null,
      voice_slug: voiceSlug,
      script,
      audio_duration_sec: audioSec,
      status: 'pending',
      credits_charged: credits,
      thumbnail_url: poster, // card poster until/unless HeyGen supplies one
    })
    .select('id')
    .single()
  if (insertErr || !inserted) {
    console.error('[ai-avatars] insert failed:', insertErr?.message)
    return NextResponse.json({ error: 'Could not start generation' }, { status: 500 })
  }
  const rowId = inserted.id as string

  // ---- deduct exact credits (atomic, authoritative). dedupe on the row id. ----
  // supabase-js .rpc() does NOT throw on a Postgres RAISE EXCEPTION — it resolves with
  // { error }. A try/catch here would be dead code and let an insufficient-credits
  // (or any RPC) failure fall through to a free HeyGen render. Inspect { error } explicitly.
  const { error: deductErr } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: user.id,
    p_amount: credits,
    p_description: `AI Avatar — ${audioSec}s @ ${AVATAR_RESOLUTION} — ${credits} credits`,
    p_dedupe_id: rowId,
  })
  if (deductErr) {
    const insufficient = deductErr.message?.includes(INSUFFICIENT_CREDITS_ERROR)
    await serviceClient.from('ai_avatar_generations')
      .update({
        status: 'failed',
        error_code: 'provider',
        error_message: insufficient ? 'Insufficient credits' : 'Credit deduction failed',
      })
      .eq('id', rowId)
    if (insufficient) {
      return NextResponse.json({ error: INSUFFICIENT_CREDITS_ERROR, required: credits }, { status: 402 })
    }
    console.error('[ai-avatars] deduct failed:', deductErr.message)
    return NextResponse.json({ error: 'Credit deduction failed' }, { status: 500 })
  }

  // ---- upload audio + submit to HeyGen (any failure → refund + mark failed) ----
  try {
    const audioAssetId = await uploadAudioWav(wav)
    await serviceClient.from('ai_avatar_generations')
      .update({ heygen_audio_asset_id: audioAssetId })
      .eq('id', rowId)

    let videoId: string
    if (avatarSource === 'preset') {
      // Preset = native HeyGen stock avatar via v2 → full-bleed 9:16, no source cropping.
      videoId = await submitAvatarV2({ avatarId: preset!.avatarId, audioAssetId, width: 1080, height: 1920 })
    } else {
      // Generated portrait (public bucket) or user-uploaded photo (private bucket) → Avatar IV (v3).
      let imgBuf: ArrayBuffer
      let contentType: string
      if (avatarSource === 'generated') {
        // Public Supabase URL — defense-in-depth SSRF: assert the host is our project,
        // refuse redirects, bound with a timeout, and forward only an allowlisted type.
        const supabaseHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname
        let imgHost: string
        try {
          imgHost = new URL(portraitUrl!).hostname
        } catch {
          throw new HeyGenAvatarError('Invalid avatar image URL', 'provider')
        }
        if (imgHost !== supabaseHost) {
          throw new HeyGenAvatarError('Avatar image must be a project-hosted upload', 'provider')
        }
        const imgRes = await fetch(portraitUrl!, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
        if (!imgRes.ok) throw new HeyGenAvatarError('Could not fetch the avatar image', 'provider')
        const rawType = (imgRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
        contentType = ['image/jpeg', 'image/png', 'image/webp'].includes(rawType) ? rawType : 'image/png'
        imgBuf = await imgRes.arrayBuffer()
      } else {
        // Uploaded photo: download privately via the service role by path — no public URL,
        // no outbound fetch, no SSRF surface at all.
        const { data: blob, error: dlErr } = await serviceClient.storage
          .from('ai_avatar_uploads')
          .download(uploadPath!)
        if (dlErr || !blob) throw new HeyGenAvatarError('Could not read the uploaded photo', 'provider')
        const rawType = (blob.type || '').toLowerCase()
        contentType = ['image/jpeg', 'image/png', 'image/webp'].includes(rawType) ? rawType : 'image/jpeg'
        imgBuf = await blob.arrayBuffer()
      }
      const imageAssetId = await uploadAsset(imgBuf, contentType)
      await serviceClient.from('ai_avatar_generations')
        .update({ heygen_image_key: imageAssetId })
        .eq('id', rowId)
      videoId = await submitAvatarIV({ imageAssetId, audioAssetId, resolution: AVATAR_RESOLUTION, aspectRatio: AVATAR_ASPECT_RATIO })
    }

    await serviceClient.from('ai_avatar_generations')
      .update({
        status: 'processing',
        external_task_id: videoId,
        processing_started_at: new Date().toISOString(),
      })
      .eq('id', rowId)

    return NextResponse.json({ id: rowId, status: 'processing' }, { status: 202 })
  } catch (err) {
    const code = err instanceof HeyGenAvatarError ? err.code : 'retryable'
    const message = err instanceof Error ? err.message : 'HeyGen submission failed'
    // Refund reason is persisted in credit_transactions.description — use the error
    // category, not the raw upstream message (which can echo the user's script text).
    await refundAvatarCredits(serviceClient, rowId, user.id, credits, `submit failed (${code})`)
    await serviceClient.from('ai_avatar_generations')
      .update({ status: 'failed', error_code: code, error_message: message })
      .eq('id', rowId)

    if (code === 'content_reject') {
      return NextResponse.json(
        { error: 'This avatar photo could not be used. Please pick a clear, front-facing avatar.' },
        { status: 400 },
      )
    }
    if (code === 'retryable') {
      return NextResponse.json({ error: 'Studio busy — try again shortly.' }, { status: 429 })
    }
    console.error('[ai-avatars] submit failed:', message)
    return NextResponse.json({ error: 'Avatar generation failed' }, { status: 502 })
  }
}
