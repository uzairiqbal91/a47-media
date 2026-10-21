/**
 * ENG-1525 — Brand Setup › Knowledge: the shelf's list, its switches and deletes, the paste box, and
 * the one sentence a review-only guest sees instead (without the shelf ever being fetched for them).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('@/lib/knowledge/upload-shelf-file', () => ({ uploadShelfFile: vi.fn() }))

import { KnowledgeScreen, itemMeta } from '@/components/workspace/brand/KnowledgeScreen'
import type { KnowledgeItemSummary } from '@/lib/knowledge/knowledge-shelf'

const item = (over: Partial<KnowledgeItemSummary>): KnowledgeItemSummary => ({
  id: crypto.randomUUID(),
  kind: 'note',
  fileKind: null,
  title: 'A note',
  preview: 'A note',
  charCount: 120,
  pageCount: null,
  truncated: false,
  sourceUrl: null,
  postedAt: null,
  isEnabled: true,
  createdAt: '2026-10-21T08:00:00Z',
  ...over,
})

let calls: Array<{ url: string; method: string; body: unknown }> = []
let listed: KnowledgeItemSummary[] = []

beforeEach(() => {
  calls = []
  listed = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url, method, body })
    if (method === 'GET' && url.includes('/brief')) {
      return new Response(JSON.stringify({ current: null, versions: [], building: false, outOfDate: false, error: null }), { status: 200 })
    }
    if (method === 'GET') return new Response(JSON.stringify({ items: listed }), { status: 200 })
    if (method === 'POST' && url.endsWith('/knowledge')) {
      return new Response(JSON.stringify({ item: item({ kind: body.kind, title: body.text.slice(0, 20), preview: body.text }) }), { status: 200 })
    }
    if (method === 'PATCH') return new Response(JSON.stringify({ item: item({ isEnabled: body.isEnabled }) }), { status: 200 })
    if (method === 'DELETE') return new Response(JSON.stringify({ ok: true }), { status: 200 })
    return new Response('{}', { status: 500 })
  }))
})

afterEach(() => vi.unstubAllGlobals())

describe('KnowledgeScreen', () => {
  it('a review-only guest sees one sentence, and the shelf is never fetched', () => {
    render(<KnowledgeScreen workspaceId="ws-1" canUse={false} />)
    expect(screen.getByTestId('knowledge-private')).toHaveTextContent('private to the client\'s owner and the A47 team')
    expect(calls).toHaveLength(0)
  })

  it('lists items in groups, with long groups folded to five', async () => {
    listed = [
      item({ kind: 'file', fileKind: 'pdf', title: 'Profile.pdf', pageCount: 2 }),
      ...Array.from({ length: 7 }, (_, n) => item({ kind: 'post', title: `Post ${n}`, postedAt: '2026-10-14T06:00:00Z' })),
    ]
    render(<KnowledgeScreen workspaceId="ws-1" canUse />)
    const posts = await screen.findByTestId('knowledge-group-post')
    expect(within(posts).getAllByTestId('knowledge-item')).toHaveLength(5)
    fireEvent.click(within(posts).getByText('Show all 7'))
    expect(within(posts).getAllByTestId('knowledge-item')).toHaveLength(7)
    expect(screen.getByTestId('knowledge-group-file')).toHaveTextContent('PDF · 2 pages')
  })

  it('switching an item off sends the change and shows it off', async () => {
    const note = item({ title: 'Founders' })
    listed = [note]
    render(<KnowledgeScreen workspaceId="ws-1" canUse />)
    fireEvent.click(await screen.findByTestId('knowledge-item-switch'))
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')).toMatchObject({ url: `/api/w/ws-1/knowledge/${note.id}`, body: { isEnabled: false } }))
    expect(screen.getByTestId('knowledge-item')).toHaveAttribute('data-enabled', 'false')
  })

  it('delete asks first, and only then deletes', async () => {
    listed = [item({ title: 'Old note' })]
    render(<KnowledgeScreen workspaceId="ws-1" canUse />)
    fireEvent.click(await screen.findByTestId('knowledge-item-delete'))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    fireEvent.click(screen.getByTestId('knowledge-delete-confirm'))
    await waitFor(() => expect(screen.queryByTestId('knowledge-item')).toBeNull())
    expect(calls.filter((c) => c.method === 'DELETE')).toHaveLength(1)
  })

  it('itemMeta says what a row is, how big, and when', () => {
    expect(itemMeta(item({ kind: 'file', fileKind: 'pptx', pageCount: 1, charCount: 1234, truncated: true }))).toBe('PPTX · 1 slide · 1,234 characters · only the first part was read · added 21 Oct 2026')
    expect(itemMeta(item({ kind: 'post', charCount: 80, postedAt: '2026-10-14T06:00:00Z' }))).toBe('80 characters · posted 14 Oct 2026')
  })
})
