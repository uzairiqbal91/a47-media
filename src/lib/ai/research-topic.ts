import type { SupabaseClient } from '@supabase/supabase-js'
import {
  callOpenRouter,
  parseAIResponse,
  sanitizeForPrompt,
  GROK_SEARCH_MODEL,
  TOPIC_RESEARCH_SYSTEM_PROMPT,
  TOPIC_SYNTHESIS_PROMPT,
} from '@/lib/ai'
import { resolveSourceImageUrl } from '@/lib/content/source-image'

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
 *
 * ─── Search backend: Tavily primary, Grok fallback ───
 *
 * Step 1 (find sources) runs on Tavily — a dedicated search API — when `TAVILY_API_KEY` is set, and
 * falls back to Grok's `:online` plugin otherwise. An LLM's built-in search is convenient but brittle:
 * xAI silently deprecated the pinned Grok model and every search path 404'd at once. Tavily is more
 * predictable, and the fallback means the feature keeps working with no key and upgrades the moment
 * one is added.
 */

/** A web source in the shape the synthesis step consumes, from either backend. */
export interface WebSource {
  title: string
  url: string
  summary?: string
  source_name?: string
  /** Publish date (ISO 8601 or RFC 2822), when the backend supplies one. Drives the "· Nh ago"
   *  freshness chip (#360.1). Present for Tavily `news` results and Grok sources that carry a date;
   *  absent for Tavily `general` (which never returns it) — the chip then renders no suffix. */
  published_date?: string
  key_facts?: string[]
}

export interface ResearchedArticle {
  news_id: string
  title: string
  summary: string
  deep_research_article: string
  sources: Array<{ url: string; title: string; source_name: string; published_date?: string }>
}

export type ResearchTopicResult =
  | { ok: true; article: ResearchedArticle }
  | { ok: false; error: string; status: number }

const TAVILY_ENDPOINT = 'https://api.tavily.com/search'

/** A readable source name from a URL host (e.g. `https://www.reuters.com/…` → "reuters.com"). */
function sourceNameFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return 'Web'
  }
}

/**
 * Tavily search — the PRIMARY backend when `TAVILY_API_KEY` is set. Returns null when the key is
 * absent OR the call fails, so the caller falls back to Grok. Never throws.
 *
 * `topic` is per-caller (#360.1): the agent's `research_topic` tool uses `'news'` — it is a
 * "find a trending story" tool, so a news-biased, recency-focused corpus is the intended shape, and
 * Tavily returns `published_date` on `news` results (verified: 8/8, vs 0/8 on `general`) which drives
 * the freshness chip. Brand deep-research (`searchWeb`) keeps `'general'`: it gathers competitor /
 * audience / positioning pages, where news-only would be wrong. So the recall shift is confined to
 * the research tool, not the whole feature.
 */
async function tavilySearch(
  query: string,
  topic: 'general' | 'news' = 'general',
): Promise<WebSource[] | null> {
  const key = process.env.TAVILY_API_KEY
  if (!key) return null
  try {
    const resp = await fetch(TAVILY_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        query,
        search_depth: 'advanced',
        max_results: 8,
        topic,
      }),
    })
    if (!resp.ok) return null
    const data = (await resp.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string; published_date?: string }>
    }
    const sources: WebSource[] = (data.results ?? [])
      .filter((r) => r.url && r.title)
      .map((r) => ({
        title: r.title as string,
        url: r.url as string,
        summary: r.content ?? '',
        source_name: sourceNameFromUrl(r.url as string),
        // Only present on `news` results — omit (not empty-string) so the chip renders no suffix.
        ...(r.published_date ? { published_date: r.published_date } : {}),
        key_facts: [],
      }))
    return sources.length > 0 ? sources : null
  } catch {
    return null
  }
}

/** Grok `:online` web research fallback — parses the model's JSON source list. Null if unparseable. */
async function grokSearch(topic: string): Promise<WebSource[] | null> {
  const raw = await callOpenRouter(
    TOPIC_RESEARCH_SYSTEM_PROMPT,
    `Research this topic thoroughly: ${topic}`,
    { model: GROK_SEARCH_MODEL, temperature: 0.3, maxTokens: 4096 },
  )
  const parsed = parseAIResponse(raw)
  if (!parsed || !Array.isArray(parsed) || parsed.length === 0) return null
  return parsed as WebSource[]
}

/**
 * The shared web-search primitive — Tavily primary, Grok `:online` fallback — WITHOUT the
 * news-article persistence `researchTopicToArticle` layers on top. Brand deep-research (O5) reuses
 * exactly this backend (the plan's "web via research_topic, Tavily + GROK_SEARCH_MODEL") to gather
 * competitors / audience / positioning with citations, then merges the findings into the guideline
 * instead of writing a `news` row. Never throws; returns [] when both backends come up empty.
 */
export async function searchWeb(query: string): Promise<WebSource[]> {
  const q = sanitizeForPrompt(query, 200)
  if (q.length < 3) return []
  // `tavilySearch` swallows its own failures (→ null), but `grokSearch` calls the model unguarded,
  // so a provider error there would escape and make the "Never throws" contract above a lie — and
  // its caller (the brand deep-research sweep) would lose every source it had already gathered.
  // Make the contract true here rather than inside `grokSearch`, which a pre-existing caller
  // (`researchTopicToArticle`) relies on for its own error handling.
  try {
    const sources = (await tavilySearch(q)) ?? (await grokSearch(q))
    return sources ?? []
  } catch (err) {
    console.warn('[searchWeb] both backends failed — returning no sources', {
      error: (err as Error).message,
    })
    return []
  }
}

export async function researchTopicToArticle(params: {
  topic: string
  userId: string
  serviceClient: SupabaseClient
}): Promise<ResearchTopicResult> {
  const topic = sanitizeForPrompt(params.topic, 200)
  if (topic.length < 3) {
    return { ok: false, error: 'Topic must be at least 3 characters', status: 400 }
  }

  // ── Step 1: live web research — Tavily primary (news topic → dated results), Grok :online fallback ──
  const webSources = (await tavilySearch(topic, 'news')) ?? (await grokSearch(topic))
  if (!webSources || webSources.length === 0) {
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
      (s, i) => `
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
    .filter((s) => s.url && s.title)
    .slice(0, 5)
    .map((s) => ({
      url: s.url,
      title: s.title,
      source_name: s.source_name || sourceNameFromUrl(s.url),
      // Carried through to the citation chip's freshness label (#360.1); omitted when absent.
      ...(s.published_date ? { published_date: s.published_date } : {}),
    }))

  // ── Step 3: persist as a `news` source article ──
  // Persist FIRST, then backfill the source hero photo below. The source-image cascade can take real
  // wall-clock (bounded, but still seconds), and this runs inside a request with a serverless ceiling
  // (e.g. POST /api/search/topic, maxDuration=120). Saving the just-synthesized article before the
  // cascade guarantees a slow/hostile source set can never strand the paid LLM work unsaved.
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

  // Source hero photo (#hero-from-source): the article is now safely saved, so backfill best-effort.
  // Walk the cited sources for the first real share photo (og:image) and set `image_scrape_url` — the
  // hero-image step prefers this real photo (watermarked) over an AI illustration and falls back to AI
  // when it's null. A failure/timeout here never affects the saved article.
  try {
    const imageScrapeUrl = await resolveSourceImageUrl(sources)
    if (imageScrapeUrl) {
      await params.serviceClient
        .from('news')
        .update({ image_scrape_url: imageScrapeUrl })
        .eq('id', safeId)
    }
  } catch (err) {
    console.warn('[research-topic] source-image backfill failed (non-fatal):', err)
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
