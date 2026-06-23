import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { generateGptImage2 } from '@/lib/ai/gpt-image'
import {
  isAvatarStudioEnabled,
  buildPortraitPrompt,
  MAX_PORTRAIT_PROMPT_CHARS,
  AVATAR_PORTRAIT_CREDITS,
  isValidFraming,
  isValidLighting,
  filterValidProps,
} from '@/lib/ai/ai-avatar-models'

// GPT Image 2 can be slow.
export const maxDuration = 300

const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

// POST /api/ai-avatars/generate-portrait — text prompt → 9:16 portrait (GPT Image 2)
export async function POST(req: NextRequest) {
  if (!isAvatarStudioEnabled()) {
    return NextResponse.json({ error: 'AI Avatars is temporarily unavailable' }, { status: 503 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: { prompt?: string; framing?: string; lighting?: string; props?: string[] }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }) }

  const prompt = body.prompt?.trim()
  if (!prompt) return NextResponse.json({ error: 'Describe the avatar you want' }, { status: 400 })
  if (prompt.length > MAX_PORTRAIT_PROMPT_CHARS) {
    return NextResponse.json({ error: `Description must be ${MAX_PORTRAIT_PROMPT_CHARS} characters or fewer` }, { status: 400 })
  }

  // Validate scene controls (ignore anything not in the allowlists)
  const scene = {
    framing: isValidFraming(body.framing) ? body.framing : undefined,
    lighting: isValidLighting(body.lighting) ? body.lighting : undefined,
    props: filterValidProps(Array.isArray(body.props) ? body.props : []),
  }

  const serviceClient = await createServiceClient()

  // Pre-flight balance (advisory; the deduct after generation is authoritative)
  const { data: creditRow } = await serviceClient
    .from('credits').select('balance').eq('publisher_id', user.id).maybeSingle()
  if ((creditRow?.balance ?? 0) < AVATAR_PORTRAIT_CREDITS) {
    return NextResponse.json({ error: INSUFFICIENT_CREDITS_ERROR }, { status: 402 })
  }

  // Generate the 9:16 portrait
  let image: { buffer: Buffer; contentType: string }
  try {
    image = await generateGptImage2(buildPortraitPrompt(prompt, scene), 'high', '9:16')
  } catch (err) {
    console.error('[ai-avatars] portrait generation failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Could not generate the avatar. Try a different description.' }, { status: 502 })
  }

  // Store to the ai_avatars bucket BEFORE charging. Upload-then-deduct means a storage
  // failure never charges the user (we eat the rare GPT cost), and a failed deduct below
  // leaves only an orphaned portrait that the GC cron reclaims within 24h — no lost credits.
  const ext = EXT[image.contentType] ?? 'png'
  const path = `${user.id}/portraits/${Date.now()}.${ext}`
  const { error: upErr } = await serviceClient.storage
    .from('ai_avatars')
    .upload(path, image.buffer, { contentType: image.contentType, upsert: false })
  if (upErr) {
    console.error('[ai-avatars] portrait upload failed:', upErr.message)
    return NextResponse.json({ error: 'Could not save the generated avatar' }, { status: 500 })
  }

  // Charge for the generation. supabase-js .rpc() resolves with { error } on a Postgres
  // RAISE EXCEPTION (it does not throw), so inspect { error } explicitly — a try/catch
  // would be dead code and hand out free portraits on the insufficient-credits path.
  const { error: deductErr } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: user.id,
    p_amount: AVATAR_PORTRAIT_CREDITS,
    p_description: `AI Avatar portrait (GPT Image 2) — ${AVATAR_PORTRAIT_CREDITS} credits`,
    p_dedupe_id: randomUUID(),
  })
  if (deductErr) {
    if (deductErr.message?.includes(INSUFFICIENT_CREDITS_ERROR)) {
      return NextResponse.json({ error: INSUFFICIENT_CREDITS_ERROR }, { status: 402 })
    }
    console.error('[ai-avatars] portrait deduct failed:', deductErr.message)
    return NextResponse.json({ error: 'Credit deduction failed' }, { status: 500 })
  }

  const { data: pub } = serviceClient.storage.from('ai_avatars').getPublicUrl(path)
  return NextResponse.json({ portraitUrl: pub.publicUrl })
}
