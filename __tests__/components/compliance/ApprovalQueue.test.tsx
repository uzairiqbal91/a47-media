/**
 * ENG-288 — separation of duties, explained where an operator meets it.
 *
 * `gate.ts` refuses an approver who is the piece's creator or last editor. Per piece that was only
 * ever a `title` tooltip on a disabled button, which explains itself to a mouse and to nobody else.
 * And when EVERY piece is the operator's own — the single-approver case, which is how Daman Markets
 * came to hold 19 unapprovable articles — the queue rendered a full list of work that could never
 * move, with no statement of why or what would fix it.
 *
 * These tests pin the explanation, not the styling.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh, push: vi.fn() }) }))

import { ApprovalQueue } from '@/components/compliance/ApprovalQueue'

// The component loads its own queue from /api/compliance/queue/[workspaceId] — it takes only a
// workspaceId. Discovered by reading it after asserting the wrong shape, which is the lesson: the
// props are a contract to read, not to infer.
interface Piece {
  id: string
  preview: string
  creatorName: string
  language: string
  version: number
  isOwnPiece: boolean
  advisoryReport: null
}

function piece(overrides: Partial<Piece> = {}): Piece {
  return {
    id: 'p1',
    preview: 'A headline',
    creatorName: 'Amna',
    language: 'en',
    version: 1,
    isOwnPiece: false,
    advisoryReport: null,
    ...overrides,
  }
}

beforeEach(() => vi.clearAllMocks())

async function renderQueue(pieces: Piece[]) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ pieces }), { status: 200 })))
  const r = render(<ApprovalQueue workspaceId="ws-1" />)
  // The banner only exists after the load resolves; without this every assertion races the fetch.
  await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument())
  return r
}

describe('ApprovalQueue — separation of duties is explained', () => {
  it('when EVERY piece is the operator’s own, it says so and names the fix', async () => {
    await renderQueue([piece({ id: 'a', isOwnPiece: true }), piece({ id: 'b', isOwnPiece: true })])

    expect(screen.getByText(/none of these can be approved by you/i)).toBeInTheDocument()
    // The fix, not just the rule — this is the sentence that would have saved Daman Markets 5 days.
    expect(screen.getByText(/needs a second approver/i)).toBeInTheDocument()
  })

  it('when SOME are the operator’s own, it counts them rather than claiming a dead end', async () => {
    await renderQueue([piece({ id: 'a', isOwnPiece: true }), piece({ id: 'b', isOwnPiece: false })])

    expect(screen.getByText(/1 of these 2/i)).toBeInTheDocument()
    expect(screen.queryByText(/none of these can be approved by you/i)).not.toBeInTheDocument()
  })

  it('says nothing when no piece is the operator’s own', async () => {
    await renderQueue([piece({ id: 'a' }), piece({ id: 'b' })])

    expect(screen.queryByText(/approved by you/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/of these/i)).not.toBeInTheDocument()
  })

  it('marks each own piece VISIBLY, not only in a hover title', async () => {
    await renderQueue([piece({ id: 'a', isOwnPiece: true }), piece({ id: 'b', isOwnPiece: false })])

    // One visible per-row reason, for the one own piece.
    expect(screen.getAllByText(/yours — needs another approver/i)).toHaveLength(1)
  })

  it('still shows the empty state when there is nothing queued', async () => {
    await renderQueue([])

    expect(screen.getByText(/nothing awaiting approval/i)).toBeInTheDocument()
    expect(screen.queryByText(/approved by you/i)).not.toBeInTheDocument()
  })
})
