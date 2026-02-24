import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * Delete a brand document and its chunks
 * DELETE /api/rag/documents/[id]
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: documentId } = await params
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Fetch the document first (RLS ensures ownership)
    const { data: doc, error: fetchError } = await supabase
      .from('brand_documents')
      .select('id, storage_path, file_type')
      .eq('id', documentId)
      .single()

    if (fetchError || !doc) {
      return NextResponse.json({ error: 'Document not found' }, { status: 404 })
    }

    // Delete from storage if it has a stored file
    if (doc.storage_path) {
      await supabase.storage
        .from('brand-documents')
        .remove([doc.storage_path])
    }

    // Delete document (cascade deletes chunks via FK)
    const { error: deleteError } = await supabase
      .from('brand_documents')
      .delete()
      .eq('id', documentId)

    if (deleteError) {
      console.error('Delete error:', deleteError)
      return NextResponse.json(
        { error: 'Failed to delete document' },
        { status: 500 }
      )
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Document delete error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Delete failed' },
      { status: 500 }
    )
  }
}
