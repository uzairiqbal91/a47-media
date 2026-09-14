/**
 * U9a — the unlock gate moves to the Master Lens (R15, R17, R29, R31, R32, AE4, AE6).
 *
 * The gate-flip inversion lives in `__tests__/api/clients/editorial-guideline/approve-onboarding-flip.test.ts`
 * (AE4). This file covers the new writer, the R17 scoping, and the copy.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import {
  WORKSPACE_LOCKED_REFUSAL,
  UNLOCK_RULE,
  GUIDELINE_OPTIONAL,
} from '@/lib/clients/onboarding-copy'

vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn().mockResolvedValue(undefined) }))
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { markMasterDefinitive, promoteMasterLens } from '@/lib/clients/master-lens-definitive'

const WS = '11111111-1111-1111-1111-111111111111'
const OTHER_WS = '22222222-2222-2222-2222-222222222222'
const LENS = '33333333-3333-3333-3333-333333333333'
const VERSION = '44444444-4444-4444-4444-444444444444'

/**
 * A client that answers the RPC, the `lenses` read, and the `client_workspaces` CAS.
 * `capture` records what the unlock write actually attempted.
 */
function makeClient(opts: {
  rpcStatus?: string
  lensRow?: Record<string, unknown> | null
  lensError?: string
  updateError?: string
  updatedRows?: unknown[]
  capture?: {
    update?: Record<string, unknown>
    eqs?: Array<[string, unknown]>
    /** Every `.is(col, value)` the LENS read applied — the archived_at convention is asserted on it. */
    lensIs?: Array<[string, unknown]>
  }
}) {
  const capture = opts.capture ?? {}
  return {
    rpc: vi.fn().mockResolvedValue({
      data: [
        {
          status: opts.rpcStatus ?? 'ok',
          definitive_version_id: VERSION,
          definitive_at: '2026-08-05T00:00:00Z',
          am_name: 'Andre',
          previous_definitive_version_id: null,
        },
      ],
      error: null,
    }),
    from: vi.fn().mockImplementation((table: string) => {
      if (table === 'lenses') {
        // Chainable, and it RECORDS its filters. Recording is the point: `.is('archived_at', null)`
        // is a project-wide lens convention that a future edit could silently drop, and a mock that
        // merely tolerated any chain would not notice. See the archived_at test below.
        const lensIs: Array<[string, unknown]> = []
        capture.lensIs = lensIs
        const builder: Record<string, unknown> = {}
        builder.select = () => builder
        builder.eq = () => builder
        builder.is = (col: string, val: unknown) => {
          lensIs.push([col, val])
          return builder
        }
        builder.maybeSingle = () =>
          Promise.resolve({
            data:
              opts.lensRow === undefined
                ? { client_workspace_id: WS, lens_type: 'master' }
                : opts.lensRow,
            error: opts.lensError ? { message: opts.lensError } : null,
          })
        return builder
      }
      if (table === 'client_workspaces') {
        const eqs: Array<[string, unknown]> = []
        capture.eqs = eqs
        const builder: Record<string, unknown> = {}
        builder.update = (patch: Record<string, unknown>) => {
          capture.update = patch
          return builder
        }
        builder.eq = (col: string, val: unknown) => {
          eqs.push([col, val])
          return builder
        }
        builder.select = () =>
          Promise.resolve({
            data: opts.updatedRows ?? [{ id: WS }],
            error: opts.updateError ? { message: opts.updateError } : null,
          })
        return builder
      }
      throw new Error(`unexpected table ${table}`)
    }),
  } as never
}

const params = { workspaceId: WS, lensId: LENS, targetVersionId: VERSION, changedByUserId: 'staff' }

beforeEach(() => vi.clearAllMocks())

