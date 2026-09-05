/**
 * ENG-404 U7 — the standing-inputs resolver (R9, R10, R11; KTD6).
 *
 * The behaviours here are the panel's whole value, and each one is a way it could quietly lie:
 *
 *   - It reports what the writer reads by ASSEMBLING the prompt, so the panel cannot describe a
 *     different prompt than the one the writer gets.
 *   - `not_live` (saved, will NOT be read) and `awaiting_first_use` (saved, WILL be read next time)
 *     stay distinct. Collapsing them cries wolf on the normal case and teaches operators to skim
 *     past the one that matters.
 *   - An unpromoted lens warns even though its prompt section is ABSENT — that is the loudest
 *     possible state (the writer has no voice) and the absence must not swallow it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
  buildAgentSystemPromptWithManifest: vi.fn(),
  findWorkspaceMasterLensId: vi.fn(),
  resolveApprovedLensVersion: vi.fn(),
}))
vi.mock('@/lib/agent/workspace-context', () => ({
  buildAgentSystemPromptWithManifest: mocks.buildAgentSystemPromptWithManifest,
}))
vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: mocks.findWorkspaceMasterLensId,
  resolveApprovedLensVersion: mocks.resolveApprovedLensVersion,
}))
// ENG-404 U11 — the pending-facts count reads the current guideline version. Stubbed to "no
// guideline" here; the count's own behaviour is covered in `company-facts.test.ts`.
vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({
  getCurrentLiveVersion: vi.fn(async () => null),
}))

import { resolveStandingWriterInputs } from '@/lib/agent/standing-writer-inputs'

const WS = 'ws-1'
const USER = 'user-1'

/** Chainable stub. `writer_input_records` answers the last-generation read; lens_versions the drafts. */
function makeClient(opts: {
  lastGeneration?: Record<string, unknown> | null
  currentVersions?: Array<Record<string, unknown>>
} = {}) {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      const chain = () => b
      b.select = chain
      b.eq = chain
      b.order = chain
      b.limit = chain
      b.maybeSingle = async () => ({
        data: table === 'writer_input_records' ? opts.lastGeneration ?? null : null,
        error: null,
      })
      b.then = (resolve: (v: { data: unknown; error: null }) => void) =>
        resolve({
          data: table === 'lens_versions' ? opts.currentVersions ?? [] : [],
          error: null,
        })
      return b
    },
  } as never
}

function manifest(entries: Array<Record<string, unknown>>) {
  return { prompt: '# prompt', manifest: { surface: 'chat_turn', manifestVersion: 1, entries } }
}

const LENS_ENTRY = {
  section: 'house_lens',
  label: 'House Lens',
  present: true,
  sourceTable: 'lens_versions',
  sourceId: 'lv-1',
  version: 3,
  savedAt: '2026-08-01T00:00:00Z',
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.buildAgentSystemPromptWithManifest.mockResolvedValue(manifest([LENS_ENTRY]))
  mocks.findWorkspaceMasterLensId.mockResolvedValue({ ok: true, lensId: 'lens-1' })
  mocks.resolveApprovedLensVersion.mockResolvedValue({
    outcome: 'definitive',
    version: { id: 'lv-1', version_number: 3 },
  })
})

