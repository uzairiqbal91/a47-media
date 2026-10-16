import { render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreationRow, StageList } from './creation-row'

afterEach(() => vi.useRealTimers())

describe('CreationRow', () => {
  it('opens the preview from the row, with Download as a sibling button and the date in a time element', () => {
    const onOpen = vi.fn(), onDownload = vi.fn()
    render(<StageList label="Creations"><CreationRow id="video:1" kind="video" title="Sneaker drop" detail="Seedance 2.0 · 5 s · 1080p"
      createdAt="2025-09-03T09:00:00.000Z" selected onOpen={onOpen} download={{ onDownload }} /></StageList>)

    const row = within(screen.getByRole('list', { name: 'Creations' })).getByRole('listitem')
    const open = within(row).getByRole('button', { name: /^Sneaker drop/ })
    expect(open).toHaveAttribute('data-media-key', 'video:1')
    expect(open).toHaveAttribute('aria-current', 'true')
    expect(open).not.toContainElement(screen.getByRole('button', { name: 'Download Sneaker drop' }))
    expect(within(row).getByText('Seedance 2.0 · 5 s · 1080p')).toBeInTheDocument()
    expect(row.querySelector('time')).toHaveAttribute('dateTime', '2025-09-03T09:00:00.000Z')
    expect(row.querySelector('img, video')).toBeNull()

    open.click()
    screen.getByRole('button', { name: 'Download Sneaker drop' }).click()
    expect(onOpen).toHaveBeenCalledOnce()
    expect(onDownload).toHaveBeenCalledOnce()
  })

  it('shows the generating bar in the action slot and the state as its second line', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-14T10:03:00.000Z'))
    render(<CreationRow id="video:2" kind="video" title="Drop" detail="Seedance 2.5" createdAt="2026-10-14T10:00:00.000Z"
      generating={{ startedAt: '2026-10-14T10:00:00.000Z', estimateSeconds: 120 }} onOpen={vi.fn()} download={{ onDownload: vi.fn() }} />)
    expect(screen.getByRole('progressbar', { name: 'Generating Drop' })).toHaveAttribute('aria-valuenow', '95')
    expect(screen.getByText('Taking longer than usual')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument()
  })

  it('runs the bar to 100% while finishing, with no Download yet', () => {
    render(<CreationRow id="video:4" kind="video" title="Drop" detail="Seedance" createdAt="2026-10-14T10:00:00.000Z"
      generating={{ startedAt: '2026-10-14T10:00:00.000Z', estimateSeconds: 120 }} finishing onOpen={vi.fn()} download={{ onDownload: vi.fn() }} />)
    expect(screen.getByRole('progressbar', { name: 'Generating Drop' })).toHaveAttribute('aria-valuenow', '100')
    expect(screen.queryByRole('button', { name: /Download/ })).not.toBeInTheDocument()
  })

  it('leaves a cancelled row’s slot empty', () => {
    render(<CreationRow id="video:3" kind="video" title="Drop" detail="Cancelled · Credits returned" createdAt="2026-10-14T10:00:00.000Z" onOpen={vi.fn()} />)
    expect(screen.getByText('Cancelled · Credits returned')).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })
})
