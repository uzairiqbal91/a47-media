/**
 * ENG-447 U8 (R17, R19) — the AI-tells tile's three states.
 *
 * The failed state is the point of this file, for the reason `MissionControlDashboard.test.tsx`
 * gives about its own: "no live pieces yet" and "the query failed" produce almost the same screen if
 * you are not careful — a zero and some grey text — and one of them is a lie. This page has shipped
 * that lie before, when a select naming a column production did not have returned a 400, the code
 * read `data` only, and Mission Control rendered as a calm, working, empty product.
 *
 * R19 is the other half: the tile must say NOTHING about individual pieces. The per-run record is
 * the only trace of what the filter edited.
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import { SlopTellsTile } from '@/components/mission-control/launchpad/SlopTellsTile'
import type { SlopTellsModel } from '@/lib/mission-control/slop-tells'

const model = (over: Partial<SlopTellsModel> = {}): SlopTellsModel => ({
  failed: false,
  since: null,
  windowDays: 7,
  totals: {
    pieces: 0,
    words: 0,
    tells: 0,
    leftIn: 0,
    per1000: 0,
    bySeam: [],
  },
  ...over,
})

describe('SlopTellsTile', () => {
  it('renders the rate, the left-in count and a per-type breakdown', () => {
    render(
      <SlopTellsTile
        model={model({
          totals: {
            pieces: 12,
            words: 9_400,
            tells: 4,
            leftIn: 3,
            per1000: 0.4255,
            bySeam: [
              { seam: 'pipeline-text', pieces: 9, words: 9_000, tells: 3, leftIn: 3, per1000: 0.333 },
              { seam: 'carousel', pieces: 3, words: 400, tells: 1, leftIn: 0, per1000: 2.5 },
            ],
          },
        })}
      />,
    )
    expect(screen.getByText('0.4')).toBeInTheDocument()
    expect(screen.getByText('Left in, unsafe to fix')).toBeInTheDocument()
    expect(screen.getByText('Articles')).toBeInTheDocument()
    expect(screen.getByText('Carousels')).toBeInTheDocument()
    expect(screen.getByText('9,400')).toBeInTheDocument()
  })

  it('keeps the unsafe-to-fix count OUT of the headline rate', () => {
    // R17 states it as a separate figure on purpose. An unsafe-to-fix tell is still a tell a reader
    // meets; folding it into the rate would let the headline fall while the thing it measures did
    // not, which is the one way this tile could mislead the person it exists for.
    render(
      <SlopTellsTile
        model={model({
          totals: { pieces: 1, words: 1000, tells: 5, leftIn: 5, per1000: 5, bySeam: [] },
        })}
      />,
    )
    expect(screen.getByText('5.0')).toBeInTheDocument()
    expect(screen.getByText('Left in, unsafe to fix')).toBeInTheDocument()
  })

  it('a failed load renders a distinct card, NEVER a zero rate', () => {
    render(<SlopTellsTile model={model({ failed: true, totals: null })} />)
    expect(screen.getByText(/Couldn’t read the filter records/)).toBeInTheDocument()
    expect(screen.queryByText('0.0')).not.toBeInTheDocument()
    expect(screen.queryByText('Tells per 1,000 words')).not.toBeInTheDocument()
  })

  it('no live pieces renders its own state, distinguishable from the failure', () => {
    render(<SlopTellsTile model={model()} />)
    expect(screen.getByText(/No live pieces yet/)).toBeInTheDocument()
    expect(screen.queryByText(/Couldn’t read/)).not.toBeInTheDocument()
  })

  it('labels the window as trailing days until a flip date exists, and by the date after', () => {
    const { unmount } = render(<SlopTellsTile model={model()} />)
    expect(screen.getByText(/last 7 days/)).toBeInTheDocument()
    unmount()

    render(<SlopTellsTile model={model({ since: '2026-08-29T00:00:00.000Z' })} />)
    expect(screen.getByText(/since /)).toBeInTheDocument()
  })

  it('R19 — renders nothing about an individual piece', () => {
    render(
      <SlopTellsTile
        model={model({
          totals: {
            pieces: 2,
            words: 2000,
            tells: 1,
            leftIn: 1,
            per1000: 0.5,
            bySeam: [{ seam: 'pipeline-text', pieces: 2, words: 2000, tells: 1, leftIn: 1, per1000: 0.5 }],
          },
        })}
      />,
    )
    // No links out, no titles, no run ids — the tile is a rate and a breakdown by TYPE.
    expect(screen.queryAllByRole('link')).toHaveLength(0)
  })
})

describe('SlopTellsTile — a state the loader should not produce, rendered honestly anyway', () => {
  it('renders the failure card when totals are absent without `failed` being set', () => {
    // The loader only ever produces one without the other. A non-null assertion here would turn a
    // future loader change into a blank Mission Control; the failure card is the honest render for
    // "no numbers to show" however that state arose.
    render(<SlopTellsTile model={model({ failed: false, totals: null })} />)
    expect(screen.getByText(/Couldn’t read the filter records/)).toBeInTheDocument()
  })
})
