import { describe, expect, it } from 'vitest'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import {
  CAROUSEL_STYLE_CONTRACT_REASON_VALUES,
  resolveCarouselStyleContract,
} from '@/lib/content/carousel-style-contract'

/**
 * ENG-420 — every reason code the style contract can emit must survive the pipeline's output
 * contract.
 *
 * The regression: `single_image_seed_adapted` was added to the producer and never reached this
 * schema. The pipeline then ran all nine operations, rendered the slides, and had the ENTIRE result
 * rejected at `finalize` by one unrecognised string — so the effect never finalized, the agent was
 * told the run failed, and a finished carousel was discarded and regenerated. Single-seed
 * workspaces hit it on every single run; nothing failed at build or test time.
 */
describe('carousel style contract reason parity', () => {
  const registration = getAgentToolRegistration('generate_full_pipeline' as never) as {
    outputSchema: { safeParse(value: unknown): { success: boolean } }
  }

  const resultWithReason = (reasonCode: string) => ({
    success: true,
    data: {
      runId: '11111111-1111-1111-1111-111111111111',
      format: 'Instagram Carousel',
      reviewStatus: 'pending_review',
      article: 'A headline',
      gatedForApproval: false,
      carouselStyleContract: {
        ...resolveCarouselStyleContract({ requestedSlideCount: 5 }),
        reasonCode,
      },
    },
  })

  it.each(CAROUSEL_STYLE_CONTRACT_REASON_VALUES)(
    'accepts a finalize result carrying reasonCode %s',
    (reasonCode) => {
      expect(registration.outputSchema.safeParse(resultWithReason(reasonCode)).success).toBe(true)
    },
  )

  it('still rejects a reason code the producer cannot emit', () => {
    expect(registration.outputSchema.safeParse(resultWithReason('not_a_real_reason')).success)
      .toBe(false)
  })
})
