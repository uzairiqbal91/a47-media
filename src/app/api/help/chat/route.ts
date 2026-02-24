import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { FAQ_CHATBOT_SYSTEM_PROMPT } from '@/lib/ai'

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions'
const CHATBOT_MODEL = 'anthropic/claude-haiku-4.5'
const MAX_RETRIES = 3
const REQUEST_TIMEOUT_MS = 30_000
const MAX_MESSAGE_LENGTH = 2000

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/**
 * FAQ Chatbot endpoint
 * POST /api/help/chat
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { message, history = [] } = body as {
      message: string
      history: ChatMessage[]
    }

    if (!message || typeof message !== 'string' || message.trim().length === 0) {
      return NextResponse.json(
        { error: 'Message is required' },
        { status: 400 }
      )
    }

    if (message.length > MAX_MESSAGE_LENGTH) {
      return NextResponse.json(
        { error: `Message too long. Please keep it under ${MAX_MESSAGE_LENGTH} characters.` },
        { status: 400 }
      )
    }

    // Build messages array: system + history + current message
    const messages = [
      { role: 'system' as const, content: FAQ_CHATBOT_SYSTEM_PROMPT },
      ...history.slice(-10).map((msg) => ({
        role: msg.role as 'user' | 'assistant',
        content: msg.content,
      })),
      { role: 'user' as const, content: message.trim() },
    ]

    // Retry loop with exponential backoff
    let lastError: unknown = null

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        const response = await fetch(OPENROUTER_API_URL, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${process.env.OPENROUTER_API_KEY}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
            'X-Title': 'A47 Media Workbench',
          },
          body: JSON.stringify({
            model: CHATBOT_MODEL,
            messages,
            temperature: 0.5,
            max_tokens: 1024,
            stream: false,
          }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })

        if (response.ok) {
          const data = await response.json()
          const reply = data.choices?.[0]?.message?.content || 'Sorry, I could not generate a response.'
          return NextResponse.json({ reply })
        }

        // Retry on rate limit or server errors
        if (response.status === 429 || response.status >= 500) {
          lastError = new Error(`OpenRouter ${response.status}`)
          if (attempt < MAX_RETRIES - 1) {
            await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempt)))
            continue
          }
        }

        // Non-retryable error
        const errorText = await response.text().catch(() => 'Unknown error')
        console.error('[Help Chat] OpenRouter error:', response.status, errorText)
        return NextResponse.json(
          { error: 'Failed to get response. Please try again.' },
          { status: 502 }
        )
      } catch (err) {
        lastError = err
        if (attempt < MAX_RETRIES - 1) {
          await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempt)))
          continue
        }
      }
    }

    // All retries exhausted
    console.error('[Help Chat] All retries failed:', lastError)
    return NextResponse.json(
      { error: 'Failed to get response. Please try again.' },
      { status: 502 }
    )
  } catch (error) {
    console.error('[Help Chat] Error:', error)
    return NextResponse.json(
      { error: 'Something went wrong. Please try again.' },
      { status: 500 }
    )
  }
}
