import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { generateEmbedding } from '@/lib/rag/embeddings'
import type { RAGSearchResult } from '@/types/brand-rag'

/**
 * Query brand knowledge via vector similarity search
 * POST /api/rag/query
 * Body: { query: string, match_count?: number, match_threshold?: number }
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { query, match_count = 5, match_threshold = 0.3 } = await request.json()

    if (!query || typeof query !== 'string') {
      return NextResponse.json({ error: 'Missing or invalid query' }, { status: 400 })
    }

    if (query.length > 2000) {
      return NextResponse.json({ error: 'Query too long (max 2000 characters)' }, { status: 400 })
    }

    // Clamp parameters to safe bounds
    const safeMatchCount = Math.max(1, Math.min(typeof match_count === 'number' ? match_count : 5, 20))
    const safeThreshold = Math.max(0.1, Math.min(typeof match_threshold === 'number' ? match_threshold : 0.3, 1.0))

    // Generate embedding for the query
    const queryEmbedding = await generateEmbedding(query)

    // Call the vector search function (service client needed for RPC)
    const serviceClient = await createServiceClient()

    const { data: results, error: searchError } = await serviceClient
      .rpc('search_brand_knowledge', {
        query_embedding: JSON.stringify(queryEmbedding),
        match_user_id: user.id,
        match_count: safeMatchCount,
        match_threshold: safeThreshold,
      })

    if (searchError) {
      console.error('Vector search error:', searchError)
      return NextResponse.json(
        { error: 'Search failed' },
        { status: 500 }
      )
    }

    const searchResults: RAGSearchResult[] = results || []

    return NextResponse.json({
      success: true,
      results: searchResults,
      query,
    })
  } catch (error) {
    console.error('RAG query error:', error)
    return NextResponse.json(
      { error: 'Query failed' },
      { status: 500 }
    )
  }
}
