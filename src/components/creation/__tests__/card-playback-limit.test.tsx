import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MediaCard } from '@/components/patterns/MediaCard'
import { CardPlaybackLimit, CardPlaybackSlots, VisibleCardVideo } from '../visible-card-video'

// ENG-1316 Part B: Home loads and plays at most four card videos at once.

describe('CardPlaybackSlots', () => {
  it('gives turns to the first four and passes a freed turn to the next one waiting', () => {
    const slots = new CardPlaybackSlots(4)
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) slots.want(id)
    expect(['a', 'b', 'c', 'd', 'e', 'f'].map(slots.has)).toEqual([true, true, true, true, false, false])

    slots.release('b')
    expect(slots.has('b')).toBe(false)
    expect(slots.has('e')).toBe(true)
    expect(slots.has('f')).toBe(false)

    slots.release('f')
    slots.release('a')
    expect(slots.has('f')).toBe(false)
  })

  it('tells listeners when turns change', () => {
    const slots = new CardPlaybackSlots(1)
    const listener = vi.fn()
    slots.subscribe(listener)
    slots.want('a')
    slots.want('b')
    slots.release('a')
    expect(listener).toHaveBeenCalledTimes(3)
    expect(slots.has('b')).toBe(true)
  })
})

describe('VisibleCardVideo under a CardPlaybackLimit', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private callback: IntersectionObserverCallback) {}
      observe(target: Element) {
        this.callback([{ target, isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
      disconnect() {}
      unobserve() {}
    })
  })
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('loads only four of six videos on screen', () => {
    const { container } = render(
      <CardPlaybackLimit max={4}>
        {Array.from({ length: 6 }, (_, index) => <VisibleCardVideo key={index} src={`/clip-${index}.mp4`} poster={`/still-${index}.webp`} />)}
      </CardPlaybackLimit>,
    )
    const sources = [...container.querySelectorAll('video')].map((video) => video.getAttribute('src'))
    expect(sources.filter(Boolean)).toEqual(['/clip-0.mp4', '/clip-1.mp4', '/clip-2.mp4', '/clip-3.mp4'])
  })

  it('shows only stills when Data Saver is on', async () => {
    vi.stubGlobal('navigator', { ...navigator, connection: { saveData: true } })
    const { container, findAllByText } = render(
      <CardPlaybackLimit max={4}>
        <VisibleCardVideo src="/clip.mp4" poster="/still.webp" />
        <span>ready</span>
      </CardPlaybackLimit>,
    )
    await findAllByText('ready')
    expect(container.querySelector('video')).not.toHaveAttribute('src')
  })

  it('keeps the old behaviour without a limit', () => {
    const { container } = render(<>{Array.from({ length: 6 }, (_, index) => <VisibleCardVideo key={index} src={`/clip-${index}.mp4`} poster="/still.webp" />)}</>)
    expect([...container.querySelectorAll('video')].filter((video) => video.getAttribute('src'))).toHaveLength(6)
  })
})

describe('MediaCard coverLoading="visible"', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  it('requests the still only once the card comes near the screen', () => {
    let notify: ((entries: IntersectionObserverEntry[]) => void) | null = null
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: IntersectionObserverCallback) { notify = (entries) => callback(entries, this as unknown as IntersectionObserver) }
      observe() {}
      disconnect() {}
      unobserve() {}
    })
    const { container } = render(<MediaCard title="Card" posterSrc="/still.webp" coverLoading="visible" />)
    expect(container.querySelector('img')).toBeNull()
    act(() => notify?.([{ isIntersecting: true } as IntersectionObserverEntry]))
    expect(container.querySelector('img')).toHaveAttribute('src', '/still.webp')
  })
})
