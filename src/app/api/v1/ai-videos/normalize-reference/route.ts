import { NextRequest, NextResponse } from 'next/server'
import { ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import { normalizeOwnedReferenceVideo } from '@/lib/ai/normalize-reference-video'
import { signClipReceipt } from '@/lib/ai/reference-clip-receipt'
import { createClient } from '@/lib/supabase/server'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const maxDuration = 120

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial

    const body = await request.json().catch(() => null) as { url?: unknown } | null
    if (!body || typeof body.url !== 'string') {
      return NextResponse.json({ error: 'Missing video' }, { status: 400 })
    }
    const storagePath = ownAiVideoStoragePath(body.url, user.id)
    if (!storagePath) return NextResponse.json({ error: 'Video not found' }, { status: 400 })

    const result = await normalizeOwnedReferenceVideo(storagePath)
    // ENG-1334: the measured length, signed, so the Seedance hold can use it instead of the cap.
    const durationSec = result.trustedDurationSec
    const durationReceipt = durationSec == null
      ? null
      : signClipReceipt({ userId: user.id, storagePath: result.storagePath, durationSec })
    return NextResponse.json({
      url: result.url,
      width: result.width,
      height: result.height,
      ...(durationSec != null && durationReceipt && { durationSec, durationReceipt }),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not prepare this video'
    console.error('[Normalize Reference]', error)
    return NextResponse.json({ error: message }, { status: 400 })
  }
}
