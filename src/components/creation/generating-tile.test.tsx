import { act, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GeneratingTile, useGenerationFinish } from './generating-tile'

const started = '2026-10-14T10:00:00.000Z'

describe('GeneratingTile', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-14T10:00:10.000Z'))
  })
  afterEach(() => vi.useRealTimers())

  it('fills from created_at, so a reload keeps the bar where it was, and moves every second', () => {
    render(<GeneratingTile id="video:1" title="Sneaker drop" kind="video" startedAt={started} estimateSeconds={20} onOpen={vi.fn()} />)
    const bar = screen.getByRole('progressbar', { name: 'Generating Sneaker drop' })
    expect(bar).toHaveAttribute('aria-valuenow', '50')
    expect(bar).toHaveAttribute('aria-valuetext', 'about 20 s')

    act(() => { vi.advanceTimersByTime(5000) })
    expect(bar).toHaveAttribute('aria-valuenow', '75')

    act(() => { vi.advanceTimersByTime(10_000) })
    expect(bar).toHaveAttribute('aria-valuenow', '95')
    expect(bar).toHaveAttribute('aria-valuetext', 'Taking longer than usual')
    expect(screen.getByText('Taking longer than usual')).toBeInTheDocument()
  })

  it('opens the preview and shows no Download or favourite', () => {
    const onOpen = vi.fn()
    render(<GeneratingTile id="image:1" title="Cup" startedAt={started} estimateSeconds={20} lead="1 of 4" onOpen={onOpen} />)
    expect(screen.getByText('1 of 4 · about 20 s')).toBeInTheDocument()
    screen.getByRole('button', { name: 'Open Cup, generating' }).click()
    expect(onOpen).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: /Download|Favourite/ })).not.toBeInTheDocument()
  })

  it('runs to 100% when finishing', () => {
    render(<GeneratingTile id="image:1" title="Cup" startedAt={started} estimateSeconds={20} finishing />)
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  })

  it('clears the shared page clock when the last tile leaves', () => {
    const { unmount } = render(<GeneratingTile id="image:1" title="Cup" startedAt={started} estimateSeconds={20} />)
    expect(vi.getTimerCount()).toBeGreaterThan(0)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('useGenerationFinish', () => {
  type Row = { id: string; status: string; title: string }
  const run = (rows: Row[]) => rows

  it('announces "{title} is ready" once and holds the tile for 200 ms', () => {
    vi.useFakeTimers()
    const announce = vi.fn()
    const { result, rerender } = renderHook(({ rows }) => useGenerationFinish(rows, row => row.status === 'processing', row => row.status === 'completed', row => row.title, announce),
      { initialProps: { rows: run([{ id: 'a', status: 'processing', title: 'Sneaker drop' }]) } })
    rerender({ rows: run([{ id: 'a', status: 'completed', title: 'Sneaker drop' }]) })
    expect(announce).toHaveBeenCalledExactlyOnceWith('Sneaker drop is ready')
    expect(result.current('a')).toBe(true)
    act(() => { vi.advanceTimersByTime(200) })
    expect(result.current('a')).toBe(false)
    rerender({ rows: run([{ id: 'a', status: 'completed', title: 'Sneaker drop' }]) })
    expect(announce).toHaveBeenCalledOnce()
    vi.useRealTimers()
  })

  it('counts Image Studio placeholders swapped for real rows', () => {
    const announce = vi.fn()
    const { rerender } = renderHook(({ rows }) => useGenerationFinish(rows, row => row.status === 'processing', row => row.status === 'completed', row => row.title, announce),
      { initialProps: { rows: run([{ id: 'placeholder-1', status: 'processing', title: 'Cup' }, { id: 'placeholder-2', status: 'processing', title: 'Cup' }]) } })
    rerender({ rows: run([{ id: 'real-1', status: 'completed', title: 'Cup' }, { id: 'real-2', status: 'completed', title: 'Cup' }]) })
    expect(announce).toHaveBeenCalledExactlyOnceWith('2 creations are ready')
  })
})
