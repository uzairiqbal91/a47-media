import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('Reframe template (ENG-1249)', () => {
  it('opens Upload video wired into a Reframe block when switched on', async () => {
    vi.stubEnv('NEXT_PUBLIC_VIDEO_REFRAME_ENABLED', 'true')
    const { resolvePowerStudioTemplate } = await import('@/lib/power-studio/templates')
    const seed = resolvePowerStudioTemplate('reframe')
    expect(seed?.graphState.nodes.map(node => node.data.kind)).toEqual(['uploadVideo', 'reframe'])
    expect(seed?.graphState.edges[0]).toMatchObject({ source: 'upload-1', target: 'reframe-1', targetHandle: 'video' })
  })

  it('does not exist while the switch is off', async () => {
    vi.stubEnv('NEXT_PUBLIC_VIDEO_REFRAME_ENABLED', 'false')
    const { resolvePowerStudioTemplate } = await import('@/lib/power-studio/templates')
    expect(resolvePowerStudioTemplate('reframe')).toBeNull()
  })
})