/**
 * ENG-477 — settling a voice guide and taking a client live are two acts.
 *
 * Onboarding promotes the guide on screen 4 and goes live on screen 7, three screens later. The
 * assertion that matters is NEGATIVE: `promoteMasterLens` must not touch `client_workspaces` at
 * all. A boolean flag on the old function would have made "forgot to pass it" and "decided not to"
 * indistinguishable, and the direction it failed in would be taking a client live by accident — so
 * the split is two functions, and this is the test that keeps them split.
 */
describe('ENG-477 — promoteMasterLens promotes and nothing else', () => {
  it('never reads or writes client_workspaces', async () => {
    // A client whose `from` throws on EVERY table. If promotion ever grows a workspace read or
    // write, this fails loudly rather than quietly opening the O6 gate three screens early.
    const rpc = vi.fn().mockResolvedValue({
      data: [
        {
          status: 'ok',
          definitive_version_id: VERSION,
          definitive_at: '2026-09-01T00:00:00Z',
          am_name: 'Andre',
          previous_definitive_version_id: null,
        },
      ],
      error: null,
    })
    const client = {
      rpc,
      from: vi.fn().mockImplementation((table: string) => {
        throw new Error(`promoteMasterLens touched ${table}`)
      }),
    } as never

    const result = await promoteMasterLens(client, params)

    expect(result.status).toBe('ok')
    expect(rpc).toHaveBeenCalledWith('promote_master_to_definitive', {
      p_lens_id: LENS,
      p_version_id: VERSION,
      p_user_id: 'staff',
    })
    // And it makes no claim about liveness. A promote-only result carrying `unlock` would invite a
    // caller to read it as "the workspace is live", which is the one thing this call did not do.
    expect('unlock' in result).toBe(false)
  })

  it('markMasterDefinitive still promotes AND unlocks — the composition is unchanged', async () => {
    const capture: { update?: Record<string, unknown> } = {}
    const result = await markMasterDefinitive(makeClient({ capture }), params)

    expect(result.status).toBe('ok')
    expect(result.unlock).toBe('unlocked')
    expect(capture.update).toMatchObject({ onboarding_status: 'onboarded' })
  })

  it('reports not_applicable rather than attempting an unlock on a refused promotion', async () => {
    // `no_am` / `stale` / `not_found` never reached a promoted state, so there is nothing to unlock
    // and no alert to raise. The composition must not call the flip for them.
    for (const status of ['no_am', 'stale', 'not_found'] as const) {
      const capture: { update?: Record<string, unknown> } = {}
      const result = await markMasterDefinitive(
        makeClient({ rpcStatus: status, capture }),
        params,
      )

      expect(result.status, status).toBe(status)
      expect(result.unlock, status).toBe('not_applicable')
      expect(capture.update, status).toBeUndefined()
    }
  })
})

describe('R15 — promotion is what unlocks', () => {
  it('flips the workspace on a successful promotion, CAS-gated to still-onboarding', async () => {
    const capture: { update?: Record<string, unknown>; eqs?: Array<[string, unknown]> } = {}
    const result = await markMasterDefinitive(makeClient({ capture }), params)

    expect(result.status).toBe('ok')
    expect(result.unlock).toBe('unlocked')
    expect(capture.update).toMatchObject({ onboarding_status: 'onboarded' })
    // R31 holds BY CONSTRUCTION: the CAS can only ever write 'onboarding' → 'onboarded'.
    expect(capture.eqs).toEqual([
      ['id', WS],
      ['onboarding_status', 'onboarding'],
    ])
  })

  it('stamps WHO took the workspace live', async () => {
    // The deleted approve-route helper set `onboarded_by`. The unlock write is now the only writer
    // of that column, so dropping the stamp here would make it permanently NULL for every future
    // client and silently retire the attribution it exists to carry.
    const capture: { update?: Record<string, unknown> } = {}
    await markMasterDefinitive(makeClient({ capture }), params)
    expect(capture.update).toMatchObject({
      onboarding_status: 'onboarded',
      onboarded_by: params.changedByUserId,
    })
    expect(typeof capture.update?.onboarded_at).toBe('string')
  })

  it('fires on already_definitive too, which is what makes R32 retry a real recovery', async () => {
    // The RPC returns early on this branch WITHOUT touching the workspace. If the flip only ran on
    // `ok`, a promotion whose unlock failed could never be repaired — every retry would hit the
    // early return and skip the flip forever.
    const capture: { update?: Record<string, unknown> } = {}
    const result = await markMasterDefinitive(
      makeClient({ rpcStatus: 'already_definitive', capture }),
      params,
    )

    expect(result.status).toBe('already_definitive')
    expect(result.unlock).toBe('unlocked')
    expect(capture.update).toMatchObject({ onboarding_status: 'onboarded' })
  })

  it('reports already_unlocked rather than failure when the CAS matches nothing', async () => {
    const result = await markMasterDefinitive(makeClient({ updatedRows: [] }), params)
    expect(result.unlock).toBe('already_unlocked')
  })

  it('does not unlock on a promotion that did not succeed', async () => {
    for (const status of ['not_found', 'stale', 'no_am'] as const) {
      const capture: { update?: Record<string, unknown> } = {}
      const result = await markMasterDefinitive(makeClient({ rpcStatus: status, capture }), params)
      expect(result.status, status).toBe(status)
      expect(result.unlock, status).toBe('not_applicable')
      expect(capture.update, status).toBeUndefined()
    }
  })
})

