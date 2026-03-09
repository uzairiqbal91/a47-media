import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

/**
 * One-time cleanup: strip large base64 blobs from document metadata.
 * POST /api/rag/documents/cleanup
 */
export async function POST() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const serviceClient = await createServiceClient()
    const { data: docs, error } = await serviceClient
      .from('brand_documents')
      .select('id, metadata')
      .eq('user_id', user.id)

    if (error || !docs) {
      return NextResponse.json({ error: 'Failed to fetch documents' }, { status: 500 })
    }

    let cleaned = 0
    for (const doc of docs) {
      if (!doc.metadata || typeof doc.metadata !== 'object') continue
      const meta = doc.metadata as Record<string, unknown>
      let dirty = false

      if (meta.image_base64) { delete meta.image_base64; dirty = true }
      if (meta.embedded_images) { delete meta.embedded_images; dirty = true }

      if (dirty) {
        await serviceClient
          .from('brand_documents')
          .update({ metadata: meta })
          .eq('id', doc.id)
        cleaned++
      }
    }

    return NextResponse.json({ success: true, cleaned, total: docs.length })
  } catch (err) {
    console.error('[Cleanup] Error:', err)
    return NextResponse.json({ error: 'Cleanup failed' }, { status: 500 })
  }
}
