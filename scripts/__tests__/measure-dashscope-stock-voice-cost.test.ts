import { beforeEach, describe, expect, it, vi } from 'vitest'

const { synthesizeSpeechMock } = vi.hoisted(() => ({ synthesizeSpeechMock: vi.fn() }))

vi.mock('../../src/lib/ai/dashscope-tts', () => ({
  synthesizeSpeech: synthesizeSpeechMock,
}))

import {
  DASHSCOPE_FLASH_MODEL,
  EXPECTED_ENGLISH_TEXT,
  buildMeasurementRuns,
  runBenchmark,
} from '../measure-dashscope-stock-voice-cost'

describe('DashScope stock voice benchmark payload', () => {
  beforeEach(() => {
    synthesizeSpeechMock.mockReset()
  })

  it('builds the bounded Singapore Flash calibration runs', () => {
    expect(buildMeasurementRuns()).toEqual([
      { voice: 'Neil', model: DASHSCOPE_FLASH_MODEL, text: EXPECTED_ENGLISH_TEXT },
      { voice: 'Cherry', model: DASHSCOPE_FLASH_MODEL, text: EXPECTED_ENGLISH_TEXT },
      { voice: 'Aiden', model: DASHSCOPE_FLASH_MODEL, text: EXPECTED_ENGLISH_TEXT },
    ])
  })

  it('does not leak provider diagnostics when a run fails', async () => {
    synthesizeSpeechMock.mockImplementation(() => {
      console.error('provider payload must not be printed')
      throw new Error('provider payload must not be printed')
    })
    const providerError = vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(runBenchmark()).rejects.toThrow('provider payload must not be printed')
    expect(providerError).not.toHaveBeenCalled()

    providerError.mockRestore()
  })
})
