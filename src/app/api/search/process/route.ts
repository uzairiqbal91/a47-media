import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  callOpenRouter,
  parseAIResponse,
  DEEP_RESEARCH_SYSTEM,
  buildDeepResearchUser,
  SUMMARY_AGENT_SYSTEM,
  GROK_SEARCH_MODEL,
} from '@/lib/ai'

const GROK_MODEL = GROK_SEARCH_MODEL
const SCRAPE_ENDPOINT = 'http://72.60.237.157:5002/scrape-images'

/**
 * Process a search result: scrape + deep research + summarize + insert into news.
 * POST /api/search/process
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { url, title, keyword, source_name } = await request.json()

    if (!url || !title) {
      return NextResponse.json({ error: 'URL and title are required' }, { status: 400 })
    }

    console.log('[Process] Starting processing for:', title)

    // ── Step 1: Scrape for hero image ──
    // Note: Beautiful Soup endpoint is used for images only.
    // Grok :online fetches article text itself during deep research.
    let heroImageUrl: string | null = null

    try {
      const scrapeController = new AbortController()
      const scrapeTimeout = setTimeout(() => scrapeController.abort(), 30000)

      const scrapeResponse = await fetch(SCRAPE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ urls: [url] }),
        signal: scrapeController.signal,
      })

      clearTimeout(scrapeTimeout)

      if (scrapeResponse.ok) {
        const scrapeData = await scrapeResponse.json()
        // Extract first image from results
        const images = scrapeData?.results?.[0]?.images
        if (Array.isArray(images) && images.length > 0) {
          heroImageUrl = images[0]
        }
      }
      console.log('[Process] Scrape complete. Image:', heroImageUrl ? 'found' : 'none')
    } catch (scrapeError) {
      // Scraping is non-blocking — proceed without image
      console.warn('[Process] Scrape failed (non-blocking):', scrapeError instanceof Error ? scrapeError.message : 'Unknown')
    }

    // ── Step 2: Deep Research via Grok ──
    console.log('[Process] Starting deep research...')
    const deepResearchArticle = await callOpenRouter(
      DEEP_RESEARCH_SYSTEM,
      buildDeepResearchUser(title, url),
      {
        model: GROK_MODEL,
        temperature: 0.3,
        maxTokens: 8192,
      }
    )

    // Validate deep research quality
    if (deepResearchArticle.length < 500) {
      console.warn('[Process] Deep research article is thin:', deepResearchArticle.length, 'chars')
    }
    console.log('[Process] Deep research complete:', deepResearchArticle.length, 'chars')

    // ── Step 3: Summarize & Classify via Claude ──
    console.log('[Process] Starting summary...')
    const summaryResponse = await callOpenRouter(
      SUMMARY_AGENT_SYSTEM,
      `Analyze and summarize the following article:\n\n${deepResearchArticle}`,
      {
        temperature: 0.3,
        maxTokens: 1024,
      }
    )

    let summaryData: { title: string; summary: string; category: string; geo_region: string }
    const summaryParsed = parseAIResponse(summaryResponse)
    if (!summaryParsed) {
      // Fallback defaults if summary parsing fails
      console.warn('[Process] Summary parse failed, using fallback')
      summaryData = {
        title: title,
        summary: deepResearchArticle.substring(0, 300) + '...',
        category: 'Business',
        geo_region: 'Global',
      }
    } else {
      summaryData = summaryParsed
    }
    console.log('[Process] Summary complete:', summaryData.title)

    // ── Step 4: Insert into news table ──
    // Use service client to bypass RLS (news table doesn't allow user inserts)
    const serviceClient = await createServiceClient()
    const newsId = crypto.randomUUID()

    // Generate a safe integer `id` that won't clash with n8n's sequential IDs.
    // n8n uses max(id)+1 from Google Sheets (small integers: 1, 2, 3... ~hundreds).
    // We use epoch seconds (~1.7B) + random offset to stay far above n8n's range.
    const safeId = Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000)

    const { error: insertError } = await serviceClient
      .from('news')
      .insert({
        id: safeId,
        news_id: newsId,
        title: summaryData.title,
        summary: summaryData.summary,
        deep_research_article: deepResearchArticle,
        category: summaryData.category,
        'Geo region': summaryData.geo_region,
        image_scrape_url: heroImageUrl,
        sources: [{ url, title, source_name: source_name || 'Web' }],
        date: new Date().toISOString(),
        trending_velocity: 'medium',
        editor_approved: true,
        source_type: 'user_search',
        publisher_id: user.id,
        search_keyword: keyword || '',
        original_url: url,
      })

    if (insertError) {
      console.error('[Process] Insert failed:', insertError)
      return NextResponse.json(
        { error: 'Failed to save article' },
        { status: 500 }
      )
    }

    console.log('[Process] Article saved to news table:', newsId)

    return NextResponse.json({
      success: true,
      news_id: newsId,
      title: summaryData.title,
      summary: summaryData.summary,
      category: summaryData.category,
      geo_region: summaryData.geo_region,
      has_image: !!heroImageUrl,
      deep_research_length: deepResearchArticle.length,
    })
  } catch (error) {
    console.error('[Process] Error:', error)
    return NextResponse.json(
      { error: 'Processing failed' },
      { status: 500 }
    )
  }
}
