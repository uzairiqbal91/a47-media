import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/**
 * One-time: strip base64 blobs from old document metadata rows.
 * Sets a flag so it only runs once per user.
 */
async function cleanupLegacyBlobs(userId: string) {
  try {
    const serviceClient = await createServiceClient()
    const { data: docs } = await serviceClient
      .from('brand_documents')
      .select('id, metadata')
      .eq('user_id', userId)

    if (!docs) return
    for (const doc of docs) {
      if (!doc.metadata || typeof doc.metadata !== 'object') continue
      const meta = doc.metadata as Record<string, unknown>
      let dirty = false
      if (meta.image_base64) { delete meta.image_base64; dirty = true }
      if (meta.embedded_images) { delete meta.embedded_images; dirty = true }
      if (dirty) {
        meta._blobs_cleaned = true
        await serviceClient
          .from('brand_documents')
          .update({ metadata: meta })
          .eq('id', doc.id)
      }
    }
  } catch (e) {
    console.error('[Documents] Blob cleanup error:', e)
  }
}

/**
 * List user's brand documents
 * GET /api/rag/documents
 */
export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Quick check: if any doc still has blobs, clean them first (one-time migration)
    const { data: blobCheck } = await supabase
      .from('brand_documents')
      .select('id')
      .eq('user_id', user.id)
      .not('metadata->image_base64', 'is', null)
      .limit(1)
    if (blobCheck && blobCheck.length > 0) {
      await cleanupLegacyBlobs(user.id)
    }

    const { data: documents, error } = await supabase
      .from('brand_documents')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Fetch documents error:', error)
      return NextResponse.json(
        { error: 'Failed to fetch documents' },
        { status: 500 }
      )
    }

    // Strip large blobs from metadata to keep response small and fast
    const cleanDocuments = (documents || []).map(doc => {
      if (doc.metadata && typeof doc.metadata === 'object') {
        const meta = { ...doc.metadata } as Record<string, unknown>
        // Remove large base64 blobs
        delete meta.image_base64
        delete meta.embedded_images
        // Keep document_analysis but strip text_content (can be huge)
        if (meta.document_analysis && typeof meta.document_analysis === 'object') {
          const analysis = { ...(meta.document_analysis as Record<string, unknown>) }
          delete analysis.text_content
          meta.document_analysis = analysis
        }
        // Clean extraction metadata
        if (meta.extraction && typeof meta.extraction === 'object') {
          const extraction = { ...(meta.extraction as Record<string, unknown>) }
          delete extraction.embedded_images
          delete extraction.image_base64
          meta.extraction = extraction
        }
        return { ...doc, metadata: meta }
      }
      return doc
    })

    return NextResponse.json({ success: true, documents: cleanDocuments })
  } catch (error) {
    console.error('Documents list error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to list documents' },
      { status: 500 }
    )
  }
}
