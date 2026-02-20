import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, parseAIResponse, ARTICLE_EXTRACTION_PROMPT } from '@/lib/ai'

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const supabase = await createClient()

    // Check auth
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const articleId = params.id

    // Fetch article with privacy filter
    const { data: article, error: fetchError } = await supabase
      .from('news')
      .select('news_id, title, summary, context, explainer, signal, deep_research_article, article_detail_json')
      .eq('news_id', articleId)
      .or(`source_type.eq.editorial,publisher_id.eq.${user.id}`)
      .single()

    if (fetchError || !article) {
      return NextResponse.json({ error: 'Article not found' }, { status: 404 })
    }

    // If cached, return immediately
    if (article.article_detail_json) {
      return NextResponse.json({ data: article.article_detail_json, cached: true })
    }

    // If no deep_research_article, construct partial response from available columns
    if (!article.deep_research_article) {
      const partialData = {
        publication: 'Unknown',
        background_context: article.explainer || article.context || null,
        what_this_involves: article.context || null,
        why_this_matters: article.signal || null,
        infobox_summary: [],
        verified_sources: [],
        pull_quote: article.signal || article.summary || null,
      }

      // Cache the partial result
      const serviceClient = await createServiceClient()
      await serviceClient
        .from('news')
        .update({ article_detail_json: partialData })
        .eq('news_id', articleId)

      return NextResponse.json({ data: partialData, cached: false, partial: true })
    }

    // Call AI extraction
    const aiResponse = await callOpenRouter(
      ARTICLE_EXTRACTION_PROMPT,
      `Article Title: ${article.title}\n\nArticle Text:\n${article.deep_research_article}`,
      { temperature: 0.3, maxTokens: 4096 }
    )

    const extractedData = parseAIResponse(aiResponse)

    // Cache to DB using service client (bypasses RLS)
    const serviceClient = await createServiceClient()
    await serviceClient
      .from('news')
      .update({ article_detail_json: extractedData })
      .eq('news_id', articleId)

    return NextResponse.json({ data: extractedData, cached: false })
  } catch (error) {
    console.error('Article extraction error:', error)
    return NextResponse.json(
      { error: 'Extraction failed' },
      { status: 500 }
    )
  }
}
