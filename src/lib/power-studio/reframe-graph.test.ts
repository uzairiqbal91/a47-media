import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('Reframe template (ENG-1249)', () => {
  it('opens Upload video wired into Reframe (AI fill) only, while Smart crop is switched off', async () => {
    vi.stubEnv('NEXT_PUBLIC_VIDEO_REFRAME_ENABLED', 'true')
    vi.stubEnv('NEXT_PUBLIC_VIDEO_SMART_CROP_ENABLED', 'false')
    const { resolvePowerStudioTemplate } = await import('@/lib/power-studio/templates')
    const seed = resolvePowerStudioTemplate('reframe')
    expect(seed?.graphState.nodes.map(node => [node.data.label, node.data.options.reframeMode ?? null])).toEqual([
      ['Upload video', null],
      ['Reframe', 'ai_fill'],
    ])
    expect(seed?.graphState.edges).toEqual([
      expect.objectContaining({ source: 'upload-1', target: 'reframe-1', targetHandle: 'video' }),
    ])
    const { findCatalogEntry } = await import('@/components/power-studio/power-studio-catalog')
    expect(findCatalogEntry('tool-smart-crop')).toBeUndefined()
  })

  it('adds a Smart crop block too when Smart crop is switched on', async () => {
    vi.stubEnv('NEXT_PUBLIC_VIDEO_REFRAME_ENABLED', 'true')
    vi.stubEnv('NEXT_PUBLIC_VIDEO_SMART_CROP_ENABLED', 'true')
    const { resolvePowerStudioTemplate } = await import('@/lib/power-studio/templates')
    const seed = resolvePowerStudioTemplate('reframe')
    const nodes = seed?.graphState.nodes ?? []
    expect(nodes.map(node => [node.data.label, node.data.options.reframeMode ?? null])).toEqual([
      ['Upload video', null],
      ['Smart crop', 'crop_follow'],
      ['Reframe', 'ai_fill'],
    ])
    expect(seed?.graphState.edges).toEqual([
      expect.objectContaining({ source: 'upload-1', target: 'crop-1', targetHandle: 'video' }),
      expect.objectContaining({ source: 'upload-1', target: 'reframe-1', targetHandle: 'video' }),
    ])
  })

  it('does not exist while the switch is off', async () => {
    vi.stubEnv('NEXT_PUBLIC_VIDEO_REFRAME_ENABLED', 'false')
    const { resolvePowerStudioTemplate } = await import('@/lib/power-studio/templates')
    expect(resolvePowerStudioTemplate('reframe')).toBeNull()
  })
})
