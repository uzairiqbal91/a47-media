/**
 * ENG-841 — the tiles under a sent message. A video is known by its bucket: it gets a film tile
 * (never an `<img>` of a video link, never a promote button), and "expired" is kept for an
 * attachment whose object is really gone — the one with no signed link.
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ChatMessage, type ChatMessageData } from '../ChatMessage'

const WS = 'cb2926c0-0006-403f-b9ac-ff6903e46287'

function sent(attachments: Array<{ path: string; name?: string; url?: string }>): ChatMessageData {
  return { id: 'm1', role: 'user', messageType: 'text', content: 'Watch this', metadata: { attachments }, isOwn: true }
}

describe('sent attachment tiles', () => {
  it('a live video shows a film tile, not an image and not "expired"', () => {
    render(
      <ChatMessage
        message={sent([{ path: `agent-chat-video/${WS}/a.mov`, name: 'IMG_0101.MOV', url: 'https://x.test/a.mov?token=t' }])}
        onPromoteAttachment={vi.fn()}
      />,
    )
    expect(screen.getByTitle('IMG_0101.MOV').textContent).toBe('Video')
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText('expired')).toBeNull()
    expect(screen.queryByTitle('Save to brand kit')).toBeNull()
  })

  it('a video whose object is gone says "expired"', () => {
    render(<ChatMessage message={sent([{ path: `agent-chat-video/${WS}/a.mp4` }])} />)
    expect(screen.getByTitle('Attached video (expired)').textContent).toBe('expired')
  })

  it('an image keeps its picture and promote button, and says "expired" once gone', () => {
    const { unmount } = render(
      <ChatMessage
        message={sent([{ path: `agent-chat-attachments/${WS}/b.png`, name: 'logo.png', url: 'https://x.test/b.png' }])}
        onPromoteAttachment={vi.fn()}
      />,
    )
    expect(screen.getByRole('img', { name: 'logo.png' }).getAttribute('src')).toBe('https://x.test/b.png')
    expect(screen.getByTitle('Save to brand kit')).toBeTruthy()
    unmount()

    render(<ChatMessage message={sent([{ path: `agent-chat-attachments/${WS}/b.png` }])} />)
    expect(screen.getByTitle('Attached image (expired)').textContent).toBe('expired')
  })
})
