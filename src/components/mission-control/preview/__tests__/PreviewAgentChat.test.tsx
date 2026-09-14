import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { PreviewSessionProvider } from '../PreviewSessionProvider'
import { PreviewAgentChat } from '../PreviewAgentChat'
import { createPreviewSessionState } from '@/lib/mission-control/preview/state'
import { PREVIEW_SEED_VERSION } from '@/lib/mission-control/preview/types'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('PreviewAgentChat', () => {
  it('keeps a live client conversation across tab changes and disables a second client during its turn', async () => {
    const snapshot = { sessionId: '11111111-1111-4111-8111-111111111111', seedVersion: PREVIEW_SEED_VERSION, revision: 0, state: createPreviewSessionState(new Date('2026-09-14T08:00:00.000Z')), expiresAt: '2099-09-15T08:00:00.000Z', quota: { limit: 10, used: 0, remaining: 10, resetAt: '2099-09-15T00:00:00.000Z' }, chatEnabled: true }
    let finish!: () => void
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      if (!String(url).endsWith('/chat')) return Response.json(snapshot)
      return new Response(new ReadableStream({ start(controller) {
        const encoder = new TextEncoder()
        controller.enqueue(encoder.encode('data: {"type":"start","messageId":"a"}\n\n'))
        finish = () => { controller.enqueue(encoder.encode('data: {"type":"finish","finishReason":"stop"}\n\n')); controller.close() }
      } }), { headers: { 'x-workflow-run-id': 'task-1' } })
    })
    const tree = (slug: 'meranti-coffee' | 'lumen-health') => <PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><PreviewAgentChat clientSlug={slug} /></PreviewSessionProvider>
    const view = render(tree('meranti-coffee'))
    await act(async () => {})
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep this conversation' } })
    await act(async () => { fireEvent.submit(screen.getByRole('form')) })
    view.rerender(tree('lumen-health'))
    expect(screen.getByRole('textbox')).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('Another turn is already running')
    expect(screen.queryByText('Keep this conversation')).toBeNull()
    view.rerender(tree('meranti-coffee'))
    expect(screen.getByText('Keep this conversation')).toBeInTheDocument()
    await act(async () => { finish() })
    expect(screen.getByRole('textbox')).toBeEnabled()
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/sessions'))).toHaveLength(1)
  })
  it.each([0, 7])('uses account quota %s and exposes only text chat controls', async remaining => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ sessionId: '11111111-1111-4111-8111-111111111111', seedVersion: PREVIEW_SEED_VERSION, revision: 0, state: createPreviewSessionState(new Date('2026-09-14T08:00:00.000Z')), expiresAt: '2099-09-15T08:00:00.000Z', quota: { limit: 10, used: 10 - remaining, remaining, resetAt: '2099-09-15T00:00:00.000Z' }, chatEnabled: true }))
    const view = render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><PreviewAgentChat clientSlug="meranti-coffee" /></PreviewSessionProvider>)
    await act(async () => {})
    const input = screen.getByRole('textbox', { name: 'Message agent' })
    if (remaining === 0) { expect(input).toBeDisabled(); expect(screen.getByText(/resets at/i)).toBeInTheDocument() }
    else { expect(input).toBeEnabled(); fireEvent.change(input, { target: { value: 'Hello' } }); expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled() }
    expect(view.container.querySelector('input[type="file"]')).toBeNull()
    expect(screen.queryByRole('button', { name: /attach|approve|publish|credit|history|workspace|preference/i })).toBeNull()
    expect(screen.queryByText(/preview data/i)).toBeNull()
  })
  it('keeps unavailable chat text-only and disabled after failed bootstrap', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline'))
    render(<PreviewSessionProvider initialStartedAt="2026-09-14T08:00:00.000Z"><PreviewAgentChat clientSlug="meranti-coffee" /></PreviewSessionProvider>)
    await act(async () => {})
    expect(screen.getByRole('textbox')).toBeDisabled()
    expect(screen.getByRole('alert')).toHaveTextContent('temporarily unavailable')
  })
})
