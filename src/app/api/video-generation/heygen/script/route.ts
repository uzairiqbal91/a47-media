import { NextResponse } from 'next/server'
import { callOpenRouter } from '@/lib/ai'
import { createClient } from '@/lib/supabase/server'

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const body = await request.json()
    const { articles, limit, language = 'english' } = body as {
      articles: Record<string, any>[]
      limit: boolean
      language?: string
    }

    if (!Array.isArray(articles) || typeof limit !== 'boolean') {
      return NextResponse.json(
        { error: 'Invalid request: articles (array) and limit (boolean) are required' },
        { status: 400 }
      )
    }

    const maxTokens = limit ? 150 : 500

    const prompt = limit
      ? `Write a script for a news anchor without headings for the provided news article(s): ${JSON.stringify(
          articles
        )} in 700 characters in the language: ${language}. Be concise and don't write the scene and title of the video.`
      : `Write a script for a news anchor without headings for the provided news article(s): ${JSON.stringify(
          articles
        )} in the language: ${language}. Don't write the scene of the news and headings.`

    const content = await callOpenRouter(
      'You are a professional news script writer.',
      prompt,
      { temperature: 0.3, maxTokens }
    )

    const result = content
      .trim()
      .replace(/\n/g, ' ')
      .replace(/'/g, '')

    return NextResponse.json(result)
  } catch (error) {
    console.error('[heygen/script] Error:', error)
    return NextResponse.json(
      { error: 'Failed to generate script' },
      { status: 500 }
    )
  }
}