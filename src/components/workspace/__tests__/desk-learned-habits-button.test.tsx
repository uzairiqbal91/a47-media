import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { resetHabitRemovalsForTests } from '../habit-removal'

const viewer = { isExternalUser: false }
const requestChatOpen = vi.fn()

vi.mock('../WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws-1', name: 'Acme' },
    isStaffViewer: false,
    isExternalUser: viewer.isExternalUser,
    requestChatOpen,
  }),
}))

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))

import { toast } from 'sonner'

import { DeskLearnedHabitsButton } from '../DeskLearnedHabitsButton'
import { LearnedHabitList } from '../LearnedHabitList'

const HABIT = {
  id: '33333333-3333-4333-8333-333333333333',
  rule_text: 'Default to a LinkedIn carousel, and keep the opening line short enough that it still fits when the panel clamps it to two lines for the desk.',
  signature: 'default_format_linkedin',
  source: 'explicit',
  created_at: '2026-10-18T12:00:00.000Z',
  conversation_id: '44444444-4444-4444-8444-444444444444',
  in_prompt: true,
}

describe('DeskLearnedHabitsButton', () => {
  beforeEach(() => {
    viewer.isExternalUser = false
    requestChatOpen.mockReset()
    resetHabitRemovalsForTests()
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (method === 'DELETE') return new Response(JSON.stringify({ ok: true }), { status: 200 })
      if (method === 'PATCH') return new Response(JSON.stringify({ ok: true }), { status: 200 })
      return new Response(JSON.stringify({ preferences: [HABIT] }), { status: 200 })
    }))
  })

  afterEach(() => {
    resetHabitRemovalsForTests()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('shows what the last learning run added, merged, and dropped', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      preferences: [HABIT],
      last_run: { kind: 'dream', created_at: '2026-10-26T05:00:00.000Z', added: 1, merged: 2, dropped: 4 },
    }), { status: 200 })))
    render(<DeskLearnedHabitsButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'What this desk has learned' }))
    expect(await screen.findByText('Last overnight run: 1 added, 2 merged, 4 dropped.')).toBeInTheDocument()
  })

  it('shows a learned count to a non-staff desk user', async () => {
    render(<DeskLearnedHabitsButton />)
    const opener = await screen.findByRole('button', { name: 'What this desk has learned' })
    await waitFor(() => expect(opener).toHaveTextContent('Learned (1)'))
  })

  it('groups the habit, clamps the line, and opens the source chat', async () => {
    render(<DeskLearnedHabitsButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'What this desk has learned' }))
    expect(await screen.findByRole('heading', { name: 'In the prompt' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Saved, not used' })).toBeNull()
    const told = screen.getByText('You told it')
    expect(told.className).toContain('bg-primary')
    expect(told.className).toContain('text-primary-foreground')
    const text = screen.getByRole('button', { name: /Default to a LinkedIn carousel/ })
    expect(text.className).toContain('line-clamp-2')
    fireEvent.click(text)
    expect(text.className).not.toContain('line-clamp-2')
    const when = screen.getByTitle(/2026/)
    expect(when.textContent).toMatch(/ago/)
    fireEvent.click(screen.getByRole('button', { name: 'Open source chat' }))
    expect(requestChatOpen).toHaveBeenCalledWith(expect.objectContaining({
      conversationId: HABIT.conversation_id,
    }))
  })

  it('undoes a remove before the habit is deleted, then removes it when the window passes', async () => {
    render(<DeskLearnedHabitsButton />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'What this desk has learned' })).toHaveTextContent('Learned (1)'))
    fireEvent.click(screen.getByRole('button', { name: 'What this desk has learned' }))
    expect(await screen.findByRole('button', { name: 'Remove' })).toBeInTheDocument()

    vi.useFakeTimers()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(toast).toHaveBeenCalledWith('Habit removed', expect.objectContaining({
      style: expect.objectContaining({
        background: 'var(--editorial-ink)',
        color: 'var(--editorial-bg)',
      }),
      actionButtonStyle: expect.objectContaining({
        background: 'var(--editorial-rust)',
        color: '#ffffff',
      }),
    }))
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument()

    const fetchMock = vi.mocked(fetch)
    const deletes = () => fetchMock.mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === 'DELETE')
    expect(deletes()).toHaveLength(0)

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(deletes()).toHaveLength(1)
    expect(String(deletes()[0]?.[0])).toContain(`/api/clients/ws-1/chat-preferences/${HABIT.id}`)
    expect(screen.getByRole('button', { name: 'What this desk has learned' })).toHaveTextContent('Learned (0)')
  })

  it('lists pending habits for review and names the last run', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      if (method === 'POST') return new Response(JSON.stringify({ ok: true }), { status: 200 })
      return new Response(JSON.stringify({
        preferences: [{ ...HABIT, review_status: 'pending' }],
        last_run: {
          kind: 'dream',
          created_at: '2026-10-26T05:00:00.000Z',
          added_count: 1,
          merged_count: 1,
          dropped_count: 1,
          added: [{ id: 'a', rule_text: 'Use a carousel.' }],
          merged: [{
            kept: { id: 'k', rule_text: 'Open with the fact.' },
            dropped: { id: 'd', rule_text: 'Open with the fact' },
          }],
          dropped: [{ id: 'x', rule_text: 'One-off aside.' }],
        },
        review_card: {
          run_id: '55555555-5555-4555-8555-555555555555',
          habits: [{ ...HABIT, id: 'card-habit', rule_text: 'Keep captions short.', review_status: 'kept' }],
        },
      }), { status: 200 })
    }))
    render(<DeskLearnedHabitsButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'What this desk has learned' }))
    expect(await screen.findByRole('heading', { name: 'Added' })).toBeInTheDocument()
    expect(screen.getByText('Use a carousel.')).toBeInTheDocument()
    expect(screen.getByText('Open with the fact. (dropped Open with the fact)')).toBeInTheDocument()
    expect(screen.getByText('One-off aside.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Check what was learned' })).toBeInTheDocument()
    expect(screen.getByText('Keep captions short.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Check what was learned' })).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Review (1)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    await waitFor(() => {
      const posts = vi.mocked(fetch).mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === 'POST')
      expect(JSON.parse(String((posts[0]?.[1] as RequestInit).body))).toEqual({
        action: 'dismiss',
        run_id: '55555555-5555-4555-8555-555555555555',
      })
      expect(JSON.parse(String((posts[1]?.[1] as RequestInit).body))).toEqual({
        action: 'keep',
        ids: [HABIT.id],
      })
    })
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull()
  })

  it('paints a different badge for each way a habit was learned', () => {
    render(
      <LearnedHabitList
        workspaceId="ws-1"
        habits={[
          { ...HABIT, id: 'a', source: 'explicit', in_prompt: true },
          { ...HABIT, id: 'b', source: 'passive', rule_text: 'Open with the fact.', in_prompt: true },
          { ...HABIT, id: 'c', source: 'dreamed', rule_text: 'Keep captions short.', in_prompt: false },
        ]}
        loading={false}
        error={null}
        canRemove
        onRemoved={() => {}}
      />,
    )
    expect(screen.getByText('You told it').className).toContain('bg-primary')
    expect(screen.getByText('Learned in chat').className).toContain('bg-editorial-teal')
    expect(screen.getByText('Learned overnight').className).toContain('bg-editorial-callout')
    expect(screen.getByText('Learned overnight').className).toContain('text-editorial-ink')
  })
})
