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

    // Strip large base64 blobs from metadata to keep response small
    const cleanDocuments = (documents || []).map(doc => {
      if (doc.metadata && typeof doc.metadata === 'object') {
        const meta = { ...doc.metadata } as Record<string, unknown>
        delete meta.image_base64
        delete meta.embedded_images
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
