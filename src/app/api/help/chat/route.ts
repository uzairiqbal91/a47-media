import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { buildHelpSystemPrompt } from '@/lib/ai'
import { knownRoutes } from '@/lib/help/knowledge-facts'
import { callOpenRouterWithMessages } from '@/lib/ai/openrouter'
import type { OpenRouterMessage } from '@/lib/ai/openrouter'

const CHATBOT_MODEL = 'anthropic/claude-haiku-4.5'
const MAX_MESSAGE_LENGTH = 2000
const MAX_PATHNAME_LENGTH = 256

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

/**
 * The client may tell us which page it is on. That is a convenience hint, not a claim about who
 * the user is — it only ever changes which surface the assistant prefers to talk about.
 *
 * It is still validated before it reaches the prompt: a string, absolute, length-capped, and
 * matching a known dashboard route. Anything else is dropped silently rather than 400'd, since a
 * bad hint should never cost the user their answer.
 */
function sanitizePathname(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  if (raw.length > MAX_PATHNAME_LENGTH) return undefined
  if (!raw.startsWith('/')) return undefined
  const known = knownRoutes()
  return known.some((route) => raw === route || raw.startsWith(`${route}/`)) ? raw : undefined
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
    // `isStaff` is deliberately NOT destructured. Tier comes from the database read below and
    // from nowhere else — a forged privilege claim in the body must not be readable here at all.
    const { message, history = [], pathname } = body as {
      message: string
      history: ChatMessage[]
      pathname?: unknown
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
    // Sanitize history: only allow 'user' and 'assistant' roles, enforce max length
    const sanitizedHistory = history
      .slice(-10)
      .filter((msg): msg is ChatMessage =>
        (msg.role === 'user' || msg.role === 'assistant') &&
        typeof msg.content === 'string' &&
        msg.content.length <= MAX_MESSAGE_LENGTH
      )

    // Tier resolution. `publishers` is keyed by `id`, not `publisher_id` (that column is always
    // NULL). A missing row (PGRST116) or any read error degrades to self-serve — the failure mode
    // must never be the *higher* tier.
    const { data: publisher } = await supabase
      .from('publishers')
      .select('is_staff')
      .eq('id', user.id)
      .single()
    const isStaff = publisher?.is_staff === true

    const systemPrompt = buildHelpSystemPrompt({
      isStaff,
      pathname: sanitizePathname(pathname),
    })

    const messages: OpenRouterMessage[] = [
      { role: 'system', content: systemPrompt },
      ...sanitizedHistory.map((msg): OpenRouterMessage => ({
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
