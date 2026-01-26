import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * Generate lens content from Q&A responses
 * POST /api/lens/generate-from-qa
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
    const { lensName, brandVoice, audience, topics, tone, perspective, contentGoals } = body

    // Validate required fields
    if (!lensName || !brandVoice || !audience || !topics || !tone || !perspective || !contentGoals) {
      return NextResponse.json({ error: 'All fields are required' }, { status: 400 })
    }

    // Build system prompt
    const systemPrompt = `You are an expert content strategist creating a "House Lens" - a comprehensive guide that captures a creator's unique voice, perspective, and editorial style.

Based on the answers provided, generate a detailed House Lens in markdown format that includes:

1. **Brand Voice & Personality**: Core characteristics and values
2. **Target Audience**: Who they write for and why
3. **Content Focus**: Topics and themes
4. **Tone & Style**: How they communicate
5. **Editorial Perspective**: Unique angles and approaches
6. **Content Goals**: What they aim to achieve
7. **Writing Guidelines**: Specific dos and don'ts
8. **Example Patterns**: Common structures and frameworks they use

The lens should be comprehensive (800-1200 words) and serve as a complete guide for AI to replicate this creator's voice.`

    const userPrompt = `Create a House Lens for: "${lensName}"

**Brand Voice & Personality:**
${brandVoice}

**Target Audience:**
${audience}

**Topics Covered:**
${topics}

**Preferred Tone:**
${tone}

**Editorial Perspective:**
${perspective}

**Content Goals:**
${contentGoals}

Generate a comprehensive House Lens in markdown format that captures this creator's unique voice and can guide content creation.`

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
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt }
        ],
        temperature: 0.7,
        max_tokens: 4096
      })
    })

    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      console.error('OpenRouter API error:', error)
      throw new Error('Failed to generate lens content')
    }

    const data = await response.json()
    const lens_content = data.choices[0]?.message?.content

    if (!lens_content) {
      throw new Error('No content generated')
    }

    return NextResponse.json({ lens_content })
  } catch (error) {
    console.error('Lens generation error:', error)
    return NextResponse.json(
      { error: 'Failed to generate lens. Please try again.' },
      { status: 500 }
    )
  }
}
