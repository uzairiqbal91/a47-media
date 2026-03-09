import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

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
