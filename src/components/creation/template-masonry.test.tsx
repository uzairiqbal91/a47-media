import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TemplateMasonry, masonryPositions } from './template-masonry'
import { CreationCard } from './creation-card'
import { SAVED_GRID_CLASS, StageGrid } from '@/components/patterns/StudioHeader'
import { inspirationCatalog } from '@/lib/dashboard/inspiration-catalog'
import { VIDEO_STUDIO_TEMPLATES } from '@/lib/dashboard/video-studio-templates'

let width: number
let resize: () => void
beforeEach(() => {
  width = 1032
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resize = () => callback([], {} as ResizeObserver) }
    observe() {}
    disconnect() {}
  })
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

function expectPacked(ratios: number[], width: number, columns: number, gap: number) {
  const layout = masonryPositions(ratios, width, columns, gap)
  const bottoms = Array<number>(columns).fill(0)
  layout.positions.forEach((position, index) => {
    const column = Math.round(position.left / (position.width + gap))
    expect(position.top).toBeCloseTo(Math.min(...bottoms))
    expect(position.top).toBeCloseTo(bottoms[column])
    expect(position.height / position.width).toBeCloseTo(1 / ratios[index])
    bottoms[column] = position.top + position.height + gap
    expect(position.left + position.width).toBeLessThanOrEqual(width)
  })
  expect(layout.height).toBeCloseTo(Math.max(...bottoms) - gap)
}

describe('TemplateMasonry packing', () => {
  it('fills each shortest column without internal gaps for mixed native ratios', () => {
    const ratios = [...VIDEO_STUDIO_TEMPLATES, ...inspirationCatalog.slice(0, 6)].map(item => item.width / item.height)
    expectPacked(ratios, 1032, 4, 12)
    expectPacked(ratios, 640, 2, 12)
    expectPacked(ratios, 300, 1, 12)
  })

  it('reserves no height for an empty catalog and bounds invalid ratios', () => {
    expect(masonryPositions([], 600, 2, 12).height).toBe(0)
    const { positions } = masonryPositions([0, NaN, Infinity, -1], 600, 2, 12)
    for (const position of positions) expect(position.height).toBe(position.width)
  })

  it('reflows after container resizing and preserves the DOM order', () => {
    const ratios = [9 / 16, 16 / 9, 1, 3 / 4, 4 / 3]
    render(<TemplateMasonry ratios={ratios} label="Templates">{ratios.map((_, index) => <div key={index}>Template {index}</div>)}</TemplateMasonry>)
    const list = screen.getByRole('list', { name: 'Templates' })
    const before = Array.from(list.children, item => ({ left: (item as HTMLElement).style.left, width: (item as HTMLElement).style.width }))
    expect(before[3].left).not.toBe('0px')
    act(() => { width = 640; resize() })
    const positions = masonryPositions(ratios, 640, 2, 12)
    Array.from(list.children).forEach((item, index) => {
      expect(item).toHaveTextContent(`Template ${index}`)
      expect((item as HTMLElement).style.width).toBe(`${positions.positions[index].width}px`)
      expect((item as HTMLElement).style.top).toBe(`${positions.positions[index].top}px`)
      expect((item as HTMLElement).style.left).toBe(`${positions.positions[index].left}px`)
    })
    expect(list.style.height).toBe(`${positions.height}px`)
  })

  it('repacks filtered items immediately and uses two columns on phones', () => {
    width = 340
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390)
    const { rerender } = render(<TemplateMasonry ratios={[9 / 16, 16 / 9, 1]} label="Templates"><div>Portrait</div><div>Landscape</div><div>Square</div></TemplateMasonry>)
    const list = screen.getByRole('list', { name: 'Templates' })
    expect((list.children[0] as HTMLElement).style.width).toBe('165px')
    rerender(<TemplateMasonry ratios={[1]} label="Templates"><div>Square</div></TemplateMasonry>)
    expect(list.children).toHaveLength(1)
    expect((list.children[0] as HTMLElement).style.top).toBe('0px')
    expect(list.style.height).toBe('165px')
  })
})

describe('compact saved cards', () => {
  it('uses the shared compact grid class without changing ordinary stage grids', () => {
    render(<><StageGrid compact label="Saved"><div>Saved</div></StageGrid><StageGrid label="Starters"><div>Starter</div></StageGrid></>)
    expect(screen.getByRole('list', { name: 'Saved' }).className).toBe(SAVED_GRID_CLASS)
    expect(screen.getByRole('list', { name: 'Starters' })).toHaveClass('gap-6')
    expect(screen.getByRole('list', { name: 'Starters' })).not.toHaveClass('sm:grid-cols-[repeat(auto-fill,minmax(230px,248px))]')
  })

  it('keeps completed saved cards square and generating/failed states actionable', () => {
    const onRetry = vi.fn()
    const onDownload = vi.fn()
    render(<><CreationCard id="image:ready" state="selected" title="Ready" meta="Image" src="/ready.jpg" onOpen={vi.fn()} download={{ onDownload }} />
      <CreationCard id="image:pending" state="generating" title="Pending" meta="Generating" progress={0.4} />
      <CreationCard id="image:failed" state="failed" title="Failed" meta="Refunded" onRetry={onRetry} /></>)
    const card = screen.getByRole('button', { name: 'Preview Ready' }).closest('article')!
    expect(card).toHaveStyle({ aspectRatio: '1 / 1' })
    expect(card).toHaveClass('ring-2')
    expect(screen.getByRole('progressbar', { name: 'Generating Pending' })).toHaveAttribute('aria-valuenow', '40')
    screen.getByRole('button', { name: 'Try again: Failed' }).click()
    expect(onRetry).toHaveBeenCalledOnce()
    screen.getByRole('button', { name: 'Download Ready' }).click()
    expect(onDownload).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: /Recreate/ })).not.toBeInTheDocument()
  })
})
