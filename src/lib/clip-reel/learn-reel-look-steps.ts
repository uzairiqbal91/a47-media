/**
 * ENG-2018 — durable steps of learning a reel look from one example reel. Node work (the database,
 * the download, ffmpeg, the reader) stays inside a step.
 */
import { createServiceClient } from '@/lib/supabase/service'
import { getMcCapabilities } from '@/lib/workspace/mc-capabilities'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

import { failReelLearning, learnReelKitFromLink } from './video-kit-learn-links'

export interface LearnReelLookJob {
  styleId: string
  workspaceId: string
  actorUserId: string
}

export async function learnReelLookStep(job: LearnReelLookJob): Promise<'ready' | 'failed'> {
  'use step'
  const service = await createServiceClient()
  // The person who asked must still be allowed in this workspace, and not an outside reviewer (the
  // route's rule), before the reel is downloaded and read. A lookup that failed is not a refusal.
  const [actor, capabilities] = await Promise.all([resolveWorkspaceActor(job.workspaceId, job.actorUserId, service), getMcCapabilities(service, job.actorUserId)])
  if ((!actor.ok && actor.reason === 'infra_error') || capabilities.kind === 'unknown') throw new Error('access could not be checked')
  if (!actor.ok || capabilities.kind === 'external') {
    await failReelLearning(service, job.styleId, 'You no longer have access to this brand, so the reel was not read.')
    return 'failed'
  }
  return learnReelKitFromLink(service, job)
}
// The read downloads the reel (Apify) and calls the video model: a failed read ends the job rather than paying twice.
learnReelLookStep.maxRetries = 0

export async function failReelLearningStep(job: LearnReelLookJob): Promise<void> {
  'use step'
  await failReelLearning(await createServiceClient(), job.styleId, 'The reel could not be read. Try again.')
}
