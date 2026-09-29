/**
 * ENG-890 follow-up (PR #1247 review, round 3 findings 4, 7, 11 and 14) — what a research result must
 * say about background it does not cover and an article it replaced, through EVERY layer to the model.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  backgroundNotResearchedFields,
  loadReplacedArticle,
  replacedResearchFields,
} from '@/lib/agent/research-result-notes'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'

const ORIGIN = 'Top Glove founding history and origin story'

describe('the blocks', () => {
  it('background_not_researched lists each part with its own reason, and tells the agent not to claim it', () => {
    const fields = backgroundNotResearchedFields([
      { part: 'Company background', reason: 'not_asked' },
      { part: ORIGIN, reason: 'out_of_time' },
    ])
    expect(fields.background_not_researched?.parts).toEqual([
      { part: 'Company background', reason: 'not_asked' },
      { part: ORIGIN, reason: 'out_of_time' },
    ])
    expect(fields.background_not_researched?.note).toContain('"Company background" (the operator did not ask for it)')
    expect(fields.background_not_researched?.note).toContain('ran out of time or budget after the main topic')
    expect(fields.background_not_researched?.note).toContain('Do not say the piece covers them')
    expect(backgroundNotResearchedFields([])).toEqual({})
  })

  it('replaced_research names the earlier article and the one-article rule', () => {
    expect(replacedResearchFields({ articleId: 'a1', title: 'Top Glove founding history' }).replaced_research?.note)
      .toBe('This replaces the article researched earlier this turn ("Top Glove founding history"); a piece is built from ONE article, so the earlier research is not in anything generated next. Never tell the operator it is.')
    expect(replacedResearchFields(undefined)).toEqual({})
  })

  it('the replaced article is the turn\'s earlier one only — never itself — with its title read back', async () => {
    const client = { from: vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { title: 'Top Glove origin' } }) }) }) })) }
    expect(await loadReplacedArticle(client, 'earlier', 'new')).toEqual({ articleId: 'earlier', title: 'Top Glove origin' })
    expect(await loadReplacedArticle(client, 'same', 'same')).toBeUndefined()
    expect(await loadReplacedArticle(client, null, 'new')).toBeUndefined()
    const failing = { from: () => { throw new Error('down') } }
    expect(await loadReplacedArticle(failing, 'earlier', 'new')).toEqual({ articleId: 'earlier', title: '' })
  })
})

describe('every layer between a producer and the model keeps them', () => {
  const registration = getAgentToolRegistration('research_topic')!

  it('the output schema and the safe projection pass both blocks through to the model', () => {
    const rendered = registration.renderSafeResult({
      success: true,
      data: {
        article_id: 'a2',
        title: 'Top Glove FY2026 results',
        summary: 'Profit rose.',
        source_count: 0,
        sources: [],
        ...backgroundNotResearchedFields([{ part: ORIGIN, reason: 'not_asked' }]),
        ...replacedResearchFields({ articleId: 'a1', title: 'Top Glove founding history' }),
      },
    }) as { data: Record<string, unknown> }
    expect(rendered.data.background_not_researched).toMatchObject({ parts: [{ part: ORIGIN, reason: 'not_asked' }] })
    expect(rendered.data.replaced_research).toMatchObject({ title: 'Top Glove founding history' })
  })

  it('both durable checkpoints declare them (strict schemas: an undeclared key would fail the operation)', () => {
    const fields = {
      backgroundNotResearched: [{ part: ORIGIN, reason: 'out_of_time' }],
      replacedArticle: { articleId: 'a1', title: 'Top Glove founding history' },
    }
    const research = registration.operationCheckpoints.research.schema
    const persist = registration.operationCheckpoints.persist_article.schema
    expect(research.safeParse({ articleId: 'a2', sourceIds: [], ...fields }).success).toBe(true)
    expect(persist.safeParse({ articleId: 'a2', ...fields }).success).toBe(true)
    expect(research.safeParse({ articleId: 'a2', sourceIds: [], backgroundNotResearched: [{ part: ORIGIN, reason: 'made_up' }] }).success).toBe(false)
  })
})
