/**
 * ENG-404 U7 — the writer-inputs panel (R9, R10, R11).
 *
 * The assertion that carries the requirement is the LAST one: `not_live` must not render in the
 * house's muted amber caution style. R11 asks for a loud warning, and amber is what an operator has
 * learned to skim past — the plan calls this out explicitly, because reusing the "not in force yet"
 * treatment is exactly how a loud requirement becomes invisible.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

import { WriterInputsPanel } from '@/components/clients/WriterInputsPanel'

const WS = 'workspace-1'
const RUN = '22222222-2222-2222-2222-222222222222'

function mockResponse(body: unknown, status = 200) {
  global.fetch = vi.fn(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  ) as unknown as typeof fetch
}

const LIVE_LENS = {
  section: 'house_lens',
  label: 'House Lens',
  present: true,
  sourceId: 'lv-1',
  version: 3,
  savedAt: '2026-08-01T00:00:00Z',
  state: 'live',
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('WriterInputsPanel — workspace view', () => {
  it('lists each standing input with its state', async () => {
    mockResponse({ workspaceId: WS, inputs: [LIVE_LENS], lastGeneration: null, hasNotLiveInput: false })
    render(<WriterInputsPanel workspaceId={WS} />)
    await waitFor(() => expect(screen.getByText('House Lens')).toBeInTheDocument())
    expect(screen.getByText('Live')).toBeInTheDocument()
    expect(screen.getByText(/Version 3/)).toBeInTheDocument()
  })

  it('says plainly when no generation has been recorded yet', async () => {
    mockResponse({ workspaceId: WS, inputs: [LIVE_LENS], lastGeneration: null, hasNotLiveInput: false })
    render(<WriterInputsPanel workspaceId={WS} />)
    await waitFor(() =>
      expect(screen.getByText(/No generation has been recorded/i)).toBeInTheDocument(),
    )
  })

  it('shows a banner naming the problem when something is not reaching the writer', async () => {
    mockResponse({
      workspaceId: WS,
      inputs: [{ ...LIVE_LENS, state: 'not_live', stateReason: 'A newer Master Lens draft (v5) is saved.' }],
      lastGeneration: null,
      hasNotLiveInput: true,
    })
    render(<WriterInputsPanel workspaceId={WS} />)
    await waitFor(() => expect(screen.getByText(/not reaching the writer/i)).toBeInTheDocument())
    expect(screen.getByText('A newer Master Lens draft (v5) is saved.')).toBeInTheDocument()
    expect(screen.getByText('Not live')).toBeInTheDocument()
  })

  it('a load failure says so rather than rendering an empty panel', async () => {
    // An empty list would read as "this client has no inputs" — the confident blank this panel
    // exists to end.
    mockResponse({ error: 'resolve_failed', detail: 'Could not read what the writer is using.' }, 500)
    render(<WriterInputsPanel workspaceId={WS} />)
    await waitFor(() =>
      expect(screen.getByText(/Could not read what the writer is using/i)).toBeInTheDocument(),
    )
    expect(screen.getByRole('button', { name: /Try again/i })).toBeInTheDocument()
  })
})

describe('WriterInputsPanel — per-piece view', () => {
  it('AE9 — a pre-recorder piece shows the not-recorded state, not guessed inputs', async () => {
    mockResponse({ recorded: false, reason: 'pre_recorder' })
    render(<WriterInputsPanel workspaceId={WS} runId={RUN} />)
    await waitFor(() =>
      expect(screen.getByText(/generated before we started recording/i)).toBeInTheDocument(),
    )
  })

  it('a failed recording reads differently from a pre-recorder piece', async () => {
    // Two different facts about the world; one wording for both would be a lie about one of them.
    // `format_not_covered` was retired with this change: nothing ever produced it, and the reason
    // the resolver DOES produce — the recorder was live and the row is missing — had no wording.
    mockResponse({ recorded: false, reason: 'recording_failed' })
    render(<WriterInputsPanel workspaceId={WS} runId={RUN} />)
    await waitFor(() =>
      expect(screen.getByText(/recording failed for this piece/i)).toBeInTheDocument(),
    )
  })

  it('an UNKNOWN reason says so rather than borrowing the pre-recorder wording', async () => {
    // The panel used to default to `pre_recorder` — a claim about when the feature shipped —
    // whenever the reason was anything it did not recognise.
    mockResponse({ recorded: false, reason: 'unknown' })
    render(<WriterInputsPanel workspaceId={WS} runId={RUN} />)
    await waitFor(() =>
      expect(screen.getByText(/cannot tell why/i)).toBeInTheDocument(),
    )
    expect(screen.queryByText(/generated before we started recording/i)).toBeNull()
  })

  it('renders what actually fed the piece, and which surface produced it', async () => {
    mockResponse({
      recorded: true,
      record: {
        runId: RUN,
        contentOutputId: 'co-1',
        surface: 'pipeline_writer',
        recordedAt: '2026-08-02T10:00:00Z',
        entries: [{ section: 'house_lens', label: 'House Lens', present: true, version: 3 }],
      },
    })
    render(<WriterInputsPanel workspaceId={WS} runId={RUN} />)
    await waitFor(() => expect(screen.getByText('What fed this piece')).toBeInTheDocument())
    expect(screen.getByText(/from the automated pipeline/i)).toBeInTheDocument()
    expect(screen.getByText('House Lens')).toBeInTheDocument()
  })

  it('asks the server for that specific run', async () => {
    mockResponse({ recorded: false, reason: 'pre_recorder' })
    render(<WriterInputsPanel workspaceId={WS} runId={RUN} />)
    await waitFor(() => expect(vi.mocked(global.fetch)).toHaveBeenCalled())
    expect(String(vi.mocked(global.fetch).mock.calls[0][0])).toBe(
      `/api/w/${WS}/writer-inputs?runId=${RUN}`,
    )
  })
})

describe('WriterInputsPanel — the two warning kinds stay visually distinct (R11)', () => {
  it('NOT LIVE does not reuse the house’s muted amber caution style', async () => {
    // R11's whole point. Amber is the "not in force yet" treatment operators skim past; `not_live`
    // means the edit they just made is doing nothing, so it must not look the same.
    mockResponse({
      workspaceId: WS,
      inputs: [{ ...LIVE_LENS, state: 'not_live', stateReason: 'Saved but unused.' }],
      lastGeneration: null,
      hasNotLiveInput: true,
    })
    const { container } = render(<WriterInputsPanel workspaceId={WS} />)
    await waitFor(() => expect(screen.getByText('Not live')).toBeInTheDocument())

    const badge = screen.getByText('Not live').closest('span')!
    expect(badge.className).toMatch(/destructive/)
    expect(badge.className).not.toMatch(/warning/)
    // …and the row itself is highlighted, not just the badge.
    expect(container.querySelector('li')?.className).toMatch(/destructive/)
  })

  it('AWAITING FIRST USE keeps the warning caution style — nothing is wrong there', async () => {
    mockResponse({
      workspaceId: WS,
      inputs: [
        {
          ...LIVE_LENS,
          state: 'awaiting_first_use',
          stateReason: 'Saved since the last recorded generation.',
        },
      ],
      lastGeneration: null,
      hasNotLiveInput: false,
    })
    render(<WriterInputsPanel workspaceId={WS} />)
    await waitFor(() => expect(screen.getByText('Not used yet')).toBeInTheDocument())

    const badge = screen.getByText('Not used yet').closest('span')!
    expect(badge.className).toMatch(/warning/)
    expect(badge.className).not.toMatch(/destructive/)
    // The loud banner must stay quiet for this state.
    expect(screen.queryByText(/not reaching the writer/i)).not.toBeInTheDocument()
  })
})