describe('R17 / AE6 — the workspace is derived from the lens, never from the caller', () => {
  it('unlocks the LENS’s workspace, not the one named in params', async () => {
    // AE6 exactly: `params.workspaceId` says WS. The lens row says OTHER_WS. A caller must not be
    // able to unlock a workspace by naming it next to someone else's lens id.
    const capture: { eqs?: Array<[string, unknown]> } = {}
    await markMasterDefinitive(
      makeClient({ lensRow: { client_workspace_id: OTHER_WS, lens_type: 'master' }, capture }),
      params,
    )
    expect(capture.eqs?.[0]).toEqual(['id', OTHER_WS])
  })

  it('skips a lens that is not a master lens', async () => {
    const capture: { update?: Record<string, unknown> } = {}
    const result = await markMasterDefinitive(
      makeClient({ lensRow: { client_workspace_id: WS, lens_type: 'qa' }, capture }),
      params,
    )
    // Production holds 50 Definitive `qa` versions on legacy operator lenses. None may unlock.
    expect(result.unlock).toBe('skipped')
    expect(capture.update).toBeUndefined()
  })

  it('skips a lens with no workspace', async () => {
    const result = await markMasterDefinitive(
      makeClient({ lensRow: { client_workspace_id: null, lens_type: 'master' } }),
      params,
    )
    expect(result.unlock).toBe('skipped')
  })

  it('reads the lens with the archived_at filter every lens read in this repo applies', async () => {
    // CLAUDE.md: "**Lenses**: always `.is('archived_at', null)`." It is load-bearing here rather
    // than cosmetic — an archived lens is one an operator retired, and a Definitive version hanging
    // off it must not take a workspace live. Delete the `.is(...)` in the source and this goes red.
    const capture: { lensIs?: Array<[string, unknown]> } = {}
    await markMasterDefinitive(makeClient({ capture }), params)
    expect(capture.lensIs).toEqual([['archived_at', null]])
  })

  it('reports FAILED, not skipped, when the lens row is not visible at all', async () => {
    // The RPC just promoted a version of this lens, so the lens exists. A null row means the read
    // could not see it (archived mid-flight, or an RLS-scoped client) — a failure to ask, not an
    // answer. Collapsing it into `skipped` would report a workspace that never unlocked as benign.
    const result = await markMasterDefinitive(makeClient({ lensRow: null }), params)
    expect(result.unlock).toBe('failed')
    expect(vi.mocked(reportOpsAlert)).toHaveBeenCalledTimes(1)
  })
})

