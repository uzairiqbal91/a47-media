import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse, GENERATE_BRAND_QUERIES_PROMPT, BRAND_SEARCH_SYSTEM_PROMPT } from '@/lib/ai'
import { generateEmbedding } from '@/lib/rag/embeddings'

const GROK_MODEL = 'x-ai/grok-4.1-fast:online'

// Allow up to 120 seconds for this route (1 Claude + 3 Grok)
export const maxDuration = 120

interface GrokSearchArticle {
  title?: string
  summary?: string
  executive_summary?: string
  url?: string
  source_name?: string
  published_date?: string
  relevance_score?: number
}

interface BrandSearchResult {
  title: string
  summary: string
  executive_summary: string
  url: string
  source_name: string
  published_date: string
  relevance_score: number
}

/**
 * Brand Search — auto-discovers brand-relevant trending news using brand documents.
 * POST /api/search/brand
 * Body: { topic?: string }
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { topic } = await request.json()

    // 1. Fetch brand knowledge via RAG (broad query to pull diverse chunks)
    let brandContext = ''
    const serviceClient = await createServiceClient()

    try {
      const queryEmbedding = await generateEmbedding(
        'brand identity topics audience industry values content strategy'
      )

      const { data: ragResults } = await serviceClient
        .rpc('search_brand_knowledge', {
          query_embedding: JSON.stringify(queryEmbedding),
          match_user_id: user.id,
          match_count: 10,
          match_threshold: 0.15,
        })

      if (ragResults && ragResults.length > 0) {
        brandContext = ragResults
          .map((r: { content: string }) => r.content)
          .join('\n\n---\n\n')
        console.log(`[BrandSearch] Found ${ragResults.length} brand knowledge chunks`)
      }
    } catch (ragError) {
      console.warn('[BrandSearch] RAG query failed:', ragError)
    }

    if (!brandContext) {
      return NextResponse.json(
        { error: 'No brand documents found. Upload brand documents first to discover trending news.' },
        { status: 400 }
      )
    }

    // 2. Generate search queries using Claude (from brand documents, not lens)
    const sanitizedTopic = topic?.slice(0, 200)?.replace(/["\n\r]/g, ' ')?.trim()
    const topicInstruction = sanitizedTopic
      ? `\n\nThe user is specifically interested in trending social news about: "${sanitizedTopic}". Incorporate this topic into the search queries while keeping them aligned with the brand.`
      : ''

    const queryGenInput = `## Brand Knowledge Documents\n\n${brandContext}\n\nGenerate 3-5 search queries to find trending news relevant to this brand.${topicInstruction}`

    console.log('[BrandSearch] Generating search queries from brand documents...')
    const queryGenResponse = await callOpenRouter(
      GENERATE_BRAND_QUERIES_PROMPT,
      queryGenInput,
      { temperature: 0.7, maxTokens: 1024 }
    )

    let searchQueries: string[] = []
    try {
      const parsed = parseAIResponse(queryGenResponse)
      if (Array.isArray(parsed)) searchQueries = parsed as string[]
    } catch {
      const arrayMatch = queryGenResponse.match(/\[[\s\S]*\]/)
      if (arrayMatch) {
        searchQueries = JSON.parse(arrayMatch[0])
      } else {
        console.error('[BrandSearch] Failed to parse queries:', queryGenResponse.substring(0, 500))
        return NextResponse.json({ error: 'Failed to generate search queries' }, { status: 500 })
      }
    }

    if (!Array.isArray(searchQueries) || searchQueries.length === 0) {
      return NextResponse.json({ error: 'No search queries generated' }, { status: 500 })
    }

    // Cap at 3 queries to keep response time under 60s
    searchQueries = searchQueries.slice(0, 3)
    console.log('[BrandSearch] Generated queries:', searchQueries)

    // 3. Run Grok searches in parallel
    const searchPromises = searchQueries.map(async (q) => {
      try {
        const response = await callOpenRouter(
          BRAND_SEARCH_SYSTEM_PROMPT,
          `Find trending news articles about: ${q}`,
          {
            model: GROK_MODEL,
            temperature: 0.3,
            maxTokens: 4096,
          }
        )

        let results: GrokSearchArticle[] = []
        try {
          const parsed = parseAIResponse(response)
          if (Array.isArray(parsed)) results = parsed as GrokSearchArticle[]
        } catch {
          const arrayMatch = response.match(/\[[\s\S]*\]/)
          if (arrayMatch) {
            results = JSON.parse(arrayMatch[0])
          } else {
            return []
          }
        }

        return Array.isArray(results) ? results : []
      } catch (err) {
        console.warn(`[BrandSearch] Grok search failed for "${q}":`, err)
        return []
      }
    })

    const searchResults = await Promise.allSettled(searchPromises)

    // 4. Merge and deduplicate
    const allResults: BrandSearchResult[] = []
    const seenUrls = new Set<string>()

    for (const result of searchResults) {
      if (result.status === 'fulfilled') {
        for (const r of result.value) {
          if (r.title && r.url && !seenUrls.has(r.url)) {
            seenUrls.add(r.url)
            allResults.push({
              title: r.title,
              summary: r.summary || '',
              executive_summary: r.executive_summary || r.summary || '',
              url: r.url,
              source_name: r.source_name || 'Unknown',
              published_date: r.published_date || new Date().toISOString().split('T')[0],
              relevance_score: typeof r.relevance_score === 'number' ? r.relevance_score : 50,
            })
          }
        }
      }
    }

    // Sort by relevance, cap at 15
    allResults.sort((a, b) => b.relevance_score - a.relevance_score)
    const validResults = allResults.slice(0, 15)

    console.log(`[BrandSearch] ${allResults.length} unique results, returning ${validResults.length}`)

    // 5. Build brand context summary
    const brandContextSummary = `Search queries were generated from your uploaded brand documents.`

    return NextResponse.json({
      success: true,
      queries_used: searchQueries,
      results: validResults,
      brand_context_summary: brandContextSummary,
    })
  } catch (error) {
    console.error('[BrandSearch] Error:', error)
    return NextResponse.json(
      { error: 'Brand search failed' },
      { status: 500 }
    )
  }
}
