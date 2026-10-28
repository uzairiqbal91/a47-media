import { render, screen } from '@testing-library/react'
import { useState } from 'react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { MediaDetailDialog } from '../MediaDetailDialog'
import { downloadFile } from '@/components/ai-videos/utils'

vi.mock('@/components/ai-videos/utils', () => ({ downloadFile: vi.fn() }))

const image: MediaLibraryItem = {
  key: 'image:11111111-1111-4111-8111-111111111111', id: '11111111-1111-4111-8111-111111111111', type: 'image', title: 'Stone arch', createdAt: '2026-08-30T08:00:00.000Z', status: 'completed', refunded: false, isFavorite: false, mediaUrl: 'https://media.example/image.png', durationSeconds: null, prompt: 'A stone arch at dusk', model: 'gpt-image-2',
}
const video: MediaLibraryItem = { ...image, key: 'video:22222222-2222-4222-8222-222222222222', id: '22222222-2222-4222-8222-222222222222', type: 'video', title: 'Ocean passage', mediaUrl: 'https://media.example/video.mp4', prompt: 'A sea turtle swims through a reef', durationSeconds: 8 }
const voice: MediaLibraryItem = { ...image, key: 'voice:33333333-3333-4333-8333-333333333333', id: '33333333-3333-4333-8333-333333333333', type: 'voice', title: 'Morning briefing', mediaUrl: 'https://media.example/voice.mp3', prompt: 'This is the actual voice script.', model: 'ilmu-tts-v2', modelLabel: 'ILMU TTS v2', voiceLabel: 'Malaysian Female', provider: 'ilmu', durationSeconds: 42 }

describe('MediaDetailDialog', () => {
  it('copies music lyrics from the preview', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const item: MediaLibraryItem = { ...voice, key: `voice:music:${voice.id}`, audioSourceKind: 'music',
      title: 'New light', prompt: 'Warm indie pop', provider: 'google', modelLabel: 'Lyria 3.5',
      musicTrackType: 'song', musicLength: 'full', musicLyrics: '[Verse]\nNew light', musicLyricsLabel: 'Lyrics', creditsCharged: 2 }
    render(<MediaDetailDialog open item={item} items={[item]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Make another' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download MP3' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copy lyrics' }))
    expect(writeText).toHaveBeenCalledWith('[Verse]\nNew light')
  })

  it('shows audio usage in dollars and only one returned-usage message', () => {
    const item: MediaLibraryItem = { ...voice, status: 'failed', mediaUrl: null, creditsCharged: 125, refunded: true }
    render(<MediaDetailDialog open item={item} items={[item]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)
    expect(screen.getByText('Usage')).toBeInTheDocument()
    expect(screen.getByText('$1.25 · Returned')).toBeInTheDocument()
    expect(screen.getByText('This audio didn’t work. Usage returned.')).toBeInTheDocument()
    expect(screen.queryByText(/credits/i)).not.toBeInTheDocument()
  })

  it('omits the lyrics panel for Music without verified or supplied lyrics', () => {
    const item: MediaLibraryItem = { ...voice, key: `voice:music:${voice.id}`, audioSourceKind: 'music',
      title: 'Piano bed', prompt: 'Gentle piano', musicTrackType: 'background', musicLyrics: null, musicLyricsLabel: null }
    render(<MediaDetailDialog open item={item} items={[item]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Copy lyrics' })).toBeNull()
    expect(screen.queryByText('Lyrics')).toBeNull()
  })
  it('returns focus to its originating card after Escape', async () => {
    const user = userEvent.setup()
    function Controlled() { const [open, setOpen] = useState(false); return <><button data-media-key={image.key} type="button" onClick={() => setOpen(true)}>Origin</button><MediaDetailDialog open={open} item={image} items={[image]} onOpenChange={setOpen} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} /></> }
    render(<Controlled />)
    const trigger = screen.getByRole('button', { name: 'Origin' }); await user.click(trigger)
    await user.keyboard('{Escape}')
    expect(trigger).toHaveFocus()
  })

  it.each([[image, 'Create variation'], [video, 'Refine video'], [voice, 'Edit script']])('hands %s.type off with a safe prompt or script', async (item, action) => {
    const user = userEvent.setup(); const onCreate = vi.fn()
    render(<MediaDetailDialog open item={item} items={[item]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={onCreate} />)
    await user.click(screen.getByRole('button', { name: action }))
    expect(onCreate).toHaveBeenCalledWith(...(item.type === 'video' ? [item, 'video'] as const : [item] as const))
  })

  it('hands image regeneration to the supported image creation flow', async () => {
    const user = userEvent.setup(); const onCreate = vi.fn()
    render(<MediaDetailDialog open item={image} items={[image]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={onCreate} />)
    await user.click(screen.getByRole('button', { name: 'Regenerate' }))
    expect(onCreate).toHaveBeenCalledWith(image)
  })

  it('downloads through the existing blob helper instead of a signed-url anchor', async () => {
    const user = userEvent.setup()
    render(<MediaDetailDialog open item={image} items={[image]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(downloadFile).toHaveBeenCalledWith(image.mediaUrl, 'image-11111111.png')
  })

})
