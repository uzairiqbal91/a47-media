import { describe, expect, it } from 'vitest'
import type { AutoVideoInputs, AutoVideoPlan } from '@/lib/ai/ai-video-auto-contracts'
import { manualVideoPrefillFromAutoPlan } from './auto-video-manual-prefill'

const video = {
  id: '00000000-0000-4000-8000-000000000003', type: 'video' as const,
  url: 'https://storage.test/motion.mp4', durationSec: 8,
}

const image = {
  id: '00000000-0000-4000-8000-000000000001', type: 'image' as const,
  url: 'https://storage.test/source.png',
}
const audio = {
  id: '00000000-0000-4000-8000-000000000002', type: 'audio' as const,
  url: 'https://storage.test/score.mp3', durationSec: 8,
}

function plan(overrides: Partial<AutoVideoPlan>): AutoVideoPlan {
  return {
    version: 1, policyVersion: 1, inputFingerprint: 'a'.repeat(64),
    model: 'happyhorse-1.1-i2v', operation: 'animate_image',
    referenceUses: [{ referenceIndex: 0, use: 'source_image' }],
    settings: { duration: 5, ratio: 'source_derived', resolution: '720P', audio: 'native' },
    quantity: 1, estimatedCredits: 5, estimateKind: 'exact', reasonCode: 'image_animation',
    reason: 'Animate the supplied image as the source scene.', warnings: [], source: 'ai',
    ...overrides,
  }
}

describe('manualVideoPrefillFromAutoPlan', () => {
  it('copies an image-animation recommendation into visible Manual settings and its source image', () => {
    expect(manualVideoPrefillFromAutoPlan(plan({}), {
      prompt: 'Bring this scene to life', references: [image],
    })).toEqual({
      prompt: 'Bring this scene to life',
      model: 'happyhorse-1.1-i2v',
      options: { duration: 5, resolution: '720P', quantity: 1, imgUrl: 'https://storage.test/source.png' },
    })
  })

  it('opens Motion Control on Follow video when Auto did not store an orientation', () => {
    const motionPlan = plan({
      model: 'kling-3-0-motion', operation: 'motion_transfer',
      referenceUses: [
        { referenceIndex: 0, use: 'appearance_image' },
        { referenceIndex: 1, use: 'motion_video' },
      ],
      settings: { duration: 'provider_determined', ratio: 'source_derived', resolution: '720p', audio: 'original' },
      reasonCode: 'motion_transfer', reason: 'Apply movement from the video to the subject in the image.',
    })

    expect(manualVideoPrefillFromAutoPlan(motionPlan, {
      prompt: 'The man replaces the person in the clip',
      references: [image, video],
    }).options).toMatchObject({
      motionImageUrl: 'https://storage.test/source.png',
      motionVideoUrl: 'https://storage.test/motion.mp4',
      characterOrientation: 'video',
    })
  })

  it('retains each multimodal reference and the recommendation settings when editing a Seedance plan', () => {
    const seedancePlan = plan({
      model: 'seedance-2-0', operation: 'reference_guided',
      referenceUses: [
        { referenceIndex: 0, use: 'visual_reference' },
        { referenceIndex: 1, use: 'audio_reference' },
      ],
      settings: { duration: 8, ratio: '9:16', resolution: '1080p', audio: 'generated' },
      reasonCode: 'reference_guidance', reason: 'Use every supplied reference to guide a new video.',
    })
    const inputs: AutoVideoInputs = { prompt: 'A vertical music video', references: [image, audio] }

    expect(manualVideoPrefillFromAutoPlan(seedancePlan, inputs)).toEqual({
      prompt: 'A vertical music video',
      model: 'seedance-2-0',
      options: {
        duration: 8, ratio: '9:16', resolution: '1080p', generateAudio: true, quantity: 1,
        references: [
          { type: 'image', url: 'https://storage.test/source.png', role: 'reference_image' },
          { type: 'audio', url: 'https://storage.test/score.mp3', role: 'reference_audio', durationSec: 8 },
        ],
      },
    })
  })
})
