import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse, GENERATE_BRAND_QUERIES_PROMPT, BRAND_SEARCH_SYSTEM_PROMPT } from '@/lib/ai'
import { generateEmbedding } from '@/lib/rag/embeddings'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'

const GROK_MODEL = 'x-ai/grok-4.1-fast:online'

// Allow up to 120 seconds for this route (1 Claude + 3 Grok + URL verification)
export const maxDuration = 120

/**
 * Brand Search — auto-discovers brand-relevant trending news.
 * POST /api/search/brand
 * Body: { lens_id?: string, topic?: string }
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { lens_id, topic } = await request.json()

    // 1. Fetch lens from lenses + lens_versions tables
    let lensQuery = supabase
      .from('lenses')
      .select(`
        id,
        name,
        lens_versions!inner (
          id,
          version_number,
          is_current,
          is_definitive,
          json_payload
        )
      `)
      .eq('publisher_id', user.id)
      .eq('lens_versions.is_current', true)
      .eq('lens_versions.is_definitive', true)

    if (lens_id) {
      lensQuery = lensQuery.eq('id', lens_id)
    }

    const { data: lenses, error: lensError } = await lensQuery.limit(1)

    if (lensError || !lenses || lenses.length === 0) {
      return NextResponse.json(
        { error: 'No House Lens found. Create a House Lens first.' },
        { status: 404 }
      )
    }

    const lens = lenses[0]
    const lensVersion = (lens.lens_versions as any[])?.[0]
    const lensData = lensVersion?.json_payload

    if (!lensData) {
      return NextResponse.json(
        { error: 'Lens has no structured data.' },
        { status: 400 }
      )
    }

    const lensMarkdown = lensDataToMarkdown(lensData)
    console.log('[BrandSearch] Using lens:', lens.name || lens.id)

    // 2. Fetch brand knowledge via RAG (broad query from lens topics)
    let brandContext = ''
    try {
      const topicsText = [
        lensData.topics_covered || '',
        lensData.target_audience || '',
        lensData.editorial_perspective || '',
      ].filter(Boolean).join(' ').slice(0, 500)

      if (topicsText.trim()) {
        const queryEmbedding = await generateEmbedding(topicsText)
        const serviceClient = await createServiceClient()

        const { data: ragResults } = await serviceClient
          .rpc('search_brand_knowledge', {
            query_embedding: JSON.stringify(queryEmbedding),
            match_user_id: user.id,
            match_count: 10,
            match_threshold: 0.2,
          })

        if (ragResults && ragResults.length > 0) {
          brandContext = ragResults
            .map((r: any) => r.content)
            .join('\n\n---\n\n')
          console.log(`[BrandSearch] Found ${ragResults.length} brand knowledge chunks`)
        }
      }
    } catch (ragError) {
      console.warn('[BrandSearch] RAG query failed (proceeding with lens only):', ragError)
    }

    // 3. Generate search queries using Claude
    const topicInstruction = topic
      ? `\n\nThe user is specifically interested in trending social news about: "${topic}". Incorporate this topic into the search queries while keeping them aligned with the brand.`
      : ''

    const queryGenInput = `## House Lens (Brand Identity)\n\n${lensMarkdown}${
      brandContext ? `\n\n## Brand Knowledge Documents\n\n${brandContext}` : ''
    }\n\nGenerate 3-5 search queries to find trending news relevant to this brand.${topicInstruction}`

    console.log('[BrandSearch] Generating search queries...')
    const queryGenResponse = await callOpenRouter(
      GENERATE_BRAND_QUERIES_PROMPT,
      queryGenInput,
      { temperature: 0.7, maxTokens: 1024 }
    )

    let searchQueries: string[] = []
    try {
      searchQueries = parseAIResponse(queryGenResponse) as string[]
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

    // 4. Run Grok searches in parallel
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

        let results: any[] = []
        try {
          results = parseAIResponse(response) as any[]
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

    // 5. Merge and deduplicate
    const allResults: any[] = []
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
    const cappedResults = allResults.slice(0, 15)

    console.log(`[BrandSearch] ${allResults.length} unique results, capped to ${cappedResults.length}`)

    // 6. Verify URLs (3s timeout, skip if too many results to save time)
    let validResults = cappedResults
    if (cappedResults.length > 0 && cappedResults.length <= 15) {
      console.log('[BrandSearch] Verifying', cappedResults.length, 'URLs...')
      const verificationResults = await Promise.allSettled(
        cappedResults.map(async (r) => {
          const controller = new AbortController()
          const timeout = setTimeout(() => controller.abort(), 3000)
          try {
            const res = await fetch(r.url, {
              method: 'HEAD',
              signal: controller.signal,
              redirect: 'follow',
            })
            clearTimeout(timeout)
            return res.status < 400 || res.status === 405
          } catch {
            clearTimeout(timeout)
            // Accept URLs that timeout — they might still be valid
            return true
          }
        })
      )

      validResults = cappedResults.filter((_, i) => {
        const result = verificationResults[i]
        return result.status === 'fulfilled' && result.value === true
      })

      const dropped = cappedResults.length - validResults.length
      if (dropped > 0) {
        console.log(`[BrandSearch] Dropped ${dropped} unreachable URLs`)
      }
    }

    // 7. Build brand context summary
    const brandContextSummary = brandContext
      ? `Brand knowledge from ${seenUrls.size > 0 ? 'documents and lens' : 'lens'} was used to generate ${searchQueries.length} targeted search queries.`
      : `Search queries were generated from your House Lens profile.`

    console.log('[BrandSearch] Returning', validResults.length, 'verified results')

    return NextResponse.json({
      success: true,
      lens_name: lens.name || 'House Lens',
      queries_used: searchQueries,
      results: validResults,
      brand_context_summary: brandContextSummary,
    })
  } catch (error) {
    console.error('[BrandSearch] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Brand search failed' },
      { status: 500 }
    )
  }
}
