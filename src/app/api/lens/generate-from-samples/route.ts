import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

/**
 * Generate lens content from writing samples
 * POST /api/lens/generate-from-samples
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
    const { lensName, samples } = body

    // Validate required fields
    if (!lensName || !samples || !Array.isArray(samples) || samples.length < 3) {
      return NextResponse.json(
        { error: 'Lens name and at least 3 samples are required' },
        { status: 400 }
      )
    }

    // Build system prompt
    const systemPrompt = `You are an expert content analyst creating a "House Lens" - a comprehensive guide that captures a creator's unique voice, perspective, and editorial style.

Analyze the provided writing samples to extract and document:

1. **Brand Voice & Personality**: Tone, personality traits, values
2. **Writing Style**: Sentence structure, vocabulary, rhythm
3. **Content Patterns**: Common themes, structures, frameworks
4. **Audience Understanding**: Who they write for (inferred from content)
5. **Editorial Perspective**: Unique angles and approaches
6. **Engagement Techniques**: How they hook and retain readers
7. **Content Goals**: What they aim to achieve (inferred)
8. **Writing Guidelines**: Specific patterns, dos and don'ts

The lens should be comprehensive (800-1200 words) and serve as a complete guide for AI to replicate this creator's voice.`

    const userPrompt = `Create a House Lens for: "${lensName}"

Analyze these ${samples.length} writing samples to extract the creator's voice and style:

${samples.map((sample: string, index: number) => `
**Sample ${index + 1}:**
${sample}

---
`).join('\n')}

Based on these samples, generate a comprehensive House Lens in markdown format that captures this creator's unique voice, patterns, and can guide future content creation.`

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
