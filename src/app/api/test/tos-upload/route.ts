/**
 * POST /api/test/tos-upload — upload a small test file to TOS to verify connectivity.
 * Auth-gated (requires logged-in user). Returns { url, bucket, key } on success.
 * TEMPORARY — remove before production deployment.
 */

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getTosClient, buildTosPublicUrl, TOS_BUCKET } from '@/lib/storage/tos-client'

export async function POST() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const key = `test/${user.id}-${Date.now()}.txt`
  const testContent = Buffer.from(`TOS test upload at ${new Date().toISOString()}`)

  try {
    const tos = getTosClient()
    await tos.putObject({
      key,
      body: testContent,
      contentType: 'text/plain',
    })

    const url = buildTosPublicUrl(key)

    return NextResponse.json({
      success: true,
      url,
      bucket: TOS_BUCKET,
      key,
    })
  } catch (err) {
    console.error('[tos-test] Upload failed:', err instanceof Error ? err.message : err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'TOS upload failed' },
      { status: 500 }
    )
  }
}
