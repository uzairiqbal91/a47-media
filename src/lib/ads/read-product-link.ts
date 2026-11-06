/**
 * Reads one product link into ad facts. Same page reader and brief writer as
 * `/api/ai-videos/ugc-brief`. The photo copy stays on that route.
 */

import { callOpenRouter } from '@/lib/ai/openrouter'
import { readOperatorUrl } from '@/lib/ai/read-operator-url'
import { buildSeedanceEnhanceSystemPrompt } from '@/lib/ai/seedance-enhance-prompt'
import { PROMPT_ENHANCER_MODEL } from '@/lib/ai/text-models'
import {
  parseUgcAdBrief,
  ugcBriefRejectionReason,
  ugcBriefRepairUserPrompt,
  ugcBriefSystemPrompt,
  ugcBriefUserPrompt,
  ugcReadFailureMessage,
  type UgcAdBrief,
} from '@/lib/ai/ugc-ad-brief'
import { factsFromPageTitle, factsFromUgcBrief, type AdProductFacts } from '@/lib/ads/ads-from-product-link'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { createPastedLinkPageReader } from '@/lib/ingest/proxied-page-read'
import { withoutCredentials } from '@/lib/studio/product-size'
import { createServiceClient } from '@/lib/supabase/server'

const DIRECT_READ_TIMEOUT_MS = 15_000
const READ_BUDGET_MS = 60_000
const REPAIR_LATEST_MS = 60_000

export type ProductFactsResult = { ok: true; facts: AdProductFacts } | { ok: false; message: string }

function httpUrl(raw: string): string | null {
  const clean = withoutCredentials(raw.trim())
  if (!clean) return null
  try {
    const parsed = new URL(clean)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return clean
  } catch {
    return null
  }
}

export async function readProductFacts(url: string, publisherId: string): Promise<ProductFactsResult> {
  const pageUrl = httpUrl(url)
  if (!pageUrl) return { ok: false, message: ugcReadFailureMessage('invalid_url') }

  const rateLimit = checkRateLimit(`mcp:make-ad:${publisherId}`, 8, 60_000)
  if (!rateLimit.allowed) {
    return { ok: false, message: `Too many page reads. Try again in ${rateLimit.retryAfterSec} seconds. Nothing was charged.` }
  }

  const startedAt = Date.now()
  const service = await createServiceClient()
  const pageReader = createPastedLinkPageReader(
    { service, workspaceId: null, actorUserId: publisherId },
    'ugc_link_page_read',
  )
  const read = await readOperatorUrl(pageUrl, {
    trust: 'search',
    productPage: true,
    blockedPageReader: pageReader,
    timeoutMs: DIRECT_READ_TIMEOUT_MS,
    deadlineAt: Date.now() + READ_BUDGET_MS,
  })
  if (!read.ok) return { ok: false, message: ugcReadFailureMessage(read.reason, read.directReason) }

  const excerpt = read.source.excerpt?.trim() ?? ''
  if (!excerpt) return { ok: false, message: ugcReadFailureMessage('empty_body') }

  const title = read.source.candidate.title || read.source.candidate.source_name || 'Product page'
  const page = { title, excerpt }
  const system = ugcBriefSystemPrompt(buildSeedanceEnhanceSystemPrompt('2.5'))
  const write = (user: string) => callOpenRouter(system, user, {
    model: PROMPT_ENHANCER_MODEL,
    temperature: 0.2,
    maxTokens: 1800,
    timeout: 30_000,
    tag: 'ugc.brief',
  })

  let brief: UgcAdBrief | null = null
  try {
    let raw = await write(ugcBriefUserPrompt(page))
    brief = parseUgcAdBrief(raw)
    if (!brief && Date.now() - startedAt < REPAIR_LATEST_MS) {
      raw = await write(ugcBriefRepairUserPrompt(page, raw, ugcBriefRejectionReason(raw)))
      brief = parseUgcAdBrief(raw)
    }
  } catch {
    brief = null
  }

  if (brief) {
    const facts = factsFromUgcBrief(brief)
    if (facts) return { ok: true, facts }
  }
  const fromTitle = factsFromPageTitle(title)
  if (!fromTitle) {
    return { ok: false, message: 'The page was read, but it had no product name. Nothing was charged.' }
  }
  return { ok: true, facts: fromTitle }
}
