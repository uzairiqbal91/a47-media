/**
 * ENG-1624 — "Ask @creator for permission": a ready-written message to copy and edit, and the
 * quickest way to reach the creator (an Instagram DM; on other platforms, the post to reply under).
 */
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

import { AskCreatorPermission } from './AskCreatorPermission'
import { creatorName, creatorPostUrl, permissionLink, permissionMessage } from '@/lib/clip-reel/creator-permission'

describe('the message and the link', () => {
  it('names the clip, offers credit, context and a Collab, and asks for a clear yes', () => {
    const text = permissionMessage({ handle: 'georgebxckley', platform: 'tiktok', postUrl: 'https://www.tiktok.com/@georgebxckley/video/7697598019763588374' })
    expect(text).toContain('Hi @georgebxckley!')
    expect(text).toContain('https://www.tiktok.com/@georgebxckley/video/7697598019763588374')
    expect(text).toContain('our page')
    expect(text).toMatch(/credit you by name/)
    expect(text).toMatch(/Collab/)
    expect(text).toMatch(/"yes"/)
  })

  it('Instagram opens a DM to the creator; TikTok, X and YouTube open the post to reply under', () => {
    expect(permissionLink('instagram', '@life.withthepintos', 'https://www.instagram.com/p/A/')).toEqual({ url: 'https://ig.me/m/life.withthepintos', label: 'Message @life.withthepintos on Instagram' })
    expect(permissionLink('tiktok', '@georgebxckley', 'https://www.tiktok.com/@georgebxckley/video/1')).toEqual({ url: 'https://www.tiktok.com/@georgebxckley/video/1', label: 'Reply to @georgebxckley on TikTok' })
    expect(permissionLink('x', 'Amer_Abdulla', 'https://x.com/Amer_Abdulla/status/1')?.label).toBe('Reply to @Amer_Abdulla on X')
  })

  it('a YouTube channel name is not given an @', () => {
    expect(creatorName('Digital Trends')).toBe('Digital Trends')
    expect(permissionMessage({ handle: 'Digital Trends', platform: 'youtube', postUrl: 'https://www.youtube.com/shorts/abcdef' })).toContain('Hi Digital Trends!')
    expect(permissionLink('youtube', 'Digital Trends', 'https://youtu.be/abcdef')?.label).toBe('Reply to Digital Trends on YouTube')
  })

  it('a link that is not https on the platform itself is never offered nor put in the message', () => {
    for (const bad of ['http://x.com/a/status/1', 'data:text/html,hi', 'https://x.com.evil.io/a/status/1', 'https://evil.io/x.com']) {
      expect(permissionLink('x', '@a', bad)).toBeNull()
      expect(permissionMessage({ handle: '@a', platform: 'x', postUrl: bad })).not.toContain(bad)
    }
    expect(creatorPostUrl('tiktok', 'https://vm.tiktok.com/ZS123/')).toBe('https://vm.tiktok.com/ZS123/')
  })
})

describe('AskCreatorPermission', () => {
  it('opens to an editable message, copies it, and links to the creator', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    render(<AskCreatorPermission handle="@georgebxckley" platform="tiktok" postUrl="https://www.tiktok.com/@georgebxckley/video/1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Ask @georgebxckley for permission' }))
    const box = screen.getByLabelText('Message to @georgebxckley') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'Hi! May we share it?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Hi! May we share it?'))
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Reply to @georgebxckley on TikTok' }).getAttribute('href')).toBe('https://www.tiktok.com/@georgebxckley/video/1')
  })

  it('a copy the browser refuses says so', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => { throw new Error('denied') }) } })
    render(<AskCreatorPermission handle="x" platform="x" postUrl="https://x.com/x/status/1" />)
    fireEvent.click(screen.getByRole('button', { name: 'Ask @x for permission' }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
  })
})

describe('two asks for the same creator', () => {
  it('each message box has its own label', () => {
    render(<><AskCreatorPermission handle="@a" platform="x" postUrl="https://x.com/a/status/1" /><AskCreatorPermission handle="@a" platform="x" postUrl="https://x.com/a/status/2" /></>)
    for (const b of screen.getAllByRole('button', { name: 'Ask @a for permission' })) fireEvent.click(b)
    const boxes = screen.getAllByLabelText('Message to @a') as HTMLTextAreaElement[]
    expect(boxes).toHaveLength(2)
    expect(boxes[0].id).not.toBe(boxes[1].id)
    expect(boxes[1].value).toContain('status/2')
  })
})
