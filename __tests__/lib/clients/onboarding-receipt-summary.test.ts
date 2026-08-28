/**
 * The receipt's lines, which are the last thing read before someone repeats them to the client.
 *
 * Both defects fixed here are the same defect: a line that asserts more than the system did.
 *
 *   - "Their website" said "<url> — read for colours, typefaces and logo." whenever a URL was on
 *     file. It asserted a READ from the presence of an ADDRESS, so a client whose site could not be
 *     fetched at all was told we had taken their colours and typefaces off it.
 *
 *   - "Their voice" rendered the literal words "Card Summary" for every client since the receipt
 *     shipped. The old rule took the first line that was not a heading and did not start with `*`,
 *     and every Master Lens this generator produces opens with a `> **Card Summary**` blockquote.
 *
 * The voice fixture below is the real stored lens for a live client, not an invented one: the bug
 * only existed because the invented shape and the produced shape differed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const getCurrentLensVersion = vi.fn()
const getCurrentGuidelineVersion = vi.fn()
const getCurrentInterview = vi.fn()
const loadComplianceConfig = vi.fn()
const findWorkspaceMasterLensId = vi.fn()

vi.mock('@/lib/clients/lens-persistence', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/clients/lens-persistence')>()),
  getCurrentLensVersion: (...a: unknown[]) => getCurrentLensVersion(...a),
}))
vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({
  getCurrentGuidelineVersion: (...a: unknown[]) => getCurrentGuidelineVersion(...a),
}))
vi.mock('@/lib/clients/interview-persistence', () => ({
  getCurrentInterview: (...a: unknown[]) => getCurrentInterview(...a),
}))
vi.mock('@/lib/clients/compliance-config', () => ({
  loadComplianceConfig: (...a: unknown[]) => loadComplianceConfig(...a),
}))
vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: (...a: unknown[]) => findWorkspaceMasterLensId(...a),
  resolveApprovedLensVersion: vi.fn(),
}))

import { buildReceiptSummary } from '@/lib/clients/onboarding-receipt-summary'

const WS = '11111111-1111-4111-8111-111111111111'

/** Verbatim head of a real stored Master Lens. Every lens this generator makes opens like this. */
const REAL_LENS = `# Shahroz Personal Branding — Brand Voice & Editorial Profile

> **Card Summary**
> - **Tone:** Direct · Tactical · Evidence-backed
> - **Topics:** Sales Execution · AI Workflows · Cross-Functional Operations
> - **Audience:** Founders and decision-makers experiencing sales frustration
> - **Summary:** A practitioner's guide to sales, AI-enabled execution, and operational efficiency, written by someone who solved these problems first.

## Brand Voice

The voice is functional and direct.`

interface Script {
  websiteUrl?: string | null
  skipped?: string[]
  runStatus?: string | null
  lensMarkdown?: string | null
}

function makeClient(script: Script = {}): SupabaseClient {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      b.select = () => b
      b.eq = () => b
      b.order = () => b
      b.limit = () => b
      b.maybeSingle = async () =>
        table === 'brand_kit_ingest_runs'
          ? { data: script.runStatus ? { status: script.runStatus } : null, error: null }
          : {
              data: {
                content_language: 'en',
                content_languages: ['en'],
                website_url: script.websiteUrl ?? null,
                skipped_brand_sources: script.skipped ?? [],
              },
              error: null,
            }
      return b
    },
  } as unknown as SupabaseClient
}

const lineFor = async (script: Script, label: string): Promise<string> => {
  getCurrentLensVersion.mockResolvedValue(
    script.lensMarkdown === null
      ? null
      : { versionId: 'v1', jsonPayload: { master_lens_md: script.lensMarkdown ?? REAL_LENS } },
  )
  const items = await buildReceiptSummary(makeClient(script), WS)
  return items.find((i) => i.label === label)!.value
}

beforeEach(() => {
  vi.clearAllMocks()
  getCurrentGuidelineVersion.mockResolvedValue(null)
  getCurrentInterview.mockResolvedValue(null)
  loadComplianceConfig.mockResolvedValue({ jurisdiction: null, approvers: [] })
  // Short-circuits the writing-limits branch, which is not what this file is about.
  findWorkspaceMasterLensId.mockResolvedValue({ ok: false })
})

describe('Their voice', () => {
  it('renders the summary sentence, not the words "Card Summary"', async () => {
    const value = await lineFor({}, 'Their voice')

    expect(value).toBe(
      "A practitioner's guide to sales, AI-enabled execution, and operational efficiency, written by someone who solved these problems first.",
    )
    expect(value).not.toContain('Card Summary')
  })

  it('shows no markdown syntax to the operator', async () => {
    const value = await lineFor({}, 'Their voice')

    // The receipt is plain text on screen; `**` and `>` reaching it is the bug's signature.
    expect(value).not.toMatch(/[*>#`]/)
  })

  it('falls back to the first real sentence when a lens has no summary card', async () => {
    const value = await lineFor(
      { lensMarkdown: '# A Title\n\n## Brand Voice\n\n> **Note:** the voice is warm and plain.' },
      'Their voice',
    )

    expect(value).toBe('Note: the voice is warm and plain.')
  })

  it('skips a bare label rather than showing it as the voice', async () => {
    const value = await lineFor(
      { lensMarkdown: '# Title\n\n> **Card Summary**\n\nThey write like a trade reporter.' },
      'Their voice',
    )

    expect(value).toBe('They write like a trade reporter.')
  })

  it('says so plainly when no lens exists', async () => {
    const value = await lineFor({ lensMarkdown: null }, 'Their voice')

    expect(value).toBe('Not built yet.')
  })
})

describe('Their website', () => {
  const URL = 'https://www.linkedin.com/in/someone/'

  it('does NOT claim a read when the read failed', async () => {
    const value = await lineFor({ websiteUrl: URL, runStatus: 'failed' }, 'Their website')

    expect(value).toContain('we could not read it')
    expect(value).not.toContain('read for colours')
  })

  it('does NOT claim a read when the operator skipped the source', async () => {
    const value = await lineFor(
      { websiteUrl: URL, runStatus: 'failed', skipped: ['website'] },
      'Their website',
    )

    expect(value).toContain('skipped')
    expect(value).not.toContain('read for colours')
  })

  it('does NOT claim a read when nothing ever started one', async () => {
    const value = await lineFor({ websiteUrl: URL, runStatus: null }, 'Their website')

    expect(value).toContain('nothing has read it yet')
    expect(value).not.toContain('read for colours')
  })

  it('claims the read only when a read actually completed', async () => {
    const value = await lineFor({ websiteUrl: URL, runStatus: 'completed' }, 'Their website')

    expect(value).toBe(`${URL} — read for colours, typefaces and logo.`)
  })

  it('counts a partial read as read — the colours it exists for are stored', async () => {
    const value = await lineFor({ websiteUrl: URL, runStatus: 'partial' }, 'Their website')

    expect(value).toContain('read for colours')
  })

  it('says a read is still running rather than claiming it finished', async () => {
    const value = await lineFor({ websiteUrl: URL, runStatus: 'running' }, 'Their website')

    expect(value).toContain('still being read')
  })

  it('still says so when no website was given at all', async () => {
    const value = await lineFor({ websiteUrl: null }, 'Their website')

    expect(value).toBe('None given. Nothing was read.')
  })
})
