import { describe, expect, it } from 'vitest'

import {
  DASHSCOPE_FLASH_MODEL,
  EXPECTED_ENGLISH_TEXT,
  buildMeasurementRuns,
} from '../measure-dashscope-stock-voice-cost'

describe('DashScope stock voice benchmark payload', () => {
  it('builds the bounded Singapore Flash calibration runs', () => {
    expect(buildMeasurementRuns()).toEqual([
      { voice: 'Neil', model: DASHSCOPE_FLASH_MODEL, text: EXPECTED_ENGLISH_TEXT },
      { voice: 'Cherry', model: DASHSCOPE_FLASH_MODEL, text: EXPECTED_ENGLISH_TEXT },
      { voice: 'Aiden', model: DASHSCOPE_FLASH_MODEL, text: EXPECTED_ENGLISH_TEXT },
    ])
  })
})
