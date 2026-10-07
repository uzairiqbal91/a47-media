import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { UsageTab } from '../UsageTab'

// ENG-1142: when the database switched to usage cents; rows after it are dollars.
const SWITCHED_AT = '2026-08-01T00:00:00.000Z'

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks() })

describe('UsageTab', () => {
  it('shows the empty state when the transaction history is empty', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ transactions: [] }))
    vi.stubGlobal('fetch', fetchMock)
    render(<UsageTab />)

    expect(await screen.findByText('No usage activity yet.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/credits/transactions?limit=20')
  })

  it('retries a failed transaction-history request', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ error: 'History unavailable' }, 500))
      .mockResolvedValueOnce(response({ transactions: [] }))
    vi.stubGlobal('fetch', fetchMock)
    render(<UsageTab />)

    expect(await screen.findByRole('alert')).toHaveTextContent('History unavailable')
    expect(screen.getByRole('heading', { name: 'Usage activity unavailable' })).toBeInTheDocument()
    expect(screen.queryByText('Generation failed')).not.toBeInTheDocument()
    expect(screen.queryByText('No usage activity yet.')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Retry activity' }))
    expect(await screen.findByText('No usage activity yet.')).toBeInTheDocument()
  })

  it('uses primary and destructive tones for added and used usage, in dollars', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ switchedAt: SWITCHED_AT, transactions: [
      { id: 'credit-30', publisher_id: 'publisher-1', type: 'purchase', amount: 30, description: 'Credit purchase', related_run_id: null, stripe_payment_id: 'stripe-1', balance_after: 30, created_at: '2026-09-01T08:00:00.000Z' },
      { id: 'credit-4', publisher_id: 'publisher-1', type: 'deduction', amount: -4, description: 'Image generation', related_run_id: 'run-1', stripe_payment_id: null, balance_after: 26, created_at: '2026-09-01T07:00:00.000Z' },
    ] })))
    render(<UsageTab />)

    await screen.findByText('+$0.30')
    expect(screen.getByText('+$0.30')).toHaveClass('text-primary')
    expect(screen.getByText('-$0.04')).toHaveClass('text-destructive')
  })

  it('fetches a linked request prompt only after the user expands its transaction', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ transactions: [
        { id: 'credit-request-1', publisher_id: 'publisher-1', type: 'deduction', amount: -5, description: 'Seedance 2.0 video', related_run_id: null, stripe_payment_id: null, balance_after: 25, created_at: '2026-09-01T07:00:00.000Z', media_request_id: '11111111-1111-4111-8111-111111111111' },
      ] }))
      .mockResolvedValueOnce(response({
        request: {
          kind: 'video',
          prompt: 'A quiet cinematic interview in a sunlit studio.',
          negativePrompt: null,
          settings: { model: 'gpt-image-2', duration: 5, resolution: '720p' },
        },
      }))
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<UsageTab />)

    const detailsButton = await screen.findByRole('button', { name: 'View request details' })
    expect(screen.queryByText('A quiet cinematic interview in a sunlit studio.')).not.toBeInTheDocument()

    await user.click(detailsButton)

    expect(await screen.findByText('A quiet cinematic interview in a sunlit studio.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/credits/transactions/credit-request-1')
    expect(detailsButton).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Hide request details' })).toBeInTheDocument()
    expect(screen.getByText('Original request')).toBeInTheDocument()
    expect(screen.getByText('Model: GPT Image 2 · Duration: 5 · Resolution: 720p')).toBeInTheDocument()
    expect(screen.queryByText(/gpt-image-2/i)).not.toBeInTheDocument()
  })

  it('explains when a linked request has no retained details', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ transactions: [
        { id: 'credit-request-missing', publisher_id: 'publisher-1', type: 'deduction', amount: -1, description: 'Image generation', related_run_id: null, stripe_payment_id: null, balance_after: 24, created_at: '2026-09-01T07:00:00.000Z', media_request_id: '22222222-2222-4222-8222-222222222222' },
      ] }))
      .mockResolvedValueOnce(response({ request: null }))
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<UsageTab />)

    await user.click(await screen.findByRole('button', { name: 'View request details' }))

    expect(await screen.findByText('No request details are available for this activity.')).toBeInTheDocument()
  })

  it('shows rows from before the switch as old credits, never dollars', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ switchedAt: SWITCHED_AT, transactions: [
      { id: 'old-1', publisher_id: 'publisher-1', type: 'deduction', amount: -4, description: 'Image generation', related_run_id: null, stripe_payment_id: null, balance_after: 26, created_at: '2026-07-01T07:00:00.000Z' },
    ] })))
    render(<UsageTab />)

    expect(await screen.findByText('-4 credits (before weekly limits)')).toBeInTheDocument()
    expect(screen.queryByText('$0.26 left')).not.toBeInTheDocument()
  })

  it('groups activity as a list and removes internal model identifiers from visible copy', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ switchedAt: SWITCHED_AT, transactions: [
      { id: 'voice-1', publisher_id: 'publisher-1', type: 'deduction', amount: -1, description: 'AI Voice — 58 characters (qwen3-tts-vc-2026-01-22/3de4e2c7-e56c-486d-b029-3c2b45771748) — 1 credits', related_run_id: 'run-1', stripe_payment_id: null, balance_after: 29, created_at: '2026-09-01T07:00:00.000Z' },
      { id: 'refund-1', publisher_id: 'publisher-1', type: 'refund', amount: 1, description: 'AI Voice refund — provider failed — 1 credit — gen 3de4e2c7-e56c-486d-b029-3c2b45771748', related_run_id: null, stripe_payment_id: null, balance_after: 30, created_at: '2026-09-01T06:00:00.000Z' },
      { id: 'agent-video-1', publisher_id: 'publisher-1', type: 'deduction', amount: -4, description: 'Agent video — single scene (5s)', related_run_id: 'run-2', stripe_payment_id: null, balance_after: 26, created_at: '2026-09-01T05:00:00.000Z' },
      { id: 'portrait-1', publisher_id: 'publisher-1', type: 'deduction', amount: -2, description: 'AI Avatar portrait (GPT Image 2) — 2 credits', related_run_id: 'run-3', stripe_payment_id: null, balance_after: 24, created_at: '2026-09-01T04:00:00.000Z' },
    ] })))
    render(<UsageTab />)

    expect(await screen.findByRole('list', { name: 'Usage activity' })).toHaveClass(
      'rounded-xl',
      'border',
      'bg-card',
    )
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('AI Voice')
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('58 characters')
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('$0.29 left')
    expect(screen.getAllByRole('listitem')[2]).toHaveTextContent('single scene (5s)')
    expect(screen.getAllByRole('listitem')[3]).toHaveTextContent('AI Avatar portrait')
    expect(screen.getByRole('list', { name: 'Usage activity' })).not.toHaveTextContent('qwen3-tts-vc')
    expect(screen.getByRole('list', { name: 'Usage activity' })).not.toHaveTextContent('3de4e2c7')
    expect(screen.getByRole('list', { name: 'Usage activity' })).not.toHaveTextContent('GPT Image 2')
  })
})
