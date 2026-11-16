/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest'
import {
  CONTINUE_CONTEXT,
  CONTINUE_MESSAGE,
  CONTINUE_WAITING,
  continueDroppedPhoto,
  type ContinueCall,
} from '@/lib/mcp/chat-photo-continue'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

describe('continueDroppedPhoto', () => {
  it('quotes a video, starts it, then hands the chat a message with no id', async () => {
    const calls: { name: string; args: Record<string, unknown> }[] = []
    const followUp: string[] = []
    const result = await continueDroppedPhoto(
      { kind: 'video', prompt: 'animate this', token: 'drop-token-value-0123456789' },
      async (name, args) => {
        calls.push({ name, args })
        if (calls.length === 1) {
          return { isError: false, text: 'This would use $0.62. Say yes to start it. confirmedUsageCents: 62.', item: null }
        }
        return {
          isError: false,
          text: 'Video started. This used $0.62 of usage. The card shows it when it is ready.',
          item: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', type: 'video', status: 'processing' },
        }
      },
    )
    expect(calls).toEqual([
      { name: 'start_video', args: { prompt: 'animate this', photoToken: 'drop-token-value-0123456789' } },
      { name: 'start_video', args: { prompt: 'animate this', photoToken: 'drop-token-value-0123456789', confirmedUsageCents: 62 } },
    ])
    expect(result.item?.status).toBe('processing')
    expect(result.text).not.toMatch(UUID)
    const context = result.item ? CONTINUE_CONTEXT : CONTINUE_WAITING
    const message = result.item ? CONTINUE_MESSAGE : CONTINUE_WAITING
    followUp.push(context, message)
    expect(followUp).toEqual([CONTINUE_CONTEXT, CONTINUE_MESSAGE])
    expect(followUp.join(' ')).not.toMatch(UUID)
  })

  it('does not retry a video when the error is not a quote', async () => {
    const calls: string[] = []
    const result = await continueDroppedPhoto(
      { kind: 'video', prompt: 'animate this', token: 'drop-token-value-0123456789' },
      async (name) => {
        calls.push(name)
        return { isError: true, text: 'No photo is saved for this drop yet.', item: null } satisfies ContinueCall
      },
    )
    expect(calls).toEqual(['start_video'])
    expect(result.text).toBe('No photo is saved for this drop yet.')
    expect(result.item).toBeNull()
    expect(CONTINUE_WAITING).not.toMatch(UUID)
  })

  it('starts an image once', async () => {
    const calls: string[] = []
    const result = await continueDroppedPhoto(
      { kind: 'image', prompt: 'make a poster', token: 'drop-token-value-0123456789' },
      async (name) => {
        calls.push(name)
        return {
          text: 'Image started.',
          item: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', type: 'image', status: 'processing' },
        }
      },
    )
    expect(calls).toEqual(['start_image'])
    expect(result.item?.type).toBe('image')
    expect(result.text).not.toMatch(UUID)
  })
})
