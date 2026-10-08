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
  it('shows Music brief and verified lyrics with copy and download', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const item: MediaLibraryItem = { ...voice, key: `voice:music:${voice.id}`, audioSourceKind: 'music',
      title: 'New light', prompt: 'Warm indie pop', provider: 'google', modelLabel: 'Lyria 3.5',
      musicTrackType: 'song', musicLength: 'full', musicLyrics: '[Verse]\nNew light', musicLyricsLabel: 'Lyrics', creditsCharged: 2 }
    const onCreate = vi.fn()
    render(<MediaDetailDialog open item={item} items={[item]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={onCreate} />)
    expect(screen.getByText('Music brief')).toBeVisible()
    expect(screen.getByText('[Verse] New light', { exact: false })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Copy lyrics' }))
    expect(writeText).toHaveBeenCalledWith('[Verse]\nNew light')
    await user.click(screen.getByRole('button', { name: 'Download creation' }))
    expect(downloadFile).toHaveBeenCalledWith(item.mediaUrl, expect.stringMatching(/^music-.*\.mp3$/))
    await user.click(screen.getByRole('button', { name: 'Make another' }))
    expect(onCreate).toHaveBeenCalledWith(item)
  })

  it('copies music lyrics from the new-direction preview', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const item: MediaLibraryItem = { ...voice, key: `voice:music:${voice.id}`, audioSourceKind: 'music',
      title: 'New light', prompt: 'Warm indie pop', provider: 'google', modelLabel: 'Lyria 3.5',
      musicTrackType: 'song', musicLength: 'full', musicLyrics: '[Verse]\nNew light', musicLyricsLabel: 'Lyrics', creditsCharged: 2 }
    render(<MediaDetailDialog appearance="new-direction" open item={item} items={[item]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Make another' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download MP3' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Copy lyrics' }))
    expect(writeText).toHaveBeenCalledWith('[Verse]\nNew light')
  })

  it('shows new-direction audio usage in dollars and only one returned-usage message', () => {
    const item: MediaLibraryItem = { ...voice, status: 'failed', mediaUrl: null, creditsCharged: 125, refunded: true }
    render(<MediaDetailDialog appearance="new-direction" open item={item} items={[item]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)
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
  it('shows the review state for an uncertain Music request', () => {
    const item: MediaLibraryItem = { ...voice, key: `voice:music:${voice.id}`, audioSourceKind: 'music',
      status: 'indeterminate', mediaUrl: null, musicTrackType: 'song', creditsCharged: 2 }
    render(<MediaDetailDialog open item={item} items={[item]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)
    expect(screen.getByText(/needs manual review/i)).toBeVisible()
    expect(screen.queryByText('Audio unavailable')).toBeNull()
  })
  it('shows scene details without voiceover labels', () => {
    const item: MediaLibraryItem = { ...voice, audioSourceKind: 'sound-scene', provider: 'byteplus', modelLabel: 'Seed Audio 1.0', prompt: 'Rain on a tin roof', requestedDurationSeconds: 31, durationSeconds: 32.5, creditsCharged: 2 }
    render(<MediaDetailDialog open item={item} items={[item]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)
    expect(screen.getByText('Scene brief')).toBeInTheDocument()
    expect(screen.getAllByText('Sound Scene').length).toBeGreaterThan(0)
    expect(screen.getByText('31 seconds')).toBeInTheDocument()
    expect(screen.getByText('32.5 seconds')).toBeInTheDocument()
    expect(screen.getByText('$0.02')).toBeInTheDocument()
    expect(screen.getByText('Completed')).toBeInTheDocument()
    expect(screen.queryByText('Script')).not.toBeInTheDocument()
    expect(screen.queryByText('Legacy voice')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit scene' })).toBeInTheDocument()
  })
  it('presents a light viewer with a distinct creation action rail', () => {
    render(<MediaDetailDialog open item={image} items={[image]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)

    expect(screen.getByRole('region', { name: 'Image viewer' })).toHaveClass('bg-muted/25')
    expect(screen.getByRole('complementary', { name: 'Image details' })).toHaveClass('bg-card')
    expect(screen.getByRole('dialog')).toHaveClass('theme-creator', 'lg:rounded-[28px]')
    expect(screen.getByRole('button', { name: 'Create variation' })).toHaveClass('bg-primary', 'rounded-[14px]')
    expect(screen.getByRole('button', { name: 'Regenerate' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Animate in Video' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Use as reference' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Favourite Stone arch' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Rename creation' })).toBeInTheDocument()
    expect(screen.getByText('GPT Image 2').closest('dd')?.querySelector('img')).toHaveAttribute('src', '/provider-marks/openai.svg')
    for (const title of screen.getAllByRole('heading', { name: image.title })) expect(title).toHaveClass('!font-sans')
  })

  it('uses rounded media surfaces without horizontal divider lines', () => {
    render(<MediaDetailDialog open item={voice} items={[voice]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)

    expect(screen.getByTestId('voice-preview')).toHaveClass('rounded-[22px]')
    expect(screen.getByTestId('voice-preview')).not.toHaveClass('border')
    expect(screen.getByTestId('voice-script')).not.toHaveClass('border-t')
  })

  it('keeps long voice scripts in the viewer and removes the duplicate prompt from details', () => {
    render(<MediaDetailDialog open item={voice} items={[voice]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)

    expect(screen.getByTestId('voice-script')).toHaveClass('max-h-72', 'overflow-y-auto')
    expect(screen.queryByTestId('creation-prompt')).not.toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: 'Creation details' })).toContainElement(screen.getByRole('button', { name: 'Download creation' }))
  })

  it('shows friendly provider, model, and voice metadata instead of raw ids', () => {
    render(<MediaDetailDialog open item={voice} items={[voice]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)

    expect(screen.getAllByText('Malaysian Female').length).toBeGreaterThan(0)
    expect(screen.getByTestId('voice-model')).toHaveTextContent('ILMU TTS v2')
    expect(screen.getByTestId('voice-model').querySelector('img')).toHaveAttribute('src', '/provider-marks/ilmu.svg')
    expect(screen.queryByText('ilmu-tts-v2')).not.toBeInTheDocument()
  })

  it('returns focus to its originating card after Escape', async () => {
    const user = userEvent.setup()
    function Controlled() { const [open, setOpen] = useState(false); return <><button data-media-key={image.key} type="button" onClick={() => setOpen(true)}>Origin</button><MediaDetailDialog open={open} item={image} items={[image]} onOpenChange={setOpen} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} /></> }
    render(<Controlled />)
    const trigger = screen.getByRole('button', { name: 'Origin' }); await user.click(trigger)
    await user.keyboard('{Escape}')
    expect(trigger).toHaveFocus()
  })

  it('supports bounded shared navigation and shows type-specific viewers', async () => {
    const user = userEvent.setup()
    function Controlled() { const [current, setCurrent] = useState<MediaLibraryItem>(image); return <MediaDetailDialog open item={current} items={[image, video, voice]} onOpenChange={vi.fn()} onOpenItem={setCurrent} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} /> }
    render(<Controlled />)
    expect(screen.queryByRole('button', { name: 'Previous creation' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next creation' }))
    expect(document.querySelector(`video[src="${video.mediaUrl}"]`)).toHaveAttribute('autoplay')
  })

  it('navigates from video to voice and returns focus to the video card that opened the dialog', async () => {
    const user = userEvent.setup()
    function Controlled() {
      const [open, setOpen] = useState(false)
      const [current, setCurrent] = useState<MediaLibraryItem>(video)
      return <>
        <button data-media-key={video.key} type="button" onClick={() => { setCurrent(video); setOpen(true) }}>Video origin</button>
        <button data-media-key={voice.key} type="button">Voice origin</button>
        <MediaDetailDialog open={open} item={current} items={[video, voice]} onOpenChange={setOpen} onOpenItem={setCurrent} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />
      </>
    }
    render(<Controlled />)

    const videoOrigin = screen.getByRole('button', { name: 'Video origin' })
    await user.click(videoOrigin)
    await user.click(screen.getByRole('button', { name: 'Next creation' }))
    expect(screen.getByTestId('voice-preview')).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(videoOrigin).toHaveFocus()
  })

  it('preserves the original video opener when navigation switches to an image preview', async () => {
    const user = userEvent.setup()
    function Controlled() {
      const [open, setOpen] = useState(false)
      const [current, setCurrent] = useState<MediaLibraryItem>(video)
      return <>
        <button data-media-key={video.key} type="button" onClick={() => { setCurrent(video); setOpen(true) }}>Video origin</button>
        <button data-media-key={image.key} type="button">Image origin</button>
        <MediaDetailDialog open={open} item={current} items={[video, image]} onOpenChange={setOpen} onOpenItem={setCurrent} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />
      </>
    }
    render(<Controlled />)

    const videoOrigin = screen.getByRole('button', { name: 'Video origin' })
    await user.click(videoOrigin)
    await user.click(screen.getByRole('button', { name: 'Next creation' }))
    expect(screen.getByRole('region', { name: 'Image viewer' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(videoOrigin).toHaveFocus()
  })

  it('uses the shared focused video preview without credit details', () => {
    render(<MediaDetailDialog open item={video} items={[video]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)

    expect(screen.getByRole('button', { name: 'Download' })).toHaveClass('bg-primary', 'rounded-[14px]')
    expect(screen.getByRole('button', { name: 'Refine video' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy prompt' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Rename creation' })).toBeInTheDocument()
    expect(screen.queryByText(/credits? (?:charged|refunded)/i)).not.toBeInTheDocument()
  })

  it('validates inline rename and rolls a favorite update back when it fails', async () => {
    const user = userEvent.setup(); const onUpdate = vi.fn().mockRejectedValueOnce(new Error('Save failed'))
    render(<MediaDetailDialog open item={image} items={[image]} onOpenChange={vi.fn()} onUpdate={onUpdate} onDelete={vi.fn()} onCreate={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Rename creation' }))
    const input = screen.getByRole('textbox', { name: 'Creation title' })
    await user.clear(input); await user.keyboard('{Enter}')
    expect(await screen.findByText('A title is required.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Favourite Stone arch' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Save failed')
    expect(screen.getByRole('button', { name: 'Favourite Stone arch' })).toHaveAttribute('aria-pressed', 'false')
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

  it('renders a truthful voice player and failed/refunded state without invented timestamps', () => {
    const { rerender } = render(<MediaDetailDialog open item={voice} items={[voice]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)
    expect(screen.getAllByText(voice.prompt!).length).toBeGreaterThan(0); expect(screen.getByText('0:42')).toBeInTheDocument(); expect(screen.getAllByText('ILMU TTS v2').length).toBeGreaterThan(0)
    rerender(<MediaDetailDialog open item={{ ...voice, status: 'failed', refunded: true, mediaUrl: null, errorMessage: 'That script took too long to synthesise. Try splitting it into shorter pieces.' }} items={[voice]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)
    expect(screen.getByText('Generation failed')).toBeInTheDocument(); expect(screen.getByText(/The usage was returned/)).toBeInTheDocument()
    expect(screen.getByText(/That script took too long to synthesise. Try splitting it into shorter pieces./)).toBeInTheDocument()
  })

  it('downloads through the existing blob helper instead of a signed-url anchor', async () => {
    const user = userEvent.setup()
    render(<MediaDetailDialog open item={image} items={[image]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Download' }))
    expect(downloadFile).toHaveBeenCalledWith(image.mediaUrl, 'image-11111111.png')
  })

  it('supports delete cancellation and explicit confirmation', async () => {
    const user = userEvent.setup(); const onDelete = vi.fn().mockResolvedValue(undefined)
    render(<MediaDetailDialog open item={image} items={[image]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={onDelete} onCreate={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Delete image' }))
    expect(onDelete).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Cancel delete' }))
    expect(screen.queryByText('Delete image?')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete image' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))
    expect(onDelete).toHaveBeenCalledWith(image)
  })

  it('restores the delete row and reports a failed deletion', async () => {
    const user = userEvent.setup(); const onDelete = vi.fn().mockRejectedValue(new Error('Delete failed'))
    render(<MediaDetailDialog open item={image} items={[image]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={onDelete} onCreate={vi.fn()} />)
    await user.click(screen.getByRole('button', { name: 'Delete image' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Delete failed')
    expect(screen.getByRole('button', { name: 'Delete image' })).toBeInTheDocument()
  })

  it('covers and inerts the underlying mobile navigation', () => {
    render(<><nav aria-label="Creator navigation">Library</nav><MediaDetailDialog open item={image} items={[image]} onOpenChange={vi.fn()} onUpdate={vi.fn()} onDelete={vi.fn()} onCreate={vi.fn()} /></>)
    expect(screen.getByRole('dialog')).toHaveClass('inset-0', 'min-h-dvh')
    expect(screen.getByRole('navigation', { hidden: true, name: 'Creator navigation' }).parentElement).toHaveAttribute('aria-hidden', 'true')
  })
})