describe('R32 — a failed unlock surfaces and never throws', () => {
  it('raises an ops alert and reports failed when the flip errors', async () => {
    const result = await markMasterDefinitive(makeClient({ updateError: 'boom' }), params)

    // Promotion COMMITTED. Throwing would report it as a failure and invite a redo.
    expect(result.status).toBe('ok')
    expect(result.unlock).toBe('failed')
    expect(vi.mocked(reportOpsAlert)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(reportOpsAlert).mock.calls[0][1]).toMatchObject({
      kind: 'workspace_unlock_failure',
      dedupeKey: WS,
    })
  })

  it('raises an ops alert when the lens read itself fails', async () => {
    const result = await markMasterDefinitive(makeClient({ lensError: 'nope' }), params)
    expect(result.unlock).toBe('failed')
    expect(vi.mocked(reportOpsAlert)).toHaveBeenCalledTimes(1)
  })
})

describe('the auto-promotion gate can actually see the column it reads', () => {
  it('the staff workspace session SELECTs onboarding_status', () => {
    // `master-lens/generate` gates auto-promotion on `session.workspace.onboarding_status`, read
    // through a `as { … }` cast. A cast cannot verify that the column was fetched: trim it out of
    // this select string and the field becomes `undefined`, `isWorkspaceUnlocked(undefined)` is
    // false, `notLiveYet` is permanently true, and EVERY re-generate silently re-promotes — for
    // live clients too. That is the exact defect the gate was rewritten to remove, reachable again
    // through an edit in a different file that no type check would flag.
    const src = readFileSync(
      join(process.cwd(), 'src/lib/workspace/staff-workspace-client.ts'),
      'utf8',
    )
    const select = src.match(/\.select\(\s*'([^']*)'/)
    expect(select, 'could not find the select string — did the query shape change?').not.toBeNull()
    expect(select![1].split(',').map((c) => c.trim())).toContain('onboarding_status')
  })
})

describe('the gate predicate fails closed on both halves', () => {
  it('treats only the exact onboarded value as unlocked', () => {
    expect(isWorkspaceUnlocked('onboarded')).toBe(true)
    // The UI half used to test `=== 'onboarding'`, so every one of these rendered as UNLOCKED
    // while the server refused. Both halves now go through this.
    for (const v of ['onboarding', '', null, undefined, 'ONBOARDED', 'onboarded ', 'live']) {
      expect(isWorkspaceUnlocked(v as string | null | undefined), String(v)).toBe(false)
    }
  })
})

