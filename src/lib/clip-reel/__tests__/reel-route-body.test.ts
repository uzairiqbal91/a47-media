// @vitest-environment node
/** Every job the reel route takes is read as itself, never as a shape with fewer keys. */
import { describe, expect, it } from 'vitest'
import { reelRouteBodySchema } from '../reel-route-body'

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`

describe('reelRouteBodySchema', () => {
  it('a morning video carousel keeps all its keys (it once read as a clip check)', () => {
    const body = { videoCarouselFromCandidate: id(1), candidateId: id(2), workspaceId: id(3), ownerUserId: id(4), planItemId: id(5) }
    expect(reelRouteBodySchema.parse(body)).toEqual(body)
  })

  it('each other job keeps its own keys', () => {
    for (const body of [
      { videoCarouselOf: id(1), reelPieceId: id(2), workspaceId: id(3), ownerUserId: id(4) },
      { slideshowCarouselId: id(1), workspaceId: id(3), ownerUserId: id(4), planItemId: id(5) },
      { chatReelId: id(1), step: 'make' },
      { styledReelId: id(1), step: 'hunt' },
      { reelId: id(1) },
      { candidateId: id(2) },
      { huntPlanId: id(6) },
    ]) expect(reelRouteBodySchema.parse(body)).toEqual(body)
  })
})
