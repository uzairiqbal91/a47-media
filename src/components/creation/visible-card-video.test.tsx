import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VisibleCardVideo } from './visible-card-video'
import { MediaCard } from '@/components/patterns/MediaCard'

const preference = vi.hoisted(() => ({ reduced: false }))
vi.mock('@/hooks/useReducedMotion', () => ({ useReducedMotion: () => preference.reduced }))
let observers: Map<Element, IntersectionObserverCallback>
let play: ReturnType<typeof vi.spyOn>
let pause: ReturnType<typeof vi.spyOn>

function intersect(element: Element, visible: boolean) {
  act(() => observers.get(element)!([{ target: element, isIntersecting: visible, intersectionRatio: visible ? 1 : 0 } as IntersectionObserverEntry], {} as IntersectionObserver))
}
function videoIn(container: HTMLElement) { return container.querySelector('video')! }
function setFrame(video: HTMLVideoElement, width: number, height = width) {
  Object.defineProperty(video, 'videoWidth', { value: width, configurable: true })
  Object.defineProperty(video, 'videoHeight', { value: height, configurable: true })
}
function playable(video: HTMLVideoElement) {
  setFrame(video, 1280, 720)
  fireEvent.playing(video)
}

beforeEach(() => {
  preference.reduced = false
  observers = new Map()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(element: Element) { observers.set(element, this.callback) }
    disconnect() {}
  })
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('VisibleCardVideo lifecycle', () => {
  it('loads and plays muted only when visible, then pauses offscreen', () => {
    const { container } = render(<VisibleCardVideo src="/clip.mp4" poster="/poster.jpg" />)
    const video = videoIn(container)
    expect(video).not.toHaveAttribute('src')
    expect(play).not.toHaveBeenCalled()
    expect(video.muted).toBe(true)
    expect(video).toHaveAttribute('playsinline')
    intersect(video, true)
    expect(video).toHaveAttribute('src', '/clip.mp4')
    expect(play).toHaveBeenCalledOnce()
    const previousPauses = pause.mock.calls.length
    intersect(video, false)
    expect(pause.mock.calls.length).toBeGreaterThan(previousPauses)
  })

  it('pauses while the document is hidden and resumes when visible', () => {
    const { container } = render(<VisibleCardVideo src="/clip.mp4" />)
    const video = videoIn(container)
    intersect(video, true)
    const previousPauses = pause.mock.calls.length
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    fireEvent(document, new Event('visibilitychange'))
    expect(pause.mock.calls.length).toBeGreaterThan(previousPauses)
    play.mockClear()
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    fireEvent(document, new Event('visibilitychange'))
    expect(play).toHaveBeenCalledOnce()
  })

  it('pauses for an open dialog and resumes when the dialog closes', async () => {
    const { container } = render(<VisibleCardVideo src="/clip.mp4" />)
    const video = videoIn(container)
    intersect(video, true)
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    dialog.setAttribute('data-state', 'open')
    const previousPauses = pause.mock.calls.length
    await act(async () => { document.body.append(dialog) })
    expect(pause.mock.calls.length).toBeGreaterThan(previousPauses)
    play.mockClear()
    await act(async () => { dialog.remove() })
    expect(play).toHaveBeenCalledOnce()
  })

  it('does not autoplay with reduced motion and keeps an available poster', () => {
    preference.reduced = true
    const { container } = render(<VisibleCardVideo src="/clip.mp4" poster="/poster.jpg" />)
    const video = videoIn(container)
    intersect(video, true)
    expect(play).not.toHaveBeenCalled()
    expect(video).not.toHaveAttribute('src')
    // ENG-1316 Part B: the card's <img> shows the still; the video only gets it once it loads,
    // because a video's poster is fetched at once and never lazily.
    expect(video).not.toHaveAttribute('poster')
    expect(video).toHaveClass('opacity-0')
  })

  it('uses a paused first frame with reduced motion when no poster exists', () => {
    preference.reduced = true
    const { container } = render(<VisibleCardVideo src="/clip.mp4" />)
    const video = videoIn(container)
    intersect(video, true)
    setFrame(video, 1280, 720)
    fireEvent.loadedData(video)
    expect(video).toHaveAttribute('src', '/clip.mp4#t=0.1')
    expect(video).toHaveAttribute('preload', 'metadata')
    expect(video).toHaveClass('opacity-100')
    expect(play).not.toHaveBeenCalled()
  })

  it('retains the poster until a playable frame, including a zero-width playing event', () => {
    const { container } = render(<MediaCard title="Clip" kind="video" posterSrc="/poster.jpg" videoSrc="/clip.mp4" />)
    const video = videoIn(container)
    intersect(video, true)
    fireEvent.playing(video)
    expect(video).toHaveClass('opacity-0')
    expect(container.querySelector('img')).toHaveAttribute('src', '/poster.jpg')
    playable(video)
    expect(video).toHaveClass('opacity-100')
    fireEvent.error(video)
    expect(video).toHaveClass('opacity-0')
    expect(container.querySelector('img')).toHaveAttribute('src', '/poster.jpg')
  })

  it('handles autoplay rejection without hiding the poster', async () => {
    play.mockRejectedValueOnce(new DOMException('Autoplay blocked', 'NotAllowedError'))
    const { container } = render(<MediaCard title="Clip" kind="video" posterSrc="/poster.jpg" videoSrc="/clip.mp4" />)
    const video = videoIn(container)
    await act(async () => { intersect(video, true) })
    expect(video).toHaveClass('opacity-0')
    expect(container.querySelector('img')).toHaveAttribute('src', '/poster.jpg')
  })

  it('ENG-1376: keeps a posterless first frame when play() is refused or interrupted', async () => {
    let rejectPlay!: (error: unknown) => void
    play.mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectPlay = reject }))
    const { container } = render(<MediaCard title="Clip" kind="video" videoSrc="/clip.mp4" />)
    const video = videoIn(container)
    intersect(video, true)
    setFrame(video, 1280, 720)
    Object.defineProperty(video, 'readyState', { value: HTMLMediaElement.HAVE_CURRENT_DATA, configurable: true })
    fireEvent.loadedData(video)
    expect(video).toHaveClass('opacity-100')
    await act(async () => { rejectPlay(new DOMException('Interrupted by pause()', 'AbortError')) })
    expect(video).toHaveClass('opacity-100')
  })

  it('ENG-1376: a refused play() before any frame still shows the placeholder', async () => {
    play.mockRejectedValueOnce(new DOMException('Autoplay blocked', 'NotAllowedError'))
    const { container } = render(<MediaCard title="Clip" kind="video" videoSrc="/clip.mp4" />)
    const video = videoIn(container)
    await act(async () => { intersect(video, true) })
    expect(video).toHaveClass('opacity-0')
    expect(container.querySelector('[data-cover="placeholder"]')).toBeTruthy()
  })

  it('reloads a changed card source and resets its visible frame', () => {
    const { container, rerender } = render(<MediaCard title="Clip" kind="video" videoSrc="/first.mp4" />)
    const first = videoIn(container)
    intersect(first, true)
    playable(first)
    rerender(<MediaCard title="Clip" kind="video" videoSrc="/second.mp4" />)
    const second = videoIn(container)
    expect(second).not.toBe(first)
    expect(second).toHaveClass('opacity-0')
    intersect(second, true)
    expect(second).toHaveAttribute('src', '/second.mp4#t=0.1')
  })

  it('loads a replacement source while the same video remains visible', () => {
    const { container, rerender } = render(<VisibleCardVideo src="/first.mp4" />)
    const video = videoIn(container)
    intersect(video, true)
    rerender(<VisibleCardVideo src="/second.mp4" />)
    expect(video).toHaveAttribute('src', '/second.mp4#t=0.1')
  })

  it('paints a posterless frame from metadata and drops a broken poster', () => {
    const { container } = render(<MediaCard title="Paper boat" kind="video" posterSrc="/missing.jpg" videoSrc="/boat.mp4" />)
    const video = videoIn(container)
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[data-cover="placeholder"]')).toHaveClass('bg-muted')
    intersect(video, true)
    expect(video).toHaveAttribute('src', '/boat.mp4#t=0.1')
    expect(video).toHaveAttribute('preload', 'metadata')
    setFrame(video, 1280, 720)
    fireEvent.loadedData(video)
    expect(video).toHaveClass('opacity-100')
  })

  it('keeps a 16px frame hidden so a poster or the light tile can show', () => {
    const { container } = render(<MediaCard title="A quiet street at dusk" kind="video" posterSrc="/street.jpg" videoSrc="/street.mp4" />)
    const video = videoIn(container)
    expect(video).toHaveClass('absolute', 'inset-0', 'h-full', 'w-full', 'object-cover')
    intersect(video, true)
    setFrame(video, 16, 16)
    fireEvent.loadedData(video)
    fireEvent.playing(video)
    expect(video).toHaveClass('opacity-0')
    expect(container.querySelector('img')).toHaveAttribute('src', '/street.jpg')
    setFrame(video, 640, 640)
    fireEvent.loadedData(video)
    expect(video).toHaveClass('opacity-100')
    fireEvent.error(video)
    expect(video).toHaveClass('opacity-0')
    expect(container.querySelector('img')).toHaveAttribute('src', '/street.jpg')
  })

  it('falls back to the light film tile when a posterless clip cannot draw', () => {
    const { container } = render(<MediaCard title="A blue cube on a white table" kind="video" videoSrc="/cube.mp4" />)
    const video = videoIn(container)
    intersect(video, true)
    setFrame(video, 16, 16)
    fireEvent.loadedData(video)
    expect(video).toHaveClass('opacity-0')
    expect(container.querySelector('[data-cover="placeholder"]')).toHaveClass('bg-muted')
    fireEvent.error(video)
    expect(video).toHaveClass('opacity-0')
    expect(container.querySelector('[data-cover="placeholder"]')).toBeTruthy()
  })

  it('respects an explicit paused prop and resumes afterward', () => {
    const { container, rerender } = render(<VisibleCardVideo src="/clip.mp4" paused />)
    const video = videoIn(container)
    intersect(video, true)
    expect(play).not.toHaveBeenCalled()
    rerender(<VisibleCardVideo src="/clip.mp4" paused={false} />)
    expect(play).toHaveBeenCalledOnce()
  })

  it('pauses when a delayed play resolves after the card leaves the viewport', async () => {
    let resolvePlay!: () => void
    play.mockImplementationOnce(() => new Promise<void>(resolve => { resolvePlay = resolve }))
    const { container } = render(<VisibleCardVideo src="/clip.mp4" />)
    const video = videoIn(container)
    intersect(video, true)
    intersect(video, false)
    const previousPauses = pause.mock.calls.length
    await act(async () => { resolvePlay() })
    expect(pause.mock.calls.length).toBeGreaterThan(previousPauses)
  })
})
