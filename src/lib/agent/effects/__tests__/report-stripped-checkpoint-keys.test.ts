import { afterEach, describe, expect, it, vi } from 'vitest'

import { reportStrippedCheckpointKeys } from '@/lib/agent/effects/report-stripped-checkpoint-keys'

describe('reportStrippedCheckpointKeys', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('warns only for unexpected stripped key names, with operation context', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    reportStrippedCheckpointKeys({
      value: {
        runId: 'run-1',
        storyboardData: { scenes: [] },
        output: { internal: true },
        usage: { credits: 1 },
      },
      parsed: { runId: 'run-1' },
      toolName: 'generate_full_pipeline',
      operationKey: 'build-storyboard',
    })

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]).toEqual([
      '[agent-effect] unexpected checkpoint fields stripped before the ledger write',
      {
        toolName: 'generate_full_pipeline',
        operationKey: 'build-storyboard',
        keys: 'output, usage',
      },
    ])
    const logged = JSON.stringify(warn.mock.calls[0])
    expect(logged).not.toContain('credits')
    expect(logged).not.toContain('internal')
    expect(logged).not.toContain('storyboardData')
  })

  it('stays silent when every stripped key is an intentional working payload', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    reportStrippedCheckpointKeys({
      value: {
        runId: 'run-1',
        contentOutputId: 'content-1',
        format: 'Text',
        isCarousel: false,
        isAudio: false,
        contentData: { body: '…' },
        isGraphicQueued: true,
      },
      parsed: { runId: 'run-1', contentOutputId: 'content-1' },
      toolName: 'generate_full_pipeline',
      operationKey: 'generate-content',
    })

    expect(warn).not.toHaveBeenCalled()
  })
})
