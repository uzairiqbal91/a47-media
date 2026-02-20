import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { CARD_SUMMARY_PROMPT, parseAIResponse } from '@/lib/ai'
import { validateCardSummary } from '@/lib/lens/types'

/**
 * Generate a card summary for a House Lens
 * POST /api/lens/generate-card-summary
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()

    const {
      data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { brand_voice, target_audience, topics_covered, tone_style, editorial_perspective, content_goals } = body

    // At least some sections should have content
    const sections = [brand_voice, target_audience, topics_covered, tone_style, editorial_perspective, content_goals]
    const filledSections = sections.filter(s => typeof s === 'string' && s.trim().length > 0)
    if (filledSections.length < 2) {
      return NextResponse.json({ error: 'At least 2 lens sections required' }, { status: 400 })
    }

    const userPrompt = `Generate a card summary for this House Lens:

# Brand Voice & Personality
${brand_voice || '(empty)'}

# Target Audience
${target_audience || '(empty)'}

# Topics Covered
${topics_covered || '(empty)'}

# Tone & Style
${tone_style || '(empty)'}

# Editorial Perspective
${editorial_perspective || '(empty)'}

# Content Goals
${content_goals || '(empty)'}`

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
          { role: 'system', content: CARD_SUMMARY_PROMPT },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.3,
        max_tokens: 256
      })
    })

    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      console.error('OpenRouter API error:', error)
      throw new Error('Failed to generate card summary')
    }

    const data = await response.json()
    const content = data.choices[0]?.message?.content

    if (!content) {
      throw new Error('No content generated')
    }

    const parsed = parseAIResponse(content)
    const card_summary = validateCardSummary(parsed)

    if (!card_summary) {
      console.error('Card summary validation failed:', parsed)
      throw new Error('Invalid card summary generated')
    }

    return NextResponse.json({ card_summary })
  } catch (error) {
    console.error('Card summary generation error:', error)
    return NextResponse.json(
      { error: 'Failed to generate card summary' },
      { status: 500 }
    )
  }
}
