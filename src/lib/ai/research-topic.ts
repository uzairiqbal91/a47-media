import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  parseAIResponse,
  sanitizeForPrompt,
  TOPIC_RESEARCH_SYSTEM_PROMPT,
  TOPIC_SYNTHESIS_PROMPT,
} from '@/lib/ai'

/**
 * Research a topic with LIVE web search and persist a synthesized source article.
 *
 * This is the shared engine behind two callers:
 *   - `POST /api/search/topic` (the wizard's "create from a topic"), and
 *   - the agent's `research_topic` tool.
 *
 * It exists because a client's content should be sourced from the live web, not only from the
 * pre-indexed `news` library. A Malaysian news brand has no local wire in our global editorial feed,
 * so "find a trending story" came up empty; researching the topic on demand is the fix. The output
 * lands in `news` exactly like a scraped article (with `deep_research_article` for rich grounding and
 * a `sources` array for citations), so the existing generation pipeline consumes it unchanged.
 */

const GROK_ONLINE_MODEL = 'x-ai/grok-4.1-fast:online'

export interface ResearchedArticle {
  news_id: string
  title: string
  summary: string
  deep_research_article: string
  sources: Array<{ url: string; title: string; source_name: string }>
}

export type ResearchTopicResult =
  | { ok: true; article: ResearchedArticle }
  | { ok: false; error: string; status: number }

export async function researchTopicToArticle(params: {
  topic: string
  userId: string
  serviceClient: SupabaseClient
}): Promise<ResearchTopicResult> {
  const topic = sanitizeForPrompt(params.topic, 200)
  if (topic.length < 3) {
    return { ok: false, error: 'Topic must be at least 3 characters', status: 400 }
  }

  // ── Step 1: live web research (Grok :online) ──
  const webResearchResult = await callOpenRouter(
    TOPIC_RESEARCH_SYSTEM_PROMPT,
    `Research this topic thoroughly: ${topic}`,
    { model: GROK_ONLINE_MODEL, temperature: 0.3, maxTokens: 4096 },
  )

  const webSources = parseAIResponse(webResearchResult)
  if (!webSources || !Array.isArray(webSources) || webSources.length === 0) {
    return {
      ok: false,
      error: 'Limited information found about this topic. Try a more specific description.',
      status: 400,
    }
  }

  // ── Step 2: synthesize a structured reference article ──
  const synthesisInput = `
Topic: ${topic}

## Web Research Results
${webSources
    .map(
      (s: Record<string, unknown>, i: number) => `
### Source ${i + 1}: ${s.title || 'Untitled'}
- Source: ${s.source_name || 'Unknown'}
- URL: ${s.url || 'N/A'}
- Summary: ${s.summary || ''}
- Key facts: ${Array.isArray(s.key_facts) ? s.key_facts.join('; ') : 'N/A'}
`,
    )
    .join('\n')}

Synthesize the above into a structured reference article about "${topic}".
`.trim()

  const synthesizedArticle = await callOpenRouter(TOPIC_SYNTHESIS_PROMPT, synthesisInput, {
    temperature: 0.4,
    maxTokens: 2048,
  })

  if (!synthesizedArticle || synthesizedArticle.length < 100) {
    return { ok: false, error: 'Topic synthesis failed. Please try again.', status: 500 }
  }

  // Title = first markdown H1; summary = the Overview section (or the opening paragraph).
  const titleMatch = synthesizedArticle.match(/^#\s+(.+)$/m)
  const articleTitle = titleMatch ? titleMatch[1].trim() : topic
  const afterTitle = synthesizedArticle.replace(/^#\s+.+$/m, '').trim()
  const overviewMatch = afterTitle.match(/## Overview\s*\n([\s\S]*?)(?=\n##|\n$)/i)
  const summary = overviewMatch ? overviewMatch[1].trim().slice(0, 300) : afterTitle.slice(0, 300)

  const sources = webSources
    .filter((s: Record<string, unknown>) => s.url && s.title)
    .slice(0, 5)
    .map((s: Record<string, unknown>) => ({
      url: s.url as string,
      title: s.title as string,
      source_name: (s.source_name as string) || 'Web',
    }))

  // ── Step 3: persist as a `news` source article ──
  const newsId = crypto.randomUUID()
  const safeId = Math.floor(Date.now() / 1000) + Math.floor(Math.random() * 1000)

  const { error: insertError } = await params.serviceClient.from('news').insert({
    id: safeId,
    news_id: newsId,
    title: articleTitle,
    summary,
    deep_research_article: synthesizedArticle,
    category: 'Business', // default — the generation pipeline doesn't gate on it
    'Geo region': 'Global',
    sources,
    date: new Date().toISOString(),
    trending_velocity: 'medium',
    editor_approved: true,
    source_type: 'user_topic',
    publisher_id: params.userId,
    search_keyword: topic,
  })

  if (insertError) {
    return { ok: false, error: 'Failed to save the researched article', status: 500 }
  }

  return {
    ok: true,
    article: {
      news_id: newsId,
      title: articleTitle,
      summary,
      deep_research_article: synthesizedArticle,
      sources,
    },
  }
}
