/** ENG-588 — a screen fetches again before its hour-long picture links die. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'

import { useSignedLinkRefresh } from './use-signed-link-refresh'

const NOW = Date.parse('2026-10-25T00:00:00Z')
const ORIGIN = 'https://proj.supabase.co'

function signed(expSeconds: number, path = 'CarouselVariants/run-1/v-1/slide-1.png', bucket = 'A47'): string {
  const payload = btoa(JSON.stringify({ exp: expSeconds })).replace(/=+$/, '')
  return `${ORIGIN}/storage/v1/object/sign/${bucket}/${path}?token=eyJhbGciOiJIUzI1NiJ9.${payload}.sig`
}

/** Lets the hook's promise chain settle and re-arm. */
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN)
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

describe('useSignedLinkRefresh', () => {
  it('refreshes once, five seconds into the last five minutes of the soonest link', async () => {
    const refresh = vi.fn()
    renderHook(() => useSignedLinkRefresh({ thumbnailUrl: signed(NOW / 1000 + 3600) }, refresh))
    await act(async () => { vi.advanceTimersByTime(55 * 60_000) })
    expect(refresh).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(5_000) })
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('reads server time through the clock skew', async () => {
    const refresh = vi.fn()
    // The browser runs two minutes fast: the link dies two minutes later by its clock.
    renderHook(() => useSignedLinkRefresh({ thumbnailUrl: signed(NOW / 1000 + 3600) }, refresh, () => 120_000))
    await act(async () => { vi.advanceTimersByTime(55 * 60_000 + 5_000) })
    expect(refresh).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(120_000) })
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('is not frozen by a stale stored link: an expired link, another bucket or host does not count', async () => {
    const refresh = vi.fn()
    const payload = {
      audioFile: { file_url: signed(NOW / 1000 - 600, 'u/a.mp3', 'audio-files') },
      stale: signed(NOW / 1000 - 600, 'CarouselVariants/run-1/v-0/slide-1.png'),
      thumbnailUrl: signed(NOW / 1000 + 3600),
    }
    renderHook(() => useSignedLinkRefresh(payload, refresh))
    await act(async () => { vi.advanceTimersByTime(10 * 60_000) })
    window.dispatchEvent(new Event('focus'))
    expect(refresh).not.toHaveBeenCalled()
    await act(async () => { vi.advanceTimersByTime(45 * 60_000 + 5_000) })
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('re-arms after a failed refresh, backing off, instead of stopping', async () => {
    const refresh = vi.fn(() => Promise.reject(new Error('offline')))
    renderHook(() => useSignedLinkRefresh({ thumbnailUrl: signed(NOW / 1000 + 3600) }, refresh))
    await act(async () => { vi.advanceTimersByTime(55 * 60_000 + 5_000) })
    await settle()
    expect(refresh).toHaveBeenCalledTimes(1)
    await act(async () => { vi.advanceTimersByTime(30_000) })
    await settle()
    expect(refresh).toHaveBeenCalledTimes(2)
    // The next waits twice as long.
    await act(async () => { vi.advanceTimersByTime(30_000) })
    await settle()
    expect(refresh).toHaveBeenCalledTimes(2)
    await act(async () => { vi.advanceTimersByTime(30_000) })
    await settle()
    expect(refresh).toHaveBeenCalledTimes(3)
  })

  it('runs one refresh at a time: focus and visibility on the same return fire once', async () => {
    let release!: () => void
    const refresh = vi.fn(() => new Promise<void>((resolve) => { release = resolve }))
    renderHook(() => useSignedLinkRefresh({ thumbnailUrl: signed(NOW / 1000 + 3600) }, refresh))
    vi.setSystemTime(NOW + 58 * 60_000)
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    await settle()
    expect(refresh).toHaveBeenCalledTimes(1)
    await act(async () => { release() })
    await settle()
    // Returning again straight away does not refetch again within the gap.
    window.dispatchEvent(new Event('focus'))
    await settle()
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it('never fires for a payload with no picture links', async () => {
    const idle = vi.fn()
    renderHook(() => useSignedLinkRefresh({ thumbnailUrl: 'https://cdn.example/a.png' }, idle))
    await act(async () => { vi.advanceTimersByTime(3 * 60 * 60_000) })
    window.dispatchEvent(new Event('focus'))
    expect(idle).not.toHaveBeenCalled()
  })
})
