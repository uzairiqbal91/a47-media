/**
 * ENG-1527 (part B) — the chat's look-up into the knowledge shelf: keyword matches, word for word,
 * ranked, at most two passages from any one item, background-only, and scoped to one workspace.
 */
import { describe, expect, it } from 'vitest'

import { lookupTerms, rankPassages, searchKnowledge, LOOKUP_NOTE } from '../knowledge-lookup'

const guide = { title: 'Field guide.docx', kind: 'file' as const, sections: [
  { label: 'section 1', text: 'How we decide which school gets a lantern: we use the LAMP method. Listen to the head teacher first.' },
  { label: 'section 2', text: 'Who repairs a lantern when it breaks? Our field engineers repair it within a week.' },
] }
const note = { title: 'How we explain solar', kind: 'note' as const, sections: [{ label: 'note', text: 'We always explain solar with one school and the teacher.' }] }

describe('lookupTerms', () => {
  it('keeps words of two letters or more, lower case, once, without the common ones', () => {
    expect(lookupTerms('The LAMP method, the lamp — of it, and how')).toEqual(['lamp', 'method'])
    expect(lookupTerms('AI in KL')).toEqual(['ai', 'kl'])
  })
})

describe('rankPassages', () => {
  it('ranks sections by how many words they match and quotes them word for word', () => {
    const passages = rankPassages([guide, note], ['lamp', 'method', 'school'])
    expect(passages[0]).toEqual(expect.objectContaining({ item_title: 'Field guide.docx', location: 'section 1' }))
    expect(passages[0].text).toContain('we use the LAMP method')
    expect(passages.map((p) => p.item_title)).toContain('How we explain solar')
  })

  it('text with no spaces near the match keeps the matched word', () => {
    const noSpaces = { title: 'Scan.pdf', kind: 'file' as const, sections: [{ label: 'page 1', text: `${'x'.repeat(400)}warranty${'y'.repeat(50)} tail words here` }] }
    expect(rankPassages([noSpaces], ['warranty'])[0].text).toContain('warranty')
    const chinese = { title: '指南', kind: 'note' as const, sections: [{ label: 'note', text: `${'学校'.repeat(300)}太阳能灯${'学校'.repeat(300)}` }] }
    expect(rankPassages([chinese], ['太阳能灯'])[0].text).toContain('太阳能灯')
  })

  it('takes at most two passages from one item', () => {
    const long = { title: 'Big deck', kind: 'file' as const, sections: Array.from({ length: 5 }, (_, n) => ({ label: `slide ${n}`, text: `lantern slide ${n}` })) }
    expect(rankPassages([long], ['lantern'])).toHaveLength(2)
  })
})

describe('searchKnowledge', () => {
  function client(rows: unknown[] | null, error: unknown = null) {
    const calls: Array<[string, Record<string, unknown>]> = []
    return { client: { rpc: async (name: string, args: Record<string, unknown>) => { calls.push([name, args]); return { data: rows, error } } } as never, calls }
  }

  it('asks the database for this workspace\'s matching items only, and labels what it returns as background', async () => {
    const fake = client([guide])
    const result = await searchKnowledge(fake.client, 'ws-1', 'repairs')
    expect(fake.calls).toEqual([['search_knowledge_items', { p_workspace_id: 'ws-1', p_terms: ['repairs'], p_limit: 40 }]])
    expect(result).toMatchObject({ status: 'ok', count: 1, note: LOOKUP_NOTE })
    expect(result.passages[0].text).toContain('Our field engineers repair it')
  })

  it('a failed read is never reported as an empty shelf', async () => {
    const result = await searchKnowledge(client(null, { message: 'down' }).client, 'ws-1', 'lamp')
    expect(result.status).toBe('unavailable')
    expect(result.note).toMatch(/do not say it is empty/)
  })
})
