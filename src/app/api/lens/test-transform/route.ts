import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { TEST_TRANSFORM_PROMPT } from '@/lib/ai/lens-prompts'
import { getTestArticle } from '@/lib/lens/test-articles'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import type { LensData } from '@/components/lens/StructuredLensEditor'

/**
 * Transform a neutral test article using a House Lens to validate voice accuracy
 * POST /api/lens/test-transform
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()

    // Check authentication
    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { lensData, testArticleId } = body

    // Validate required fields
    if (!lensData || !testArticleId) {
      return NextResponse.json(
        { error: 'Lens data and test article ID are required' },
        { status: 400 }
      )
    }

    // Get the test article
    const testArticle = getTestArticle(testArticleId)
    if (!testArticle) {
      return NextResponse.json(
        { error: 'Invalid test article ID' },
        { status: 400 }
      )
    }

    // Convert lens data to markdown for AI transformation
    const lensMarkdown = lensDataToMarkdown(lensData as LensData)

    // Build the user prompt with lens + neutral article
    const userPrompt = `
═══════════════════════════════════════════════
HOUSE LENS (Apply ALL patterns from this)
═══════════════════════════════════════════════

${lensMarkdown}

═══════════════════════════════════════════════
NEUTRAL ARTICLE TO TRANSFORM
═══════════════════════════════════════════════

Title: ${testArticle.title}

${testArticle.neutralContent}

═══════════════════════════════════════════════

Transform this neutral article into the creator's voice using EVERY pattern, rule, and stylistic element from the House Lens above.`

    // Call OpenRouter API
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
        'X-Title': 'Publisher Lens'
      },
      body: JSON.stringify({
        model: 'anthropic/claude-sonnet-4.5',
        messages: [
          { role: 'system', content: TEST_TRANSFORM_PROMPT },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.8, // Slightly higher for creative transformation
        max_tokens: 2048
      })
    })

    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      console.error('OpenRouter API error:', error)
      throw new Error('Failed to transform article')
    }

    const data = await response.json()
    const transformedContent = data.choices[0]?.message?.content

    if (!transformedContent) {
      throw new Error('No transformed content generated')
    }

    return NextResponse.json({
      original: {
        title: testArticle.title,
        content: testArticle.neutralContent,
        category: testArticle.category,
        wordCount: testArticle.wordCount,
      },
      transformed: {
        content: transformedContent,
        wordCount: transformedContent.split(/\s+/).length,
      },
      testArticleId,
    })
  } catch (error) {
    console.error('Test transformation error:', error)
    return NextResponse.json(
      { error: 'Failed to transform article. Please try again.' },
      { status: 500 }
    )
  }
}
