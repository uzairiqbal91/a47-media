import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { SAMPLE_EXTRACTION_PROMPT } from '@/lib/ai/lens-prompts'

/**
 * Generate lens content from writing samples using deep linguistic analysis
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

    // Use centralized deep analysis prompt
    const systemPrompt = SAMPLE_EXTRACTION_PROMPT

    const userPrompt = `Analyze the following content samples to create a House Lens for "${lensName}".

**SAMPLES PROVIDED: ${samples.length}**

${samples.map((sample: string, index: number) => `
═══════════════════════════════════════════════
SAMPLE ${index + 1}:
═══════════════════════════════════════════════

${sample}

`).join('\n')}

═══════════════════════════════════════════════

Now perform the comprehensive 4-dimensional analysis (sentence-level, word-level, paragraph structure, narrative arc) and generate the complete House Lens in the specified markdown format with all 6 sections.`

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
