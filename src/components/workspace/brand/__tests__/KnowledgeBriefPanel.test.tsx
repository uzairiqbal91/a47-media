/**
 * ENG-1526 — the knowledge brief panel: the brief, its status, the facts to confirm (confirm is
 * staff only), editing as a new version, and the out-of-date line for a person's edit.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))

import { KnowledgeBriefPanel } from '@/components/workspace/brand/KnowledgeBriefPanel'

const fact = { id: 'fabc', claim: 'Torchlight has lit 1,000 schools since 2019.', kind: 'milestone', itemId: 'i1', itemTitle: 'Pitch deck.pptx', quote: 'We have lit 1,000 schools since 2019.', status: 'open' }
let view: Record<string, unknown>
let calls: Array<{ url: string; method: string; body: unknown }>

beforeEach(() => {
  calls = []
  view = {
    current: { id: 'v2', versionNumber: 2, origin: 'generated', createdAt: '2026-10-21T10:00:00Z', itemCount: 4, bodyMd: '## What they stand for\nLight for every classroom.', facts: [fact] },
    versions: [{ id: 'v2', versionNumber: 2, origin: 'generated', createdAt: '2026-10-21T10:00:00Z', itemCount: 4 }, { id: 'v1', versionNumber: 1, origin: 'generated', createdAt: '2026-10-21T09:00:00Z', itemCount: 3 }],
    building: false,
    outOfDate: false,
    error: null,
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ url, method, body })
    if (method === 'GET') return new Response(JSON.stringify(view), { status: 200 })
    if (method === 'PUT') return new Response(JSON.stringify({ versionNumber: 3, view: { ...view, current: { ...(view.current as object), versionNumber: 3, origin: 'edited', bodyMd: body.bodyMd } } }), { status: 200 })
    if (url.includes('/facts/')) return new Response(JSON.stringify({ fact: { ...fact, status: body.decision === 'confirm' ? 'added' : 'dismissed' } }), { status: 200 })
    return new Response(JSON.stringify({ building: true }), { status: 202 })
  }))
})

afterEach(() => vi.unstubAllGlobals())

describe('KnowledgeBriefPanel', () => {
  it('shows the brief, which version it is, and the facts to confirm', async () => {
    render(<KnowledgeBriefPanel workspaceId="ws-1" isStaff shelfVersion={0} />)
    expect(await screen.findByTestId('knowledge-brief-body')).toHaveTextContent('Light for every classroom.')
    expect(screen.getByTestId('knowledge-brief-status')).toHaveTextContent('Version 2 · written from 4 items')
    expect(within(screen.getByTestId('knowledge-fact')).getByText(/From Pitch deck.pptx/)).toBeInTheDocument()
    expect(screen.getByTestId('knowledge-brief-history')).toHaveTextContent('Earlier versions (1)')
  })

  it('a client owner may dismiss a fact but not confirm one', async () => {
    render(<KnowledgeBriefPanel workspaceId="ws-1" isStaff={false} shelfVersion={0} />)
    await screen.findByTestId('knowledge-fact')
    expect(screen.queryByTestId('knowledge-fact-confirm')).toBeNull()
    expect(screen.getByText('Your account manager confirms facts.')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('knowledge-fact-dismiss'))
    await waitFor(() => expect(screen.queryByTestId('knowledge-fact')).toBeNull())
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: '/api/w/ws-1/knowledge/brief/facts/fabc', body: { decision: 'dismiss' } })
  })

  it('staff add a fact to Confirmed facts in one click', async () => {
    render(<KnowledgeBriefPanel workspaceId="ws-1" isStaff shelfVersion={0} />)
    fireEvent.click(await screen.findByTestId('knowledge-fact-confirm'))
    await waitFor(() => expect(screen.getByTestId('knowledge-facts')).toHaveTextContent('1 added to Confirmed facts.'))
  })

  it('an edit is saved as a new version, from the version it started from', async () => {
    render(<KnowledgeBriefPanel workspaceId="ws-1" isStaff shelfVersion={0} />)
    fireEvent.click(await screen.findByTestId('knowledge-brief-edit'))
    fireEvent.change(screen.getByLabelText('Knowledge brief'), { target: { value: '## Mine\nOur own words.' } })
    fireEvent.click(screen.getByTestId('knowledge-brief-save'))
    await waitFor(() => expect(screen.getByTestId('knowledge-brief-status')).toHaveTextContent('Version 3 · edited by a person'))
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ bodyMd: '## Mine\nOur own words.', basedOnVersion: 2 })
  })

  it('a person\'s edit the shelf has moved past says so, and offers Rebuild', async () => {
    view = { ...view, outOfDate: true, current: { ...(view.current as object), origin: 'edited' } }
    render(<KnowledgeBriefPanel workspaceId="ws-1" isStaff shelfVersion={0} />)
    expect(await screen.findByTestId('knowledge-brief-status')).toHaveTextContent('The shelf changed since this was edited')
    fireEvent.click(screen.getByTestId('knowledge-brief-rebuild'))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ action: 'rebuild' }))
  })
})
