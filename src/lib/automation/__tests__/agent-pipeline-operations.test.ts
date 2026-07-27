import { describe, expect, it, vi } from 'vitest'

import {
  CONTENT_PIPELINE_OPERATIONS,
  runContentPipelineOperations,
  type ContentPipelineOperationFunctions,
} from '../orchestrator'

const RUN_ID = '30000000-0000-4000-8000-000000000003'
const OUTPUT_ID = '40000000-0000-4000-8000-000000000004'

function functions(): ContentPipelineOperationFunctions {
  return {
    generateAngles: vi.fn(async () => ({ runId: RUN_ID, angleIds: ['angle-1'] })),
    selectAngle: vi.fn(async () => ({ runId: RUN_ID, selectedAngleId: 'angle-1' })),
    buildStoryboard: vi.fn(async () => ({
      runId: RUN_ID,
      storyboardId: 'storyboard-1',
      storyboardData: { sections: [] },
    })),
    generateContent: vi.fn(async () => ({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      format: 'Text',
      isCarousel: false,
      isAudio: false,
      contentData: { title: 'Story' },
      isGraphicQueued: false,
    })),
    runCompliance: vi.fn(async () => ({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      compliancePieceId: null,
      gatedForApproval: false,
    })),
    renderCarousel: vi.fn(async () => ({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      skipped: true as const,
    })),
    synthesizeAudio: vi.fn(async () => ({
      runId: RUN_ID,
      contentOutputId: OUTPUT_ID,
      skipped: true as const,
    })),
  }
}

describe('agent pipeline operations', () => {
  it('runs explicit post-processing phases and records deterministic skips', async () => {
    const operations = functions()
    const result = await runContentPipelineOperations({
      runId: RUN_ID,
      lensMarkdown: 'Lens',
      publisherId: 'publisher-1',
      client: {} as never,
      operations,
    })

    expect(CONTENT_PIPELINE_OPERATIONS.slice(1, -1)).toEqual([
      'generate-angles',
      'select-angle',
      'build-storyboard',
      'generate-content',
      'run-compliance',
      'render-carousel',
      'synthesize-audio',
    ])
    expect(operations.renderCarousel).toHaveBeenCalledWith(expect.objectContaining({
      isCarousel: false,
      contentOutputId: OUTPUT_ID,
    }))
    expect(operations.synthesizeAudio).toHaveBeenCalledWith(expect.objectContaining({
      isAudio: false,
      contentOutputId: OUTPUT_ID,
    }))
    expect(result).toMatchObject({
      format: 'Text',
      isCarousel: false,
      isAudio: false,
      gatedForApproval: false,
    })
  })

  it('does not allocate a replacement run when a later phase fails', async () => {
    const operations = functions()
    vi.mocked(operations.buildStoryboard).mockRejectedValueOnce(new Error('crash'))

    await expect(runContentPipelineOperations({
      runId: RUN_ID,
      lensMarkdown: 'Lens',
      publisherId: 'publisher-1',
      client: {} as never,
      operations,
    })).rejects.toThrow('crash')

    expect(operations.generateAngles).toHaveBeenCalledWith(expect.objectContaining({ runId: RUN_ID }))
    expect(operations.buildStoryboard).toHaveBeenCalledWith(expect.objectContaining({ runId: RUN_ID }))
    expect(operations.generateContent).not.toHaveBeenCalled()
  })
})
