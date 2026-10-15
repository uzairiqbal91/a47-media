import { act, fireEvent, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CreationCard, type CreationCardProps } from './creation-card'

const props: CreationCardProps = {
  id: 'video:example', kind: 'video', state: 'default', title: 'Newsroom', meta: '5 s',
  videoSrc: 'https://media.example/video.mp4?token=signed',
}

describe('CreationCard video loading', () => {
  it('recovers an image preview to the original without changing the open action', () => {
    const onOpen = vi.fn()
    const { container } = render(<CreationCard {...props} kind="image" videoSrc={undefined} src="https://media.example/thumb.webp" fallbackSrc="https://media.example/original.png" onOpen={onOpen} />)
    const image = container.querySelector('img')!
    expect(image).toHaveAttribute('src', 'https://media.example/thumb.webp')
    fireEvent.error(image)
    expect(image).toHaveAttribute('src', 'https://media.example/original.png')
    fireEvent.click(screen.getByRole('button'))
    expect(onOpen).toHaveBeenCalledOnce()
  })

  let callback: IntersectionObserverCallback
  let observer: { observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }

  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
    observer = { observe: vi.fn(), disconnect: vi.fn() }
    vi.stubGlobal('IntersectionObserver', class {
      constructor(onIntersection: IntersectionObserverCallback) { callback = onIntersection }
      observe = observer.observe
      disconnect = observer.disconnect
    })
  })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  function intersect(visible: boolean) {
    act(() => callback([{ isIntersecting: visible, intersectionRatio: visible ? 1 : 0 } as IntersectionObserverEntry], observer as unknown as IntersectionObserver))
  }

  it('withholds the video file address in server-rendered cards', () => {
    const html = renderToString(<CreationCard {...props} />)
    expect(html).not.toContain(props.videoSrc)
    expect(html).toContain('preload="none"')
  })

  it('defers the clip until visible and keeps its source after scrolling away', () => {
    const { container, unmount } = render(<CreationCard {...props} />)
    const video = container.querySelector('video')!
    expect(video).not.toHaveAttribute('src')
    expect(video).toHaveAttribute('preload', 'none')
    intersect(false)
    expect(video).not.toHaveAttribute('src')
    intersect(true)
    expect(video).toHaveAttribute('src', `${props.videoSrc}#t=0.1`)
    expect(video).toHaveAttribute('preload', 'metadata')
    expect(video).not.toHaveAttribute('autoplay')
    expect(video).not.toHaveAttribute('controls')
    intersect(false)
    expect(video).toHaveAttribute('src', `${props.videoSrc}#t=0.1`)
    unmount()
    expect(observer.disconnect).toHaveBeenCalled()
  })

  it('can open the original preview through the button before the thumbnail loads', () => {
    const onOpen = vi.fn()
    const { container } = render(<CreationCard {...props} onOpen={onOpen} />)
    fireEvent.click(screen.getByRole('button', { name: 'Preview Newsroom' }))
    expect(onOpen).toHaveBeenCalledOnce()
    expect(container.querySelector('video')).not.toHaveAttribute('src')
  })

  it('observes a completed thumbnail when a generating card changes in place', () => {
    const { container, rerender } = render(<CreationCard {...props} state="generating" />)
    expect(container.querySelector('video')).toBeNull()
    expect(observer.observe).not.toHaveBeenCalled()
    rerender(<CreationCard {...props} />)
    expect(observer.observe).toHaveBeenCalledWith(container.querySelector('video'))
    intersect(true)
    expect(container.querySelector('video')).toHaveAttribute('src', `${props.videoSrc}#t=0.1`)
  })

  it('keeps an existing poster while deferring the video file', () => {
    const { container } = render(<CreationCard {...props} src="https://media.example/poster.webp" />)
    expect(container.querySelector('video')).not.toHaveAttribute('src')
    expect(container.querySelector('img')).toHaveAttribute('loading', 'lazy')
    expect(observer.observe).toHaveBeenCalled()
  })

})
