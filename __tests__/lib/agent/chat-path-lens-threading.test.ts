/**
 * U3 / R25 — the chat path selects an angle with the client's voice in hand.
 *
 * `createDefaultContentEffectCapabilities` passed `lensMarkdown: ''` into `selectAngle`, so every
 * angle the agent chose was chosen against an empty brand block — while the automation path,
 * running the SAME operation through `runContentPipelineOperations`, passed the real lens. Same
 * decision, two different amounts of the client in it, and nothing on either side to reveal it:
 * `selectBestAngle` interpolates whatever it is given and returns an index either way.
 *
 * These tests assert the ARGUMENT, because that is the only observable. A test that asserted the
 * chosen index would pass with an empty lens.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AgentEffectHandlerContext } from '@/lib/agent/effects/executor'

/** Wider than the real operation's input on purpose: the spies only need to record `lensMarkdown`,
 *  and a declared parameter is what makes `mock.calls[0][0]` typed rather than an empty tuple. */
interface OperationArgs {
  runId: string
  client: unknown
  lensMarkdown: string
  anglesData?: unknown
}

const selectAngleSpy = vi.fn(async (_input: OperationArgs) => ({
  runId: 'run-1',
  selectedAngleId: 'angle-0',
}))
const buildStoryboardSpy = vi.fn(async (_input: OperationArgs) => ({
  runId: 'run-1',
  storyboardId: 'storyboard-v1',
}))

vi.mock('@/lib/automation/orchestrator', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/automation/orchestrator')>()
  return {
    ...actual,
    createDefaultContentPipelineOperations: () => ({
      ...actual.createDefaultContentPipelineOperations(),
      selectAngle: selectAngleSpy,
      buildStoryboard: buildStoryboardSpy,
    }),
  }
})

const { createDefaultContentEffectCapabilities } = await import(
  '@/lib/agent/effects/handlers/content'
)

const RUN_ID = '30000000-0000-4000-8000-000000000003'
const LENS_DOCUMENT = `# Acme — Brand Voice & Editorial Profile

## Brand Voice & Personality

Acme writes confidently, in short declarative sentences.

## Voice Fidelity Sample

> Consider a scenario in which the regulator blinks first.
`

/** A client whose `runs` select returns the embedded lens version — or whatever shape is passed. */
function runClient(lensVersion: unknown): SupabaseClient {
  return {
    from(table: string) {
      if (table !== 'runs') throw new Error(`unexpected table ${table}`)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = {}
      b.select = () => b
      b.eq = () => b
      b.maybeSingle = () =>
        Promise.resolve({ data: { lens_versions: lensVersion }, error: null })
      return b
    },
  } as unknown as SupabaseClient
}

function context(): AgentEffectHandlerContext {
  return {} as unknown as AgentEffectHandlerContext
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('selectAngle on the chat path', () => {
  it('passes the run’s assembled lens document, not an empty string', async () => {
    const capabilities = createDefaultContentEffectCapabilities()
    await capabilities.selectAngle({
      runId: RUN_ID,
      client: runClient({ id: 'lv-1', lens_type: 'master', json_payload: { master_lens_md: LENS_DOCUMENT } }),
      context: context(),
    })

    expect(selectAngleSpy).toHaveBeenCalledTimes(1)
    const passed = selectAngleSpy.mock.calls[0][0]
    // Was `toBe(LENS_DOCUMENT)` until U6a. It is no longer the stored document byte-for-byte,
    // because the assembly now wraps the Voice Fidelity Sample before any model sees it — so this
    // asserts what the test is actually about: the chat path gets the LENS, prose and all. Pinning
    // the exact bytes here would make every future assembly change fail in a file about threading.
    expect(passed.lensMarkdown).toContain('Acme writes confidently, in short declarative sentences.')
    expect(passed.lensMarkdown).toContain('## Voice Fidelity Sample')
    expect(passed.lensMarkdown).toContain('Consider a scenario in which the regulator blinks first.')
    // The regression this closes, stated as its own assertion so a reader sees the old value.
    expect(passed.lensMarkdown).not.toBe('')
  })

  it('contains the fidelity sample on the chat path too, not only for the writer (U6a)', async () => {
    // The containment lives in the shared assembly, so every consumer inherits it. This is the
    // assertion that would go red if it were moved to the writer's call site instead — the chat
    // path reaches `selectAngle` through a different route and would silently keep the raw sample.
    const capabilities = createDefaultContentEffectCapabilities()
    await capabilities.selectAngle({
      runId: RUN_ID,
      client: runClient({ id: 'lv-1', lens_type: 'master', json_payload: { master_lens_md: LENS_DOCUMENT } }),
      context: context(),
    })

    const passed = selectAngleSpy.mock.calls[0][0]
    expect(passed.lensMarkdown).toContain('<voice_fidelity_sample>')
    expect(passed.lensMarkdown).toContain('STYLE DEMONSTRATION ONLY')
  })

  it('falls back to the six-field reconstruction for a lens with no document', async () => {
    const capabilities = createDefaultContentEffectCapabilities()
    await capabilities.selectAngle({
      runId: RUN_ID,
      client: runClient({
        id: 'lv-1',
        lens_type: 'qa',
        json_payload: { brand_voice: 'Plain and direct.', topics_covered: 'Business.' },
      }),
      context: context(),
    })

    const passed = selectAngleSpy.mock.calls[0][0]
    expect(passed.lensMarkdown).toContain('Plain and direct.')
    expect(passed.lensMarkdown).toContain('# Brand Voice & Personality')
  })

  it('still runs, unbranded, when the lens cannot be read', async () => {
    // An angle-selection step is a durable effect. Failing it over a lens read would strand a paid
    // run over branding, so the floor stays exactly where it was before U3: an empty block.
    const capabilities = createDefaultContentEffectCapabilities()
    await capabilities.selectAngle({
      runId: RUN_ID,
      client: runClient(null),
      context: context(),
    })

    const passed = selectAngleSpy.mock.calls[0][0]
    expect(passed.lensMarkdown).toBe('')
  })
})

describe('buildStoryboard on the chat path', () => {
  it('is deliberately left empty, because the operation never reads the argument', async () => {
    // `createDefaultContentPipelineOperations().buildStoryboard` destructures only `{ runId,
    // client }` and re-reads the run's lens version itself. Threading the resolved text here would
    // be dead data that reads like a second source of the same thing — and a future reader would
    // have no way to tell which one the storyboard actually used.
    const capabilities = createDefaultContentEffectCapabilities()
    await capabilities.buildStoryboard({
      runId: RUN_ID,
      client: runClient({ id: 'lv-1', lens_type: 'master', json_payload: { master_lens_md: LENS_DOCUMENT } }),
      context: context(),
    })

    const passed = buildStoryboardSpy.mock.calls[0][0]
    expect(passed.lensMarkdown).toBe('')
  })
})
