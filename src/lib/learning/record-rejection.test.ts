import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  distillRejectionToRule: vi.fn(),
  insertProposedRuleIfNew: vi.fn(),
  recordPlatformLearningSignal: vi.fn(),
}))

vi.mock('./propose-rule', () => ({
  distillRejectionToRule: mocks.distillRejectionToRule,
  insertProposedRuleIfNew: mocks.insertProposedRuleIfNew,
}))

vi.mock('@/lib/platform-learning', () => ({
  recordPlatformLearningSignal: mocks.recordPlatformLearningSignal,
}))

import { recordRejectionLearning } from './record-rejection'

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111'
const CONTENT_OUTPUT_ID = '22222222-2222-4222-8222-222222222222'

const baseParams = {
  client: {} as never,
  workspaceId: WORKSPACE_ID,
  contentOutputId: CONTENT_OUTPUT_ID,
  createdBy: '33333333-3333-4333-8333-333333333333',
  rejectionReason: 'The verified number is buried below the lead.',
  content: { content: 'Private workspace copy must not cross the platform boundary.' },
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('recordRejectionLearning platform capture', () => {
  it('records only the distilled failure class after the workspace rule operation', async () => {
    const order: string[] = []
    mocks.distillRejectionToRule.mockImplementation(async () => {
      order.push('distill')
      return {
        rule_text: 'Lead with the verified number.',
        failure_signature: 'buried_lead_number',
      }
    })
    mocks.insertProposedRuleIfNew.mockImplementation(async () => {
      order.push('workspace')
      return 'rule-1'
    })
    mocks.recordPlatformLearningSignal.mockImplementation(async () => {
      order.push('platform')
      return { status: 'recorded', id: 'signal-1' }
    })

    await recordRejectionLearning(baseParams)

    expect(order).toEqual(['distill', 'workspace', 'platform'])
    expect(mocks.recordPlatformLearningSignal).toHaveBeenCalledWith({
      signalType: 'content_rejection',
      failureSignature: 'buried_lead_number',
      sourceWorkspaceId: WORKSPACE_ID,
      contentOutputId: CONTENT_OUTPUT_ID,
    })
  })

  it('keeps the completed workspace rule flow successful when platform persistence fails', async () => {
    mocks.distillRejectionToRule.mockResolvedValue({
      rule_text: 'Lead with the verified number.',
      failure_signature: 'buried_lead_number',
    })
    mocks.insertProposedRuleIfNew.mockResolvedValue('rule-1')
    mocks.recordPlatformLearningSignal.mockRejectedValue(new Error('platform unavailable'))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await expect(recordRejectionLearning(baseParams)).resolves.toBeUndefined()

    expect(mocks.insertProposedRuleIfNew).toHaveBeenCalledOnce()
    expect(consoleError).toHaveBeenCalledWith(
      '[platform-learning/capture-rejection] write failed:',
      'platform unavailable',
    )
  })
})
