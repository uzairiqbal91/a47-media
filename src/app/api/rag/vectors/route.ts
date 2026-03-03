import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { listUserVectors } from '@/lib/rag/vector-store'

export const dynamic = 'force-dynamic'

/**
 * List all stored vectors for the current user
 * GET /api/rag/vectors
 */
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const vectors = await listUserVectors(user.id)

    return NextResponse.json({
      success: true,
      vectors,
      count: vectors.length,
      storage: 'vector_buckets',
      bucket: 'brand-knowledge',
      index: 'document-chunks',
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to list vectors'
    console.error('[VectorsRoute] Error:', message, error)
    return NextResponse.json(
      { error: message },
      { status: 500 }
    )
  }
}
