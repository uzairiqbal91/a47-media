import { describe, expect, it } from 'vitest'
import { isSoloOperatorThread, userBubbleLabel } from '@/components/workspace/chat-ui-messages'

describe('isSoloOperatorThread', () => {
  it('is true only when every human turn is the viewer', () => {
    expect(isSoloOperatorThread([{ role: 'user', isOwn: true }, { role: 'agent' }])).toBe(true)
    expect(
      isSoloOperatorThread([
        { role: 'user', isOwn: true },
        { role: 'user', isOwn: false },
      ]),
    ).toBe(false)
    expect(isSoloOperatorThread([{ role: 'user', isOwn: false }])).toBe(false)
    expect(isSoloOperatorThread([{ role: 'agent' }])).toBe(false)
  })

  it('ignores unattended automation rows so they cannot fake a 1:1 thread', () => {
    expect(
      isSoloOperatorThread([
        { role: 'user', isOwn: true },
        { role: 'user', fromAutomation: true },
        { role: 'agent' },
      ]),
    ).toBe(true)
    expect(
      isSoloOperatorThread([
        { role: 'user', fromAutomation: true },
        { role: 'agent' },
      ]),
    ).toBe(false)
  })
})

describe('userBubbleLabel', () => {
  it('relabels the operator to You only in a true 1:1 agent chat', () => {
    expect(
      userBubbleLabel({ senderName: 'pengu', isOwn: true, soloOperatorThread: true }),
    ).toBe('You')
  })

  it('still says You on a streamed own turn that has not received senderName yet', () => {
    expect(
      userBubbleLabel({ senderName: undefined, isOwn: true, soloOperatorThread: true }),
    ).toBe('You')
    expect(
      userBubbleLabel({ senderName: null, isOwn: true, soloOperatorThread: true }),
    ).toBe('You')
  })

  it('leaves multi-human threads on the stored display name', () => {
    expect(
      userBubbleLabel({ senderName: 'pengu', isOwn: true, soloOperatorThread: false }),
    ).toBe('pengu')
    expect(
      userBubbleLabel({ senderName: 'Ada', isOwn: false, soloOperatorThread: false }),
    ).toBe('Ada')
  })

  it('never says You for an unattended automation row', () => {
    expect(
      userBubbleLabel({
        senderName: 'Berita KS',
        isOwn: false,
        soloOperatorThread: true,
      }),
    ).toBe('Berita KS')
  })
})
