import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { generateEmbedding } from '@/lib/rag/embeddings'
import { searchBrandKnowledge } from '@/lib/rag/vector-store'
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

    // Generate embedding for the query
    const queryEmbedding = await generateEmbedding(query)

    // Search via Vector Bucket
    const searchResults: RAGSearchResult[] = await searchBrandKnowledge(
      queryEmbedding,
      user.id,
      match_count,
      match_threshold
    )

    // Log the query
    await supabase
      .from('rag_query_logs')
      .insert({
        user_id: user.id,
        query_text: query,
        results_count: searchResults.length,
        top_similarity: searchResults.length > 0 ? searchResults[0].similarity : null,
      })

    return NextResponse.json({
      success: true,
      results: searchResults,
      query,
    })
  } catch (error) {
    console.error('RAG query error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Query failed' },
      { status: 500 }
    )
  }
}
