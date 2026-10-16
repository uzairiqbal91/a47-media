/**
 * ENG-1295 — the review page refreshes every 4s while a card renders, and each refresh re-signs
 * storage URLs. A new token on the same file must not change the <video> src, or the browser
 * restarts playback.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render } from '@testing-library/react'
import { ShowcaseStableVideo } from '../ShowcaseStableVideo'

const signed = (path: string, token: string) =>
  `https://x.supabase.co/storage/v1/object/sign/ai_videos/${path}?token=${token}`

function videoSrc(container: HTMLElement) {
  return container.querySelector('video')?.getAttribute('src')
}

describe('ShowcaseStableVideo', () => {
  afterEach(() => vi.useRealTimers())

  it('keeps the first signed URL when only the token changes', () => {
    const { container, rerender } = render(<ShowcaseStableVideo src={signed('a.mp4', 't1')} />)
    rerender(<ShowcaseStableVideo src={signed('a.mp4', 't2')} />)
    rerender(<ShowcaseStableVideo src={signed('a.mp4', 't3')} />)
    expect(videoSrc(container)).toBe(signed('a.mp4', 't1'))
  })

  it('switches when the file changes', () => {
    const { container, rerender } = render(<ShowcaseStableVideo src={signed('preview.mp4', 't1')} />)
    rerender(<ShowcaseStableVideo src={signed('final.mp4', 't2')} />)
    expect(videoSrc(container)).toBe(signed('final.mp4', 't2'))
  })

  it('takes a fresh token once the held one nears expiry', () => {
    vi.useFakeTimers()
    const { container, rerender } = render(<ShowcaseStableVideo src={signed('a.mp4', 't1')} />)
    vi.advanceTimersByTime(46 * 60 * 1000)
    rerender(<ShowcaseStableVideo src={signed('a.mp4', 't2')} />)
    expect(videoSrc(container)).toBe(signed('a.mp4', 't2'))
  })
})
