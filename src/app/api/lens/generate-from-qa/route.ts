import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { QA_GENERATION_PROMPT } from '@/lib/ai/lens-prompts'

/**
 * Generate lens content from Q&A responses using 6-theme structured approach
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

    // Use centralized 6-theme Q&A generation prompt
    const systemPrompt = QA_GENERATION_PROMPT

    const userPrompt = `Create a House Lens using the following questionnaire answers:

═══════════════════════════════════════════════
CREATOR INFORMATION
═══════════════════════════════════════════════

**Lens Name:** ${lensName}

**1) IDENTITY & PROMISE (Brand Voice & Personality):**
${brandVoice}

**2) AUDIENCE REALITY (Target Audience):**
${audience}

**3) POV STYLE (Editorial Perspective):**
${perspective}

**4) HOOK & PACING PREFERENCES (Tone & Style):**
Preferred Tone: ${tone}

**5) PROOF OF WHAT WORKS (Content Goals):**
${contentGoals}

**6) BRAND SURFACE AREA (Topics Covered):**
${topics}

═══════════════════════════════════════════════

Now generate the complete House Lens in markdown format following the exact 6-section structure specified in the system prompt. Use the creator's own language from their answers and be specific, not generic.`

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
