import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { TAG_EXTRACTION_PROMPT, parseAIResponse } from '@/lib/ai'

/**
 * Generate polished section tags for a House Lens
 * POST /api/lens/generate-tags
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
    const filledSections = sections.filter(s => s && s.trim().length > 0)
    if (filledSections.length < 2) {
      return NextResponse.json({ error: 'At least 2 lens sections required' }, { status: 400 })
    }

    const userPrompt = `Extract tags from this House Lens:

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
          { role: 'system', content: TAG_EXTRACTION_PROMPT },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.3,
        max_tokens: 512
      })
    })

    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      console.error('OpenRouter API error:', error)
      throw new Error('Failed to generate tags')
    }

    const data = await response.json()
    const content = data.choices[0]?.message?.content

    if (!content) {
      throw new Error('No content generated')
    }

    const section_tags = parseAIResponse(content)

    // Validate structure: ensure each key has an array of strings
    const validKeys = ['brand_voice', 'target_audience', 'topics_covered', 'tone_style', 'editorial_perspective', 'content_goals']
    for (const key of validKeys) {
      if (!Array.isArray(section_tags[key])) {
        section_tags[key] = []
      } else {
        // Enforce max 3 tags per section, max 30 chars each
        section_tags[key] = section_tags[key]
          .slice(0, 3)
          .map((tag: any) => String(tag).substring(0, 30))
      }
    }

    return NextResponse.json({ section_tags })
  } catch (error) {
    console.error('Tag generation error:', error)
    return NextResponse.json(
      { error: 'Failed to generate tags' },
      { status: 500 }
    )
  }
}
