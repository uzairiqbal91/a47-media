/**
 * ENG-1526 (part B) — the suggestions panel: staff run the check and decide; an owner sees the
 * cards without buttons; a Voice card shows what changes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))

import { KnowledgeSuggestionsPanel } from '@/components/workspace/brand/KnowledgeSuggestionsPanel'

const voice = { id: 's1', target: 'voice', voicePassage: 'We lead with the technology.', fieldKey: null, fieldLabel: null, proposed: 'We lead with one child.', reason: 'The guide says never start with the technology.', evidenceQuote: 'We never start with the technology.', evidenceItemTitle: 'Field guide.docx', status: 'open', createdAt: 'now' }
let calls: Array<{ url: string; method: string; body: unknown }>

beforeEach(() => {
  calls = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url, method, body })
    if (method === 'GET') return new Response(JSON.stringify({ suggestions: [voice] }), { status: 200 })
    if (url.endsWith('/suggestions')) return new Response(JSON.stringify({ added: 1, suggestions: [voice] }), { status: 200 })
    return new Response(JSON.stringify({ suggestion: { ...voice, status: body.decision === 'accept' ? 'accepted' : 'dismissed' } }), { status: 200 })
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('KnowledgeSuggestionsPanel', () => {
  it('shows what a Voice change replaces, and staff can accept it', async () => {
    render(<KnowledgeSuggestionsPanel workspaceId="ws-1" isStaff />)
    const card = await screen.findByTestId('knowledge-suggestion')
    expect(card).toHaveTextContent('We lead with the technology.')
    expect(card).toHaveTextContent('We lead with one child.')
    expect(card).toHaveTextContent('From Field guide.docx')
    fireEvent.click(screen.getByTestId('knowledge-suggestion-accept'))
    await waitFor(() => expect(screen.queryByTestId('knowledge-suggestion')).toBeNull())
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: '/api/w/ws-1/knowledge/suggestions/s1', body: { decision: 'accept' } })
  })

  it('an owner sees the cards but cannot check or decide', async () => {
    render(<KnowledgeSuggestionsPanel workspaceId="ws-1" isStaff={false} />)
    await screen.findByTestId('knowledge-suggestion')
    expect(screen.queryByTestId('knowledge-suggestions-check')).toBeNull()
    expect(screen.queryByTestId('knowledge-suggestion-accept')).toBeNull()
    expect(screen.getByText(/Your account manager decides these/)).toBeInTheDocument()
  })
})
