/**
 * ENG-1561 (Fish's Chip B, 26 Oct) — the "Style" block on an open piece: the set in use and why,
 * a menu with Auto first and the brand's image carousel sets, switching, the switch cap, and
 * nothing at all for a client or a piece with no choice.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn(), warning: vi.fn() } }))

import { PieceStyleBlock } from '../PieceStyleBlock'

const WS = 'ws-1'
const PIECE = 'piece-1'
const CLEAN = 'set-clean'
const RED = 'set-red'

function screenBody(over: Record<string, unknown> = {}) {
  return {
    choice: { setId: CLEAN, name: 'Clean Arc', reason: 'Matched Serious news.', source: 'match' },
    sets: [
      { id: 'auto', name: 'Auto (recommended)', reason: 'Matched Serious news.' },
      { id: CLEAN, name: 'Clean Arc', tags: ['Serious news', 'Data & numbers'], isDefault: true, medium: 'carousel' },
      { id: RED, name: 'Red Disc Night', tags: ['Breaking'], isDefault: false, medium: 'carousel' },
      { id: 'look-1', name: 'Match day', tags: ['Sports'], isDefault: false, medium: 'video' },
    ],
    switchesUsed: 0,
    switchCap: 3,
    ...over,
  }
}

const fresh = () => new Date().toISOString()

const posts: unknown[] = []
function stub(get: { status: number; body?: unknown | (() => unknown) }, post?: { status: number; body: unknown }) {
  posts.length = 0
  vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify(post?.body ?? {}), { status: post?.status ?? 200 })
    }
    const body = typeof get.body === 'function' ? (get.body as () => unknown)() : get.body
    return new Response(JSON.stringify(body ?? {}), { status: get.status })
  }))
}

// Radix menus open on pointer down in jsdom.
function openMenu() {
  const trigger = screen.getByTestId('piece-style-trigger')
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
  return screen.findByTestId('piece-style-menu')
}

afterEach(() => { vi.unstubAllGlobals() })

describe('PieceStyleBlock', () => {
  it('shows the set in use and why, and a menu of Auto then the image carousel sets', async () => {
    stub({ status: 200, body: screenBody() })
    render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[]} />)
    const block = await screen.findByTestId('piece-style')
    expect(within(block).getByTestId('piece-style-trigger')).toHaveTextContent('UsingClean Arc')
    expect(within(block).getByTestId('piece-style-reason')).toHaveTextContent('Why Clean Arc: Matched Serious news.')

    const menu = await openMenu()
    expect(menu).toHaveTextContent('Auto (recommended)')
    expect(within(menu).getByTestId(`piece-style-set-${RED}`)).toHaveTextContent('Red Disc Night')
    expect(within(menu).getByTestId(`piece-style-set-${CLEAN}`)).toHaveTextContent('Default')
    // A reel look is not offered on an image carousel.
    expect(menu).not.toHaveTextContent('Match day')
    expect(within(menu).getByTestId('piece-style-left')).toHaveTextContent('3 free switches left.')
  })

  it('switches to another set, says it is repainting while the new version paints, then uses it', async () => {
    let getBody = screenBody()
    stub(
      { status: 200, body: () => getBody },
      { status: 200, body: { choice: { setId: RED, name: 'Red Disc Night', reason: 'Switched from Clean Arc to Red Disc Night.', source: 'switch' }, variantId: 'v-new' } },
    )
    const onSwitched = vi.fn()
    const { rerender } = render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[]} onSwitched={onSwitched} />)
    await screen.findByTestId('piece-style')
    const menu = await openMenu()
    fireEvent.click(within(menu).getByTestId(`piece-style-set-${RED}`))
    await waitFor(() => expect(posts).toEqual([{ setId: RED }]))
    expect(onSwitched).toHaveBeenCalled()
    // Before the panel's next read has the new version, the block already says what is painting.
    await waitFor(() => expect(screen.getByTestId('piece-style-chip')).toHaveTextContent('Repainting inRed Disc Night'))
    expect(screen.getByTestId('piece-style-reason')).toHaveTextContent('Painting a new version in Red Disc Night. The old version stays in the versions list.')

    // The panel's poll: the switch version is painting (the selected old one keeps its pictures)…
    rerender(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch={false} switches={[{ id: 'v-new', status: 'rendering', isSelected: false, updatedAt: fresh(), name: 'Red Disc Night' }]} onSwitched={onSwitched} />)
    expect(screen.getByTestId('piece-style-chip')).toHaveTextContent('Repainting inRed Disc Night')
    // …then painted and selected, so the run's choice now names the new set.
    getBody = screenBody({ choice: { setId: RED, name: 'Red Disc Night', reason: 'Switched from Clean Arc to Red Disc Night.', source: 'switch' }, switchesUsed: 1 })
    rerender(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[{ id: 'v-new', status: 'needs_review', isSelected: true, updatedAt: fresh(), name: 'Red Disc Night' }]} onSwitched={onSwitched} />)
    await waitFor(() => expect(screen.getByTestId('piece-style-trigger')).toHaveTextContent('UsingRed Disc Night'))
    expect(screen.getByTestId('piece-style-reason')).toHaveTextContent('Why Red Disc Night: Switched from Clean Arc to Red Disc Night.')
  })

  it('says so when the repaint fails, and keeps the set the piece is in', async () => {
    stub(
      { status: 200, body: screenBody() },
      { status: 200, body: { choice: { setId: RED, name: 'Red Disc Night', reason: 'Switched.', source: 'switch' }, variantId: 'v-new' } },
    )
    const { rerender } = render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[]} />)
    await screen.findByTestId('piece-style')
    fireEvent.click(within(await openMenu()).getByTestId(`piece-style-set-${RED}`))
    await waitFor(() => expect(screen.getByTestId('piece-style-chip')).toHaveTextContent('Repainting inRed Disc Night'))
    rerender(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[{ id: 'v-new', status: 'failed', isSelected: false, updatedAt: fresh(), name: 'Red Disc Night' }]} />)
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('The repaint in Red Disc Night failed'))
    await waitFor(() => expect(screen.getByTestId('piece-style-trigger')).toHaveTextContent('UsingClean Arc'))
  })

  it('opened mid-paint, shows the switch in flight (the run still names the old set)', async () => {
    stub({ status: 200, body: screenBody() })
    render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch={false} switches={[{ id: 'v-new', status: 'queued', isSelected: false, updatedAt: fresh(), name: 'Red Disc Night' }]} />)
    await waitFor(() => expect(screen.getByTestId('piece-style-chip')).toHaveTextContent('Repainting inRed Disc Night'))
    expect(screen.queryByTestId('piece-style-trigger')).toBeNull()
  })

  it('waits for a painted version to be selected before it says Using', async () => {
    let getBody = screenBody()
    stub({ status: 200, body: () => getBody })
    const onSwitched = vi.fn()
    const painting = { id: 'v-new', status: 'rendering', isSelected: false, updatedAt: fresh(), name: 'Red Disc Night' }
    const { rerender } = render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch={false} switches={[painting]} onSwitched={onSwitched} />)
    await waitFor(() => expect(screen.getByTestId('piece-style-chip')).toHaveTextContent('Repainting inRed Disc Night'))
    vi.useFakeTimers()
    // Written as painted, not selected yet: still repainting, and the piece is read again shortly.
    rerender(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch={false} switches={[{ ...painting, status: 'needs_review' }]} onSwitched={onSwitched} />)
    expect(screen.getByTestId('piece-style-chip')).toHaveTextContent('Repainting inRed Disc Night')
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000) })
    expect(onSwitched).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
    getBody = screenBody({ choice: { setId: RED, name: 'Red Disc Night', reason: 'Switched.', source: 'switch' } })
    rerender(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[{ ...painting, status: 'needs_review', isSelected: true }]} onSwitched={onSwitched} />)
    await waitFor(() => expect(screen.getByTestId('piece-style-trigger')).toHaveTextContent('UsingRed Disc Night'))
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('treats a switch stuck in rendering for over 15 minutes as failed', async () => {
    stub({ status: 200, body: screenBody() })
    const dead = { id: 'v-dead', status: 'rendering', isSelected: false, updatedAt: new Date(Date.now() - 16 * 60_000).toISOString(), name: 'Red Disc Night' }
    render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[dead]} />)
    await waitFor(() => expect(screen.getByTestId('piece-style-trigger')).toHaveTextContent('UsingClean Arc'))
  })

  it('never offers the set already on screen, even when Auto chose it', async () => {
    stub({ status: 200, body: screenBody() })
    render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[]} />)
    await screen.findByTestId('piece-style')
    const menu = await openMenu()
    const clean = within(menu).getByTestId(`piece-style-set-${CLEAN}`)
    expect(clean).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(clean)
    await new Promise((r) => setTimeout(r, 20))
    expect(posts).toEqual([])
  })

  it('says when no free switches are left, and keeps every set off', async () => {
    stub({ status: 200, body: screenBody({ switchesUsed: 3 }) })
    render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[]} />)
    await screen.findByTestId('piece-style')
    const menu = await openMenu()
    expect(within(menu).getByTestId('piece-style-left')).toHaveTextContent('No free switches left on this piece.')
    expect(within(menu).getByTestId(`piece-style-set-${RED}`)).toHaveAttribute('data-disabled')
  })

  it('says switching is not ready when the engine refuses it', async () => {
    stub({ status: 200, body: screenBody() }, { status: 409, body: { error: 'Switching the style set on a made piece is not ready yet: the new version would not be painted.' } })
    render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[]} />)
    await screen.findByTestId('piece-style')
    const menu = await openMenu()
    fireEvent.click(within(menu).getByTestId(`piece-style-set-${RED}`))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Switching comes soon.'))
  })

  it('shows a reel its look and why, with no menu', async () => {
    stub({ status: 200, body: screenBody({ choice: { setId: 'look-1', name: 'Match day', reason: 'Matched Sports.', source: 'match' } }) })
    render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch={false} switches={[]} />)
    const chip = await screen.findByTestId('piece-style-chip')
    expect(chip).toHaveTextContent('UsingMatch day')
    expect(screen.queryByTestId('piece-style-trigger')).toBeNull()
  })

  it('offers "Save this look" on a look copied from chat, saves it without repainting, then stops offering it', async () => {
    const copied = { setId: 'set-copied', name: '@creator · example from chat', reason: 'The look follows the example from chat, for this piece only.', source: 'chat_reference', canKeep: true }
    const kept = { ...copied, canKeep: false, reason: "The look follows the example from chat. It is saved in the brand's styles." }
    stub({ status: 200, body: screenBody({ choice: copied }) }, { status: 200, body: screenBody({ choice: kept }) })
    render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[]} />)
    const keep = await screen.findByTestId('piece-style-keep')
    fireEvent.click(within(keep).getByRole('button', { name: 'Save this look' }))
    await waitFor(() => expect(screen.queryByTestId('piece-style-keep')).toBeNull())
    expect(posts).toEqual([{ keep: true }])
    expect(screen.getByTestId('piece-style-reason')).toHaveTextContent("It is saved in the brand's styles.")
  })

  it('offers no "Save this look" on a brand set', async () => {
    stub({ status: 200, body: screenBody() })
    render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[]} />)
    await screen.findByTestId('piece-style')
    expect(screen.queryByTestId('piece-style-keep')).toBeNull()
  })

  it('renders nothing for a client (403) or a piece with no choice', async () => {
    stub({ status: 403, body: { error: 'Only A47 staff can change the style set on a piece' } })
    const { container, unmount } = render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[]} />)
    await new Promise((r) => setTimeout(r, 20))
    expect(container).toBeEmptyDOMElement()
    unmount()
    stub({ status: 200, body: screenBody({ choice: null }) })
    const second = render(<PieceStyleBlock workspaceId={WS} pieceId={PIECE} canSwitch switches={[]} />)
    await new Promise((r) => setTimeout(r, 20))
    expect(second.container).toBeEmptyDOMElement()
  })
})
