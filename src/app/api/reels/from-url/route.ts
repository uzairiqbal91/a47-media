import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { validateExternalURL } from '@/lib/net/safe-fetch'
import { extractText } from '@/lib/net/extract-text'
import { scoreSuitability } from '@/lib/ai/reel/score-suitability'
import { writeExplainerScript } from '@/lib/ai/reel/write-explainer-script'
import { checkRateLimit } from '@/lib/api/rate-limit'

// Paper-Explainer URL front door (U2): paste a news URL → clean article text. SSRF-guarded fetch
// + HTML→text extraction (reuses the RAG extractor). No spend, no row — this only reads the page.
// Later units chain a suitability gate (U3) and the 7-beat script (U4) on top of this text.
// 180s (not 60): a slow article fetch + scoreSuitability + writeExplainerScript (a Sonnet call
// that can run 10–30s under the default retry budget) run sequentially, so 60s risked a raw
// platform 504 instead of the crafted 422/502 JSON error paths below.
export const maxDuration = 180

// Below this the extraction is effectively empty (anti-bot 403 pages return a few bytes) — not
// enough to build an explainer from.
const MIN_ARTICLE_CHARS = 200

const bodySchema = z.object({
  url: z.string().trim().url('Enter a valid article URL'),
})

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  // This route runs a page fetch + 2 LLM calls with NO credit charge (issue #295) — cap per-user
  // burst so it can't be looped to burn provider budget. 8/min is generous for the review flow.
  const rl = checkRateLimit(`reels:from-url:${user.id}`, 8, 60_000)
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'Too many requests — please wait a moment and try again.' },
      { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
    )
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  }
  const { url } = parsed.data

  // SSRF guard (blocks private/link-local/metadata hosts) — throws on a disallowed URL.
  try {
    validateExternalURL(url)
  } catch {
    return NextResponse.json({ error: 'That URL isn’t allowed' }, { status: 400 })
  }

  let articleText: string
  let title: string | undefined
  try {
    const { text, metadata } = await extractText('url', url)
    articleText = text.trim()
    const rawTitle = metadata['title']
    title = typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim() : undefined
  } catch (err) {
    console.error('[reels/from-url] extract failed:', err instanceof Error ? err.message : err)
    return NextResponse.json(
      { error: 'Couldn’t read that page — some sites block automated access. Try a different article URL.' },
      { status: 422 },
    )
  }

  if (articleText.length < MIN_ARTICLE_CHARS) {
    return NextResponse.json(
      { error: 'That page had too little readable text to make an explainer.' },
      { status: 422 },
    )
  }

  // Layer-0.5 suitability gate (U3) — reject a dud (no numbers/conflict/stakes) BEFORE any
  // script/still/clip spend. One cheap classifier call; fails open so a hiccup never blocks.
  const suitability = await scoreSuitability(articleText)
  if (!suitability.ok) {
    return NextResponse.json({ error: suitability.reason, suitability }, { status: 422 })
  }

  // News → 7-beat script (U4). One script-only LLM call; no image/video spend. The user reviews
  // this before generation (like the reel plan review); the cutsheet + assets come later (U5+).
  let script: string
  try {
    // ENG-126 U8 — the voiceover seam. This route is publisher-scoped and carries no
    // `client_workspace_id`, so the workspace declaration and R27 kill switch genuinely do not
    // apply here; `null` says so explicitly rather than by omission.
    const written = await writeExplainerScript(articleText, {
      clientWorkspaceId: null,
      slopFilterClient: supabase,
    })
    script = written.script
  } catch (err) {
    console.error('[reels/from-url] script failed:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Couldn’t draft a script from that article — please retry.' }, { status: 502 })
  }

  return NextResponse.json({ url, title, articleText, suitability, script })
}
