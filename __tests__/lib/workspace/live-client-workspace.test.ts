import { describe, expect, it } from 'vitest'
import { isLiveClientWorkspace } from '@/lib/workspace/workspace-types'
import { workbenchTitle } from '@/lib/workspace/workbench-title'

describe('isLiveClientWorkspace', () => {
  it('matches the Mission Control grid: unlocked, not personal, not test', () => {
    expect(isLiveClientWorkspace({ onboarding_status: 'onboarded' })).toBe(true)
    expect(isLiveClientWorkspace({ onboarding_status: 'onboarding' })).toBe(false)
    expect(isLiveClientWorkspace({ onboarding_status: 'onboarded', is_test: true })).toBe(false)
    expect(isLiveClientWorkspace({ onboarding_status: 'onboarded', is_personal: true })).toBe(false)
  })
})

describe('workbenchTitle', () => {
  it('uses the product-shell suffix, not the marketing tagline', () => {
    expect(workbenchTitle('Acme Media')).toBe('Acme Media | A47 Media Workbench')
    expect(workbenchTitle('Acme Media')).not.toMatch(/agentic newsroom/)
  })
})
