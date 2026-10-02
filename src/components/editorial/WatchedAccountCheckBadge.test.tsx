/**
 * ENG-1008 — the three states beside a watched account, read from the stored check.
 *
 * The bug: a saved account that had checked out showed "Not checked" on every later visit. These pin
 * that a readable check reads as Checked with its date, a failed one names what was seen and is NOT
 * ticked, and only an account with no check at all says "Not checked".
 */
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'

import { WatchedAccountCheckBadge } from './WatchedAccountCheckBadge'

const AT = '2026-09-23T05:06:29.445+00:00'
const DAY = new Date(AT).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

describe('WatchedAccountCheckBadge', () => {
  it('a readable check is ticked, with the day it was checked', () => {
    render(<WatchedAccountCheckBadge lastCheck={{ status: 'readable', checkedAt: AT }} />)
    expect(screen.getByText(`Checked ${DAY}`)).toBeTruthy()
    expect(screen.queryByText('Not checked')).toBeNull()
  })

  it('a failed check names what it saw and is not ticked', () => {
    render(<WatchedAccountCheckBadge lastCheck={{ status: 'not_found', checkedAt: AT }} />)
    expect(screen.getByText(`Not found when checked · ${DAY}`)).toBeTruthy()
    expect(screen.queryByText(/^Checked/)).toBeNull()
  })

  it('no stored check says "Not checked"', () => {
    render(<WatchedAccountCheckBadge lastCheck={null} />)
    expect(screen.getByText('Not checked')).toBeTruthy()
  })
})
