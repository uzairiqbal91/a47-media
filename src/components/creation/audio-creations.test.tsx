import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AudioCreations, audioDetail, type AudioCreation } from './audio-creations'

const item = (id: string, overrides: Partial<AudioCreation> = {}): AudioCreation => ({
  id, key: `voice:music:${id}`, title: `Track ${id}`, detail: audioDetail('Lyria 3 Clip', 130, 'MP3'), createdAt: '2026-10-14T10:00:00.000Z',
  state: 'ready', url: `https://media.example/${id}.mp3`, filename: `music-${id}.mp3`, format: 'MP3', ...overrides,
})

describe('AudioCreations (ENG-1312)', () => {
  it('reads one short detail line: "Lyria 3 Clip · 2:10 · MP3"', () => {
    expect(audioDetail('Lyria 3 Clip', 130, 'MP3')).toBe('Lyria 3 Clip · 2:10 · MP3')
    expect(audioDetail('Maia', null, 'WAV')).toBe('Maia · WAV')
  })

  it('shows running items as the generating tile and failed ones as "Didn’t work" with Try again', () => {
    const onRetry = vi.fn()
    render(<AudioCreations label="Music creations" view="grid" sort="newest" onOpen={vi.fn()} onRetry={onRetry} items={[
      item('a', { state: 'generating', lead: 'Checking whether it finished', createdAt: new Date().toISOString() }),
      item('b', { state: 'failed', failedMeta: '$0.10 returned' }),
    ]} />)
    expect(screen.getByRole('progressbar', { name: 'Generating Track a' })).toHaveAttribute('aria-valuetext', expect.stringMatching(/^Checking whether it finished · /))
    expect(screen.getByText('Didn’t work')).toBeInTheDocument()
    expect(screen.getByText('$0.10 returned')).toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again: Track b' }).click()
    expect(onRetry).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }))
  })

  it('sorts by created date and leaves failed items out of the list', () => {
    render(<AudioCreations label="Music creations" view="list" sort="oldest" onOpen={vi.fn()} items={[
      item('new', { createdAt: '2026-10-14T12:00:00.000Z' }), item('old', { createdAt: '2026-10-13T12:00:00.000Z' }), item('bad', { state: 'failed' }),
    ]} />)
    const rows = within(screen.getByRole('list', { name: 'Music creations' })).getAllByRole('listitem')
    expect(rows.map(row => row.querySelector('[title]')?.getAttribute('title'))).toEqual(['Track old', 'Track new'])
  })
})
