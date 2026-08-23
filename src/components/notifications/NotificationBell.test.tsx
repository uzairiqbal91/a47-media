import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { NotificationBell } from './NotificationBell'

describe('NotificationBell', () => {
  it('does not report a console error when its background refresh loses the connection', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    render(<NotificationBell />)

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/notifications?limit=10',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    ))
    await Promise.resolve()

    expect(consoleError).not.toHaveBeenCalled()
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
