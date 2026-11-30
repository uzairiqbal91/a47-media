/**
 * ENG-980 (PR 2) — the claim check reads the brand's own claims from the piece's SERVER-OWNED grounding
 * row only, of the same workspace, and masks only the sentences that are those claims.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import { loadBrandClaimsForOutput } from '@/lib/content/brand-claim-gate'
import { maskBrandClaims } from '@/lib/content/brand-claims'
import { buildOwnCopyArticle } from '@/lib/content/own-copy'
import { pieceReaderText, reviewBrandClaims, withKitClaims } from '@/lib/content/brand-claims-review'

const COFFEE = 'We make the best coffee in Dubai.'
const ownCopyNews = (workspaceId: string) => ({
  source_type: 'operator_copy',
  client_workspace_id: workspaceId,
  ...buildOwnCopyArticle(COFFEE, null, {
    key: 'k',
    conversation: 'c',
    brandClaims: { claims: [{ text: COFFEE, kind: 'opinion', origin: 'operator' }], checked: [] },
  }),
})

function client(result: { data: unknown; error: unknown } | 'throw') {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => {
      if (result === 'throw') throw new Error('offline')
      return result
    },
  }
  return { from: vi.fn(() => query) } as never
}

describe('loadBrandClaimsForOutput', () => {
  it('reads the claims from the grounding row of the same workspace', async () => {
    const row = { client_workspace_id: 'ws-1', runs: { news: ownCopyNews('ws-1') } }
    expect(await loadBrandClaimsForOutput(client({ data: row, error: null }), 'out-1')).toEqual([COFFEE])
  })

  it('a row of another workspace, an ordinary article, a failed read or no id: nothing is masked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await loadBrandClaimsForOutput(client({ data: { client_workspace_id: 'ws-2', runs: { news: ownCopyNews('ws-1') } }, error: null }), 'out-1')).toEqual([])
    expect(await loadBrandClaimsForOutput(client({ data: { client_workspace_id: 'ws-1', runs: { news: { source_type: 'user_topic', client_workspace_id: 'ws-1' } } }, error: null }), 'out-1')).toEqual([])
    expect(await loadBrandClaimsForOutput(client({ data: null, error: { message: 'boom' } }), 'out-1')).toEqual([])
    expect(await loadBrandClaimsForOutput(client('throw'), 'out-1')).toEqual([])
    expect(await loadBrandClaimsForOutput(client({ data: null, error: null }), null)).toEqual([])
  })
})

describe('ENG-980 PR 3 — the Brand Kit list joins the server-owned labels', () => {
  function kitClient(row: unknown, kit: string[], jurisdiction: string | null = null, alwaysChecked = false) {
    return {
      from: vi.fn((table: string) => {
        const data = table === 'content_outputs'
          ? row
          : table === 'client_workspaces'
            ? { name: 'Torchlight 10', brand_kits: { brand_claims: kit, brand_claims_always_checked: alwaysChecked } }
            : jurisdiction ? { jurisdiction } : null
        const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data, error: null }) }
        return query
      }),
    } as never
  }

  it('a routine piece (no own-copy row): its workspace\'s labelled kit claims; checked ones and regulated clients add none', async () => {
    const row = { client_workspace_id: 'ws-1', runs: { news: { source_type: 'user_topic', client_workspace_id: 'ws-1' } } }
    const kit = ['Torchlight 10 turns a news story into a carousel in under ten minutes.', 'We offer guaranteed returns.']
    expect(await loadBrandClaimsForOutput(kitClient(row, kit), 'out-1')).toEqual([kit[0]])
    expect(await loadBrandClaimsForOutput(kitClient(row, kit, 'AE-CMA'), 'out-1')).toEqual([])
  })

  it('ENG-980 fix-up — an always-checked brand (Aurum) skips nothing, even a label saved before the switch was on', async () => {
    const row = { client_workspace_id: 'ws-1', runs: { news: ownCopyNews('ws-1') } }
    expect(await loadBrandClaimsForOutput(kitClient(row, [COFFEE]), 'out-1')).toEqual([COFFEE])
    expect(await loadBrandClaimsForOutput(kitClient(row, [COFFEE], null, true), 'out-1')).toEqual([])
    // The review box shows the saved label as checked, not as an Opinion.
    expect(reviewBrandClaims(ownCopyNews('ws-1'), true)).toEqual({
      labelled: [],
      checked: [{ text: COFFEE, why: 'A regulated client: every claim is checked' }],
    })
    expect(reviewBrandClaims(ownCopyNews('ws-1'))?.labelled).toEqual([{ text: COFFEE, label: 'Opinion', origin: 'operator' }])
  })
})

describe('maskBrandClaims', () => {
  it('takes out only the sentences that ARE the claims', () => {
    expect(maskBrandClaims(`${COFFEE} The UAE banned imports.`, [COFFEE])).toEqual({ body: 'The UAE banned imports.', masked: 1 })
    // A longer sentence that only contains the claim is judged whole.
    expect(maskBrandClaims('We make the best coffee in Dubai and the UAE banned imports.', [COFFEE]).masked).toBe(0)
    expect(maskBrandClaims('Anything.', [])).toEqual({ body: 'Anything.', masked: 0 })
  })

  it('review round 1 — a near match is judged: a long claim with a fact tacked on, or a figure changed', () => {
    const claim = 'We roast two hundred kilos of fresh beans every single morning at our little cafe in Dubai for our loyal regulars.'
    expect(maskBrandClaims(claim, [claim]).masked).toBe(1)
    expect(maskBrandClaims(`${claim.slice(0, -1)} despite Brazil's export ban.`, [claim]).masked).toBe(0)
    expect(maskBrandClaims(claim.replace('hundred', 'thousand'), [claim]).masked).toBe(0)
    // The claim's words inside an EARLIER sentence are never cut out of it.
    const body = `Critics say ${COFFEE.toLowerCase()} ${COFFEE}`
    expect(maskBrandClaims(body, [COFFEE]).body).toBe(`Critics say ${COFFEE.toLowerCase()}`)
  })
})

describe('every publish-time claim check reads the server-owned labels (all four callers)', () => {
  const callers = [
    'src/app/api/content-feed/[id]/publish/route.ts',
    'src/app/api/social/wordpress/publish/route.ts',
    'src/lib/social/publish-headless.ts',
    'src/lib/agent/agent-tools.ts',
  ]
  it.each(callers)('%s passes brandClaims from loadBrandClaimsForOutput, never from the copy', (path) => {
    const source = readFileSync(join(process.cwd(), path), 'utf8')
    // ENG-2499 — a caller may judge through the per-request cache (ENG-2490): `checkClaimsOnce(cache, {`.
    const calls = source.split(/await checkClaims(?:Once\([^,()]+,\s*)?\(?\{/).slice(1).map((rest) => rest.slice(0, rest.indexOf('})')))
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call).toContain('brandClaims: await loadBrandClaimsForOutput(')
      expect(call).not.toMatch(/carousel_copy|copy_policy/)
    }
  })
})

describe('reviewBrandClaims — the review box, from the grounding row', () => {
  it('labels Opinion / Brand claim with where it came from, and says why a line stays checked', () => {
    const news = {
      source_type: 'operator_copy',
      ...buildOwnCopyArticle(`${COFFEE} Our coffee is better than Starbucks.`, null, {
        key: 'k',
        conversation: 'c',
        brandClaims: {
          claims: [{ text: COFFEE, kind: 'opinion', origin: 'operator' }],
          checked: [{ text: 'Our coffee is better than Starbucks.', reason: 'competitor', words: ['Starbucks'] }],
        },
      }),
    }
    expect(reviewBrandClaims(news)).toEqual({
      labelled: [{ text: COFFEE, label: 'Opinion', origin: 'operator' }],
      checked: [{ text: 'Our coffee is better than Starbucks.', why: 'It names a competitor' }],
    })
    expect(reviewBrandClaims({ source_type: 'user_topic' })).toBeNull()
    expect(reviewBrandClaims({ source_type: 'operator_copy', ...buildOwnCopyArticle(COFFEE, null, { key: 'k', conversation: 'c' }) })).toBeNull()
  })
})

describe('ENG-980 PR 3 — the review box shows a Brand Kit claim the piece carries word for word', () => {
  it('adds it as "from the Brand Kit"; a claim the piece does not carry, or carries changed, is not shown', () => {
    const kit = 'Torchlight 10 turns a news story into a carousel in under ten minutes.'
    const copy = { slides: [{ content: { headline: 'Faster mornings', body: kit } }], caption: 'Read more.' }
    expect(withKitClaims(null, [kit], pieceReaderText(copy, 'CAROUSEL_FORMAT'), ['Torchlight 10'])).toEqual({
      labelled: [{ text: kit, label: 'Brand claim', origin: 'brand_kit' }],
      checked: [],
    })
    expect(withKitClaims(null, [kit], pieceReaderText({ slides: [{ content: { body: kit.replace('ten', 'five') } }] }, null), ['Torchlight 10'])).toBeNull()
    // A text piece's body is read too.
    expect(withKitClaims(null, [kit], pieceReaderText(null, { content: { body: `Intro. ${kit}` } }), [])?.labelled).toHaveLength(1)
  })
})
