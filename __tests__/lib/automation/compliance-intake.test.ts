/**
 * U2 — the automation path enters the compliance gate.
 *
 * Intake used to exist only on the wizard route and in the agent's own tool. `routeByFormat`
 * called `generateContentForRun` directly and never bound intake — so landing U1 alone would
 * have taken a working publish path and broken it: automation content for a regulated
 * workspace would resolve a jurisdiction, find no compliance piece, and hit the publish
 * guard's fail-closed `no_compliance_piece`.
 *
 * Intake now lives in `routeByFormat`, which the automation cron and the agent both go
 * through. The wizard keeps its own `intakeAfterGeneration`; all three share the same
 * `bindRunIntoComplianceGate` core.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const bindMock = vi.fn()
vi.mock('@/lib/compliance/gate-intake', () => ({
  bindRunIntoComplianceGate: (...args: unknown[]) => bindMock(...args),
}))

const generateAnglesMock = vi.fn()
const generateStoryboardMock = vi.fn()
const generateContentMock = vi.fn()
const synthesizeAudioMock = vi.fn()
const triggerN8nMock = vi.fn()

vi.mock('@/lib/automation/pipeline', () => ({
  generateAnglesForRun: (...a: unknown[]) => generateAnglesMock(...a),
  generateStoryboardForRun: (...a: unknown[]) => generateStoryboardMock(...a),
  generateContentForRun: (...a: unknown[]) => generateContentMock(...a),
  synthesizeAudioForRun: (...a: unknown[]) => synthesizeAudioMock(...a),
  triggerN8nImageGeneration: (...a: unknown[]) => triggerN8nMock(...a),
}))

vi.mock('@/lib/automation/angle-selector', () => ({
  selectBestAngle: vi.fn(async () => 0),
}))
vi.mock('@/lib/automation/article-selector', () => ({ selectArticle: vi.fn() }))
// NOTE: no `@/lib/rag/brand-context` mock. That module is deleted (#314 — it retrieved from an
// index keyed to the publisher, so it briefed the agent for client A with client B's documents),
// and nothing under src/lib/automation reaches for brand context any more. Vitest tolerates a
// factory mock of a module nothing imports — it is a silent no-op — which is exactly why one
// would rot here unnoticed while telling the next reader that routeByFormat still pulls brand
// context into the compliance path. It does not.

import { routeByFormat } from '@/lib/automation/orchestrator'

const RUN_ID = 'run-1'
const PUBLISHER_ID = 'pub-1'

function makeClient() {
  const builder: Record<string, unknown> = {}
  const chain = () => builder
  builder.update = chain
  builder.eq = chain
  builder.select = chain
  return { from: () => builder } as never
}

const LENS_VERSION = { id: 'lv-1', version_number: 1, json_payload: null, lensName: 'House' }

beforeEach(() => {
  vi.clearAllMocks()
  generateAnglesMock.mockResolvedValue({ data: [{ angle: 'a' }] })
  generateStoryboardMock.mockResolvedValue({ data: {} })
  generateContentMock.mockResolvedValue({
    format: 'Text Post',
    isCarousel: false,
    isAudio: false,
    data: {},
  })
})

describe('routeByFormat → compliance intake (U2)', () => {
  it('binds a regulated automation run into the gate and reports it as gated', async () => {
    bindMock.mockResolvedValue({ created: true })

    const result = await routeByFormat(RUN_ID, '', LENS_VERSION, PUBLISHER_ID, makeClient())

    expect(bindMock).toHaveBeenCalledWith(expect.anything(), RUN_ID, PUBLISHER_ID)
    expect(result.gatedForApproval).toBe(true)
  })

  it('is a no-op for a non-regulated run, and the generation still succeeds', async () => {
    bindMock.mockResolvedValue({ created: false, reason: 'not_regulated' })

    const result = await routeByFormat(RUN_ID, '', LENS_VERSION, PUBLISHER_ID, makeClient())

    expect(result.gatedForApproval).toBe(false)
    expect(result.format).toBe('Text Post')
  })

  it('never fails an already-successful generation when intake throws', async () => {
    // The publish guard is fail-closed, so an unbound piece is merely unpublishable.
    // Losing the generated content over an intake blip is the worse outcome.
    bindMock.mockRejectedValue(new Error('compliance_pieces insert failed'))

    const result = await routeByFormat(RUN_ID, '', LENS_VERSION, PUBLISHER_ID, makeClient())

    expect(result.format).toBe('Text Post')
    expect(result.gatedForApproval).toBe(false)
  })

  it('binds intake before the n8n image trigger, so an image failure cannot skip the gate', async () => {
    bindMock.mockResolvedValue({ created: true })
    generateContentMock.mockResolvedValue({
      format: 'Social Carousel',
      isCarousel: true,
      isAudio: false,
      data: { carousel_structure: { slides: [] } },
    })
    triggerN8nMock.mockRejectedValue(new Error('n8n down'))

    await expect(
      routeByFormat(RUN_ID, '', LENS_VERSION, PUBLISHER_ID, makeClient()),
    ).rejects.toThrow('n8n down')

    expect(bindMock).toHaveBeenCalledTimes(1)
  })
})
