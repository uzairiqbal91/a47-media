import { afterEach, describe, expect, it } from 'vitest'
import { carouselEditableExportPreparationEnabled } from './carousel-editable-export-flag'

const WORKSPACE = '428450e4-2934-4af0-ba4d-418cc809ed62'
const OTHER = '0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0'
const ENV_KEY = 'AI_REFERENCE_EDITABLE_EXPORT_WORKSPACE_IDS'

afterEach(() => {
  delete process.env[ENV_KEY]
})

describe('carouselEditableExportPreparationEnabled', () => {
  it('is on for every workspace when no allow-list is configured', () => {
    expect(carouselEditableExportPreparationEnabled(WORKSPACE)).toBe(true)
    expect(carouselEditableExportPreparationEnabled(OTHER)).toBe(true)
  })

  it('treats an empty or whitespace allow-list as "no allow-list", not "nobody"', () => {
    process.env[ENV_KEY] = ' , ,'
    expect(carouselEditableExportPreparationEnabled(WORKSPACE)).toBe(true)
  })

  it('limits the feature to the listed workspaces when an allow-list is configured', () => {
    process.env[ENV_KEY] = `${WORKSPACE}, ${OTHER}`
    expect(carouselEditableExportPreparationEnabled(WORKSPACE)).toBe(true)
    expect(carouselEditableExportPreparationEnabled(OTHER)).toBe(true)
  })

  it('refuses a workspace that the configured allow-list leaves out', () => {
    process.env[ENV_KEY] = WORKSPACE
    expect(carouselEditableExportPreparationEnabled(OTHER)).toBe(false)
  })
})
