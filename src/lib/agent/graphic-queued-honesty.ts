/**
 * ENG-179 U5 / ENG-217 — machine-readable markers that a graphic's PICTURE is still outstanding.
 *
 * Two producers must emit the same shape (local `executeGenerateFullPipeline` and the durable
 * finalize effect). The system prompt's GRAPHICS HONESTY rule keys off `queued: true`, and both
 * output-contract layers strip undeclared keys — so the payload and the schema must stay in lockstep.
 *
 * Derive "still queued" from `runs.status`, never from a checkpoint field: the generate-content
 * checkpoint schema intentionally drops `isGraphicQueued`.
 */
import {
  RUN_STATUS_AWAITING_IMAGE,
  RUN_STATUS_RENDERING,
} from '@/lib/content/graphics-queue-status'

export const GRAPHIC_QUEUED_HONESTY_NOTE =
  'The graphic is QUEUED, not created. Its copy and caption are saved and the picture is ' +
  'rendering in the background — it will appear in the feed on its own, usually within a ' +
  'couple of minutes. Tell the operator it is queued and will appear in their feed. Do NOT ' +
  'say the graphic has been created, generated, made or is ready, and do not offer to show it.'

export type GraphicQueuedHonestyFields = {
  queued: true
  queuedWork: 'graphic_image'
  status: 'queued'
  note: string
}

/** Run statuses where the picture is outstanding and the agent must not claim the graphic exists. */
export function isGraphicImageStillOutstanding(runStatus: string | null | undefined): boolean {
  return runStatus === RUN_STATUS_AWAITING_IMAGE || runStatus === RUN_STATUS_RENDERING
}

export function graphicQueuedHonestyFields(): GraphicQueuedHonestyFields {
  return {
    queued: true,
    queuedWork: 'graphic_image',
    status: 'queued',
    note: GRAPHIC_QUEUED_HONESTY_NOTE,
  }
}
