/**
 * The jobs `/api/cron/editorial-reels` takes, one request shape each.
 *
 * A union returns the FIRST shape that fits and drops the keys it does not name, so a shape that
 * names more keys must come before any shape whose keys are a subset of it. Before this order, a
 * morning video carousel (`videoCarouselFromCandidate` + `candidateId` …) matched `{ candidateId }`
 * first and was run as a clip check: no morning video carousel was ever made (found 13 Oct, V12 M4).
 */
import { z } from 'zod'

const uuid = z.string().uuid()

export const reelRouteBodySchema = z.union([
  z.object({ videoCarouselFromCandidate: uuid, candidateId: uuid, workspaceId: uuid, ownerUserId: uuid, planItemId: uuid }),
  z.object({ videoCarouselOf: uuid, reelPieceId: uuid, workspaceId: uuid, ownerUserId: uuid }),
  z.object({ slideshowCarouselId: uuid, workspaceId: uuid, ownerUserId: uuid, conversationId: uuid.optional(), planItemId: uuid.optional() }),
  z.object({ chatReelId: uuid, step: z.enum(['find', 'make']) }),
  z.object({ styledReelId: uuid, step: z.enum(['plan', 'hunt', 'make']) }),
  z.object({ reelId: uuid }),
  z.object({ candidateId: uuid }),
  z.object({ huntPlanId: uuid }),
])
