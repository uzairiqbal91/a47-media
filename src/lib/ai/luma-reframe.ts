/**
 * ENG-1249 — Luma Ray 3.2 Reframe on fal: one clip of up to 10 s re-rendered in a new shape, the
 * missing picture generated. The output is as long as the source.
 *
 * fal answers COMPLETED even when the job ended in an error (a 1080p vertical reframe gives a 422
 * body), so a finished job counts only once its result has a video in it.
 */
import {
  FalKlingApiError,
  pollFalKlingJob,
  submitFalQueueInput,
  type FalLumaEndpointId,
} from '@/lib/ai/fal-kling-video-provider'
import type { LumaRatio, ReframeResolution } from '@/lib/video-reframe/reframe-shape'

export const LUMA_REFRAME_ENDPOINT: FalLumaEndpointId = 'luma/agent/ray/v3.2/reframe'

export interface LumaReframeInput {
  videoUrl: string
  aspectRatio: LumaRatio
  resolution: ReframeResolution
  prompt: string
  webhookUrl?: string | null
}

export type LumaReframeState =
  | { status: 'running' }
  | { status: 'succeeded'; videoUrl: string }
  | { status: 'failed'; errorMessage: string }

/** Queues the job and returns fal's request id. Throws FalKlingApiError (see its failureClass). */
export async function submitLumaReframe(input: LumaReframeInput): Promise<string> {
  return submitFalQueueInput(
    LUMA_REFRAME_ENDPOINT,
    {
      video_url: input.videoUrl,
      aspect_ratio: input.aspectRatio,
      resolution: input.resolution,
      prompt: input.prompt,
      enable_safety_checker: true,
    },
    input.webhookUrl ?? undefined,
  )
}

/** The job's state at fal. A request fal does not know throws FalKlingApiError with httpStatus 404. */
export async function readLumaReframe(requestId: string): Promise<LumaReframeState> {
  const state = await pollFalKlingJob(LUMA_REFRAME_ENDPOINT, requestId)
  if (state.status === 'succeeded' && state.videoUrl) return { status: 'succeeded', videoUrl: state.videoUrl }
  if (state.status === 'failed') return { status: 'failed', errorMessage: state.errorMessage ?? 'Luma reframe failed' }
  return { status: 'running' }
}

/** True when fal turned the job down outright (it never ran, so nothing was billed). */
export function lumaSubmitRejected(error: unknown): boolean {
  return error instanceof FalKlingApiError && error.failureClass !== 'indeterminate' && typeof error.httpStatus === 'number'
}

const PROMPT_LOC = /"loc":\s*\[\s*"body"\s*,\s*"prompt"\s*\]/
const CONTENT_POLICY = /"type":\s*"content_policy_violation"/

/**
 * True when fal's content checker refused the prompt itself: a 422 detail item with loc
 * ["body","prompt"] and type content_policy_violation. A definite answer: nothing was rendered.
 * A refusal that does not name the prompt (the video, the output) is false.
 */
export function lumaPromptRefused(message: string): boolean {
  // Each detail item is its own {...}; the loc and the type must sit in the same one.
  return message.split('{').some(item => PROMPT_LOC.test(item) && CONTENT_POLICY.test(item))
}

export { FalKlingApiError }
