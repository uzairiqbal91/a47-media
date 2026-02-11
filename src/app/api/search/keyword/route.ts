import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse, SEARCH_SYSTEM_PROMPT } from '@/lib/ai'

const GROK_MODEL = 'x-ai/grok-4.1-fast:online'

/**
 * Keyword search via Grok live search.
 * POST /api/search/keyword
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { query } = await request.json()

    if (!query || typeof query !== 'string' || query.trim().length === 0) {
      return NextResponse.json({ error: 'Search query is required' }, { status: 400 })
    }

    const trimmedQuery = query.trim()
    console.log('[Search] Keyword search for:', trimmedQuery)

    // Call Grok with live web + X/Twitter search
    const aiResponse = await callOpenRouter(
      SEARCH_SYSTEM_PROMPT,
      `Find trending news articles about: ${trimmedQuery}`,
      {
        model: GROK_MODEL,
        temperature: 0.3,
        maxTokens: 4096,
      }
    )

    // Parse the JSON array response
    let results: any[]
    try {
      results = parseAIResponse(aiResponse)
    } catch {
      // Fallback: try to extract JSON array from response
      const arrayMatch = aiResponse.match(/\[[\s\S]*\]/)
      if (arrayMatch) {
        results = JSON.parse(arrayMatch[0])
      } else {
        console.error('[Search] Failed to parse Grok response:', aiResponse.substring(0, 500))
        return NextResponse.json({ error: 'Failed to parse search results' }, { status: 500 })
      }
    }

    if (!Array.isArray(results)) {
      return NextResponse.json({ error: 'Invalid search results format' }, { status: 500 })
    }

    // Validate and clean results
    const cleanedResults = results
      .filter(r => r.title && r.url)
      .map(r => ({
        title: r.title,
        summary: r.summary || '',
        executive_summary: r.executive_summary || r.summary || '',
        url: r.url,
        source_name: r.source_name || 'Unknown',
        published_date: r.published_date || new Date().toISOString().split('T')[0],
        relevance_score: typeof r.relevance_score === 'number' ? r.relevance_score : 50,
      }))

    // Verify URLs are real and reachable (parallel HEAD requests, 5s timeout)
    const verificationResults = await Promise.allSettled(
      cleanedResults.map(async (r) => {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 5000)
        try {
          const res = await fetch(r.url, {
            method: 'HEAD',
            signal: controller.signal,
            redirect: 'follow',
          })
          clearTimeout(timeout)
          // Accept 2xx and 3xx (some sites block HEAD but allow GET — also accept 405)
          return res.status < 400 || res.status === 405
        } catch {
          clearTimeout(timeout)
          return false
        }
      })
    )

    const validResults = cleanedResults.filter((_, i) => {
      const result = verificationResults[i]
      return result.status === 'fulfilled' && result.value === true
    })

    const dropped = cleanedResults.length - validResults.length
    if (dropped > 0) {
      console.log(`[Search] Dropped ${dropped} unreachable URLs`)
    }

    console.log('[Search] Found', validResults.length, 'verified results for:', trimmedQuery)

    return NextResponse.json({
      success: true,
      query: trimmedQuery,
      results: validResults,
    })
  } catch (error) {
    console.error('[Search] Error:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Search failed' },
      { status: 500 }
    )
  }
}
