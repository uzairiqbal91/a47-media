import { describe, expect, it } from 'vitest'

import { deriveCapabilityView } from '@/lib/agent/routing/capability-view'

describe('deriveCapabilityView', () => {
  it('derives routing metadata from the canonical registration surface', () => {
    const [capability] = deriveCapabilityView(
      [{
        name: 'generate_video',
        executionClass: 'async_effect',
        approval: 'never',
        availability: 'default',
        maxCredits: 120,
      }],
      [{
        capabilityId: 'video.single_scene',
        toolName: 'generate_video',
        mediaFamily: 'video',
        route: 'single_scene',
        operationalStatus: 'operational',
        inputModes: ['prompt', 'reference_image'],
        policyVersion: 'video-routing/1.0.0',
      }],
    )

    expect(capability).toMatchObject({
      capabilityId: 'video.single_scene',
      lifecycle: 'asynchronous',
      effectClass: 'external',
      availability: 'default',
      approval: 'never',
      costClass: 'metered',
      operationalStatus: 'operational',
    })
  })

  it('fails closed when an overlay references an unregistered tool', () => {
    const [capability] = deriveCapabilityView(
      [],
      [{
        capabilityId: 'video.paper_explainer',
        toolName: 'generate_video',
        mediaFamily: 'video',
        route: 'paper_explainer',
        operationalStatus: 'planned',
        inputModes: ['paper'],
        policyVersion: 'video-routing/1.0.0',
      }],
    )

    expect(capability).toMatchObject({
      availability: 'gated',
      operationalStatus: 'disabled',
    })
  })
})