describe('R29 — no operator-facing string says approval unlocks', () => {
  /**
   * Matches the CAUSAL CLAIM, not a keyword.
   *
   * A scan for "unlock" would have found NONE of the sentences this exists to catch — the refusal
   * said "Approve its editorial guideline … before generating", the roster said "approve their
   * guideline to see their scoreboard". Neither contains the word. So: approval, co-occurring with
   * the guideline, co-occurring with a go-live verb.
   */
  const CAUSAL = /approv\w*/i
  const GUIDELINE = /guideline/i
  const GO_LIVE = /unlock|onboard(ed|ing)?|before generating|before publishing|goes? live|completes onboarding/i

  function claimsApprovalUnlocks(line: string): boolean {
    return CAUSAL.test(line) && GUIDELINE.test(line) && GO_LIVE.test(line)
  }

  const ALLOWED = new Set([
    // The inverted test asserts the flip is gone; its describe/comment names the old behaviour.
    '__tests__/api/clients/editorial-guideline/approve-onboarding-flip.test.ts',
    // This file quotes the old sentences in order to forbid them.
    '__tests__/lib/clients/unlock-gate-moves-to-lens.test.ts',
    // ENG-421 U10 deleted `OnboardingFlow` and its banner test, so the first of the two entries
    // that used to sit here is gone. The second remains: it is the onboard PAGE's read test, whose
    // subject is a page under `mission-control/onboard/` — the path itself co-occurs "onboard" with
    // the "guideline" and "approv*" its assertions name, in an IDENTIFIER no rewording can avoid.
    // The shipped copy is scanned as normal and is clean.
    'src/app/mission-control/(staff)/onboard/__tests__/guideline-approval-banner.test.tsx',
  ])

  /**
   * The line-level scan, extracted so the comment-skip can be proven non-fatal.
   *
   * R29 is about what an OPERATOR is told. A code comment is shown to nobody, and the comments
   * explaining that approval no longer unlocks necessarily contain all three tokens — scanning them
   * would make it impossible to document the change being made. But a skip rule is exactly the kind
   * of thing that quietly swallows the real case, so `scanText` is tested against a planted
   * offender below rather than trusted.
   */
  function scanText(rel: string, text: string): string[] {
    const out: string[] = []
    for (const [i, line] of text.split('\n').entries()) {
      const t = line.trim()
      if (t.startsWith('*') || t.startsWith('//') || t.startsWith('/*')) continue
      if (claimsApprovalUnlocks(line)) out.push(`${rel}:${i + 1}  ${t}`)
    }
    return out
  }

  function walk(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = join(dir, e.name)
      if (e.isDirectory()) return walk(full)
      return /\.tsx?$/.test(e.name) ? [full] : []
    })
  }

  it('is NON-VACUOUS — it catches the exact sentence that used to ship', () => {
    // Proven by mutation: this is verbatim what `resolve-workspace-actor.ts` returned before U9a.
    expect(
      claimsApprovalUnlocks(
        'This client is still onboarding. Approve its editorial guideline in Mission Control before generating, publishing, or automating.',
      ),
    ).toBe(true)
    // Verbatim from `OnboardingFlow`'s old section-3 description.
    expect(
      claimsApprovalUnlocks(
        'Paste writing samples and generate the 23-section editorial guideline. Review, correct, and approve it — approval is what unlocks the workspace.',
      ),
    ).toBe(true)
    // And does not fire on the replacements.
    expect(claimsApprovalUnlocks(WORKSPACE_LOCKED_REFUSAL)).toBe(false)
    expect(claimsApprovalUnlocks(UNLOCK_RULE)).toBe(false)
  })

  it('the comment-skip does not swallow a real offender', () => {
    // Mutation: plant the old sentence as a live string on one line and as a comment on another.
    // The live one must be caught; the comment must not. If the skip rule ever widened enough to
    // eat the live case, this goes red — which is the whole reason it exists as its own test.
    const planted = [
      "const msg = 'Approve its editorial guideline before generating.'",
      "// Approve its editorial guideline before generating.",
      " * Approve its editorial guideline before generating.",
    ].join('\n')

    const hits = scanText('synthetic.ts', planted)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toContain('synthetic.ts:1')
  })

  it('the file walk actually reaches the files it claims to scan', () => {
    // A walk that returned nothing would make the offender list trivially empty.
    const files = walk(join(process.cwd(), 'src'))
    expect(files.length).toBeGreaterThan(500)
    expect(files.some((f) => f.endsWith('resolve-workspace-actor.ts'))).toBe(true)
  })

  it('finds no such claim in any shipped source file', () => {
    const offenders: string[] = []
    for (const root of ['src']) {
      for (const file of walk(join(process.cwd(), root))) {
        const rel = relative(process.cwd(), file)
        if (ALLOWED.has(rel)) continue
        offenders.push(...scanText(rel, readFileSync(file, 'utf8')))
      }
    }
    expect(offenders).toEqual([])
  })

  it('the replacement copy names the Master Lens and what the guideline is for', () => {
    expect(WORKSPACE_LOCKED_REFUSAL).toMatch(/Master Lens/)
    // Three existing tests assert /still onboarding/ against the refusal — keep that opener.
    expect(WORKSPACE_LOCKED_REFUSAL).toMatch(/still onboarding/)
    expect(UNLOCK_RULE).toMatch(/Definitive/)
    expect(GUIDELINE_OPTIONAL).toMatch(/optional/i)
    expect(GUIDELINE_OPTIONAL).toMatch(/anti-slop/i)
  })
})