describe('resolveStandingWriterInputs', () => {
  it('reports the inputs from the SAME assembly the writer uses', async () => {
    const r = await resolveStandingWriterInputs(makeClient(), WS, USER)
    expect(mocks.buildAgentSystemPromptWithManifest).toHaveBeenCalledWith(WS, USER, expect.anything())
    expect(r.inputs).toHaveLength(1)
    expect(r.inputs[0]).toMatchObject({ section: 'house_lens', state: 'live', sourceId: 'lv-1' })
    expect(r.hasNotLiveInput).toBe(false)
  })

  it('marks a newer lens draft above the promoted version as HELD FOR REVIEW, not as a failure', async () => {
    // The invisible-dead-edit bug itself: the writer still serves the promoted version and nothing
    // said so. ENG-481 round 2 made this the DESIGNED state after every live voice edit (the draft
    // waits for the lens review), so it gets its own amber state and does not trip the loud flag —
    // red is reserved for a writer with no voice at all.
    const client = makeClient({
      currentVersions: [{ version_number: 5, is_definitive: false }],
    })
    const r = await resolveStandingWriterInputs(client, WS, USER)
    expect(r.hasNotLiveInput).toBe(false)
    expect(r.inputs[0].state).toBe('held_for_review')
    expect(r.inputs[0].stateReason).toMatch(/Version 5/)
    expect(r.inputs[0].stateReason).toMatch(/version 3/)
  })

  it('does NOT warn when the newest current version IS the promoted one', async () => {
    const client = makeClient({ currentVersions: [{ version_number: 3, is_definitive: true }] })
    const r = await resolveStandingWriterInputs(client, WS, USER)
    expect(r.inputs[0].state).toBe('live')
    expect(r.hasNotLiveInput).toBe(false)
  })

  it('an unpromoted lens warns even though its prompt section is ABSENT', async () => {
    // The loudest state there is — the writer has no voice at all. The absence of the section must
    // not swallow the warning.
    mocks.buildAgentSystemPromptWithManifest.mockResolvedValue(
      manifest([{ section: 'house_lens', label: 'House Lens', present: false }]),
    )
    mocks.resolveApprovedLensVersion.mockResolvedValue({ outcome: 'awaiting_promotion', version: null })

    const r = await resolveStandingWriterInputs(makeClient(), WS, USER)
    expect(r.inputs[0].state).toBe('not_live')
    expect(r.inputs[0].stateReason).toMatch(/never been promoted/)
    expect(r.hasNotLiveInput).toBe(true)
  })

  it('separates "saved since the last generation" from "not live"', async () => {
    // Nothing is wrong here: the writer WILL read it next time. Rendering this as not-live would
    // teach operators to ignore the state that means their edit is doing nothing.
    const client = makeClient({
      lastGeneration: {
        run_id: 'run-1',
        content_output_id: 'co-1',
        surface: 'pipeline_writer',
        entries: [],
        recorded_at: '2026-07-01T00:00:00Z',
      },
    })
    const r = await resolveStandingWriterInputs(client, WS, USER)
    expect(r.inputs[0].state).toBe('awaiting_first_use')
    // NOT counted as a not-live input — the loud banner must stay quiet.
    expect(r.hasNotLiveInput).toBe(false)
    expect(r.lastGeneration?.runId).toBe('run-1')
  })

  it('an input saved BEFORE the last generation is simply live', async () => {
    const client = makeClient({
      lastGeneration: {
        run_id: 'run-1',
        content_output_id: null,
        surface: 'chat_turn',
        entries: [],
        recorded_at: '2026-09-01T00:00:00Z',
      },
    })
    const r = await resolveStandingWriterInputs(client, WS, USER)
    expect(r.inputs[0].state).toBe('live')
  })

  it('an absent section is reported as absent, not as a warning', async () => {
    mocks.buildAgentSystemPromptWithManifest.mockResolvedValue(
      manifest([{ section: 'editorial_guideline', label: 'Editorial guideline', present: false }]),
    )
    const r = await resolveStandingWriterInputs(makeClient(), WS, USER)
    expect(r.inputs[0].state).toBe('absent')
    expect(r.hasNotLiveInput).toBe(false)
  })

  it('a lens-liveness failure does not take the whole panel down', async () => {
    // Showing the inputs without a warning beats showing nothing at all.
    mocks.findWorkspaceMasterLensId.mockRejectedValue(new Error('lens lookup exploded'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await resolveStandingWriterInputs(makeClient(), WS, USER)
    expect(r.inputs).toHaveLength(1)
    expect(r.inputs[0].state).toBe('live')
  })

  it('an assembly failure PROPAGATES — an empty panel would read as "no inputs"', async () => {
    mocks.buildAgentSystemPromptWithManifest.mockRejectedValue(new Error('Workspace not found'))
    await expect(resolveStandingWriterInputs(makeClient(), WS, USER)).rejects.toThrow(
      /Workspace not found/,
    )
  })

  it('reports no last generation for a client that has never generated', async () => {
    const r = await resolveStandingWriterInputs(makeClient({ lastGeneration: null }), WS, USER)
    expect(r.lastGeneration).toBeNull()
  })
})
