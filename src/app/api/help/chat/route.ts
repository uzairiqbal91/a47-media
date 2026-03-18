import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { FAQ_CHATBOT_SYSTEM_PROMPT } from '@/lib/ai'
import { callOpenRouterWithMessages } from '@/lib/ai/openrouter'
import type { OpenRouterMessage } from '@/lib/ai/openrouter'

const CHATBOT_MODEL = 'anthropic/claude-haiku-4.5'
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
    const messages: OpenRouterMessage[] = [
      { role: 'system', content: FAQ_CHATBOT_SYSTEM_PROMPT },
      ...history.slice(-10).map((msg): OpenRouterMessage => ({
        role: msg.role,
        content: msg.content,
      })),
      { role: 'user', content: message.trim() },
    ]

    const reply = await callOpenRouterWithMessages(messages, {
      model: CHATBOT_MODEL,
      temperature: 0.5,
      maxTokens: 1024,
      timeout: 30_000,
    })

    return NextResponse.json({ reply })
  } catch (error) {
    console.error('[Help Chat] Error:', error)
    return NextResponse.json(
      { error: 'Failed to get response. Please try again.' },
      { status: 502 }
    )
  }
}
