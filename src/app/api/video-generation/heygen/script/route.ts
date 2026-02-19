import OpenAI from 'openai'
import { z } from 'zod'
import { NextResponse } from 'next/server'

const WriteNewsScriptSchema = z.object({
  articles: z.array(z.record(z.string(), z.any())),
  limit: z.boolean(),
  language: z.string().optional().default('english'),
})

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const parsedRequest = WriteNewsScriptSchema.parse(body)
    const { articles, limit, language } = parsedRequest

    const maxTokens = limit ? 150 : 500

    const prompt = limit
      ? `Write a script for a news anchor without headings for the provided news article(s): ${JSON.stringify(
          articles
        )} in 700 characters in the language: ${language}. Be concise and don't write the scene and title of the video.`
      : `Write a script for a news anchor without headings for the provided news article(s): ${JSON.stringify(
          articles
        )} in the language: ${language}. Don't write the scene of the news and headings.`

    const response = await openai.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: maxTokens,
      temperature: 0.3,
    })

    const content = response.choices?.[0]?.message?.content ?? ''

    const result = content
      .trim()
      .replace(/\n/g, ' ')
      .replace(/'/g, '')

    return NextResponse.json(result)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'An unknown error occurred' },
      { status: 500 }
    )
  }
}