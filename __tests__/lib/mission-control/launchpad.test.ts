/**
 * ENG-436 U3 — the launchpad model.
 *
 * This file is where the launchpad's one consequential rule is pinned: WHICH CLIENTS ARE LIVE. Get
 * it wrong in either direction and the page lies — a real client vanishes from the grid, or a
 * half-built one gets a tile that bounces off the workspace layout's unlock redirect.
 *
 * The partition tests below are deliberately written as "one client, one attribute at a time"
 * rather than one fixture with everything on it: a set-level bug (a client landing in two folds, or
 * in none) is invisible in a test that only asserts the fold it expected.
 */
import { describe, it, expect } from 'vitest'
import {
  buildLaunchpadModel,
  computeTotals,
  formatKindCount,
  groupExceptionsByClient,
  partitionClients,
  tileFacts,
  type LaunchpadWorkspaceRow,
} from '@/lib/mission-control/launchpad'
import type { WorkspaceException } from '@/lib/mission-control/exceptions'

const NO_AMS = new Map<string, string>()
const NO_COMPLIANCE = new Map<string, never>()

function row(overrides: Partial<LaunchpadWorkspaceRow> & { id: string }): LaunchpadWorkspaceRow {
  return {
    name: `Client ${overrides.id}`,
    onboarding_status: 'onboarded',
    is_personal: false,
    is_test: false,
    am_user_id: null,
    updated_at: '2026-08-01T00:00:00Z',
    workspace_content_stats: null,
    ...overrides,
  }
}

function partition(rows: LaunchpadWorkspaceRow[]) {
  return partitionClients({ rows, amNameById: NO_AMS, complianceById: NO_COMPLIANCE })
}

/** Which partition a client landed in — `undefined` when it landed in none. */
function homeOf(rows: LaunchpadWorkspaceRow[], id: string): string[] {
  const p = partition(rows)
  return (['live', 'onboarding', 'test', 'selfServe'] as const).filter((key) =>
    p[key].some((c) => c.id === id),
  )
}

describe('partitionClients — one home per client', () => {
  it('puts an unlocked, non-personal, unflagged client in live and nowhere else', () => {
    expect(homeOf([row({ id: 'a', onboarding_status: 'onboarded' })], 'a')).toEqual(['live'])
  })

  it('puts a locked client under onboarding and nowhere else', () => {
    expect(homeOf([row({ id: 'a', onboarding_status: 'onboarding' })], 'a')).toEqual(['onboarding'])
  })

  it('AE12 — a client with a Definitive lens but still locked is onboarding, not a tile', () => {
    // The page's old gate keyed on the Definitive lens, which could hand a tile to a workspace the
    // /w layout bounces. The model never sees a lens now; unlocked is the whole rule.
    expect(homeOf([row({ id: 'a', onboarding_status: 'onboarding' })], 'a')).toEqual(['onboarding'])
  })

  it('AE1 — a flagged test client that is NOT unlocked appears only under test', () => {
    const rows = [row({ id: 'a', is_test: true, onboarding_status: 'onboarding' })]
    expect(homeOf(rows, 'a')).toEqual(['test'])
  })

  it('a flagged test client that IS unlocked also appears only under test', () => {
    const rows = [row({ id: 'a', is_test: true, onboarding_status: 'onboarded' })]
    expect(homeOf(rows, 'a')).toEqual(['test'])
  })

  it('a personal workspace appears in NO partition, even though it is unlocked', () => {
    // Personal scratch workspaces are unlocked the moment they are provisioned. Without this rule
    // every staff member's scratchpad would render as a live client.
    const rows = [row({ id: 'a', is_personal: true, onboarding_status: 'onboarded' })]
    expect(homeOf(rows, 'a')).toEqual([])
  })

  it('a personal workspace that is ALSO flagged test still appears nowhere', () => {
    const rows = [row({ id: 'a', is_personal: true, is_test: true })]
    expect(homeOf(rows, 'a')).toEqual([])
  })

  it('treats an unrecognised onboarding_status as locked, not as live', () => {
    // Fails CLOSED, matching the server gate. An inline `!== "onboarding"` here would fail open and
    // hand a tile to anything with a typo'd status.
    expect(homeOf([row({ id: 'a', onboarding_status: 'weird' })], 'a')).toEqual(['onboarding'])
    expect(homeOf([row({ id: 'a', onboarding_status: null })], 'a')).toEqual(['onboarding'])
  })

  it('places every client exactly once across a mixed set', () => {
    const rows = [
      row({ id: 'live-1', onboarding_status: 'onboarded' }),
      row({ id: 'live-2', onboarding_status: 'onboarded' }),
      row({ id: 'onb-1', onboarding_status: 'onboarding' }),
      row({ id: 'test-1', is_test: true, onboarding_status: 'onboarded' }),
      row({ id: 'test-2', is_test: true, onboarding_status: 'onboarding' }),
      row({ id: 'personal-1', is_personal: true }),
    ]
    const p = partition(rows)
    const placed = [...p.live, ...p.onboarding, ...p.test].map((c) => c.id).sort()
    // The set-level assertion: no duplicates, and the personal one is genuinely absent.
    expect(placed).toEqual(['live-1', 'live-2', 'onb-1', 'test-1', 'test-2'])
    expect(p.live.map((c) => c.id).sort()).toEqual(['live-1', 'live-2'])
    expect(p.onboarding.map((c) => c.id)).toEqual(['onb-1'])
    expect(p.test.map((c) => c.id).sort()).toEqual(['test-1', 'test-2'])
  })
})

describe('partitionClients — brands made in chat (ENG-2109)', () => {
  it('a brand made in chat lands only under Self-serve brands, live or not, test or not', () => {
    for (const extra of [{ onboarding_status: 'onboarded' }, { onboarding_status: 'onboarding' }, { is_test: true }]) {
      expect(homeOf([row({ id: 'chat-1', origin: 'chat', ...extra })], 'chat-1')).toEqual(['selfServe'])
    }
  })

  it('agency clients are unchanged, and chat brands stay out of the live totals', () => {
    const rows = [
      row({ id: 'live-1', origin: 'mission_control' }),
      row({ id: 'chat-1', origin: 'chat', workspace_content_stats: { draft_count: 9, pending_review_count: 9, approved_count: 9, published_count: 9 } as never }),
    ]
    const p = partition(rows)
    expect(p.live.map((c) => c.id)).toEqual(['live-1'])
    expect(p.selfServe.map((c) => c.id)).toEqual(['chat-1'])
    expect(homeOf(rows, 'live-1')).toEqual(['live'])
  })
})

describe('buildLaunchpadModel — a customer brand in Needs you (ENG-2109)', () => {
  it('groups its exceptions after the agency clients, like a test client', () => {
    const model = buildLaunchpadModel({
      rows: [row({ id: 'agency' }), row({ id: 'chat-1', origin: 'chat' })],
      queryFailed: false, amNameById: NO_AMS, complianceById: NO_COMPLIANCE,
      exceptions: [
        { workspaceId: 'chat-1', workspaceName: 'Kettle', kind: 'content_review' } as never,
        { workspaceId: 'agency', workspaceName: 'Zed', kind: 'content_review' } as never,
      ],
      exceptionTotal: 2, exceptionsPartial: false,
    })
    expect(model.needsYou.groups.map((g) => [g.workspaceId, g.isTest])).toEqual([['agency', false], ['chat-1', true]])
  })
})

describe('partitionClients — ordering and per-client facts', () => {
  it('orders tiles by most recent activity, then by name', () => {
    const rows = [
      row({ id: 'old', name: 'Old', updated_at: '2026-01-01T00:00:00Z' }),
      row({ id: 'new', name: 'New', updated_at: '2026-08-20T00:00:00Z' }),
      row({ id: 'tieB', name: 'Beta', updated_at: '2026-08-20T00:00:00Z' }),
    ]
    expect(partition(rows).live.map((c) => c.id)).toEqual(['tieB', 'new', 'old'])
  })

  it('sorts a client with no timestamp LAST, never first', () => {
    const rows = [
      row({ id: 'none', updated_at: null }),
      row({ id: 'dated', updated_at: '2026-01-01T00:00:00Z' }),
    ]
    expect(partition(rows).live.map((c) => c.id)).toEqual(['dated', 'none'])
  })

  it('AE5 — a client with no account manager carries a null amName', () => {
    const p = partitionClients({
      rows: [row({ id: 'a', am_user_id: null })],
      amNameById: NO_AMS,
      complianceById: NO_COMPLIANCE,
    })
    expect(p.live[0].amName).toBeNull()
  })

  it('resolves the AM display name when one is assigned', () => {
    const p = partitionClients({
      rows: [row({ id: 'a', am_user_id: 'am-1' })],
      amNameById: new Map([['am-1', 'Asad']]),
      complianceById: NO_COMPLIANCE,
    })
    expect(p.live[0].amName).toBe('Asad')
  })

  it('an AM id the batch returned no name for degrades to null, not to the raw uuid', () => {
    const p = partitionClients({
      rows: [row({ id: 'a', am_user_id: 'am-missing' })],
      amNameById: NO_AMS,
      complianceById: NO_COMPLIANCE,
    })
    expect(p.live[0].amName).toBeNull()
  })

  it('a client the compliance loader returned nothing for degrades to unknown', () => {
    // Never to "not regulated" — the absence of an answer is not an answer that the gate is off.
    const p = partition([row({ id: 'a' })])
    expect(p.live[0].compliance).toEqual({ status: 'unknown' })
  })
})

describe('tileFacts', () => {
  it('AE13 — a client with no stats row reads zero produced and falls back to the workspace date', () => {
    const facts = tileFacts(row({ id: 'a', workspace_content_stats: null, updated_at: '2026-05-05T00:00:00Z' }))
    expect(facts.produced).toBe(0)
    expect(facts.counts).toEqual({ draft: 0, awaitingReview: 0, approved: 0, published: 0 })
    expect(facts.lastActivity).toBe('2026-05-05T00:00:00Z')
  })

  it('sums all four counts into produced', () => {
    const facts = tileFacts(
      row({
        id: 'a',
        workspace_content_stats: {
          draft_count: 1,
          pending_review_count: 2,
          approved_count: 3,
          published_count: 4,
        },
      }),
    )
    expect(facts.counts).toEqual({ draft: 1, awaitingReview: 2, approved: 3, published: 4 })
    expect(facts.produced).toBe(10)
  })

  it('accepts the embedded row as a one-element array, which is how PostgREST returns it', () => {
    const facts = tileFacts(
      row({
        id: 'a',
        workspace_content_stats: [
          { draft_count: 5, pending_review_count: 0, approved_count: 0, published_count: 0 },
        ],
      }),
    )
    expect(facts.produced).toBe(5)
  })

  it('prefers the stats timestamp over the workspace timestamp, and orders by it', () => {
    const rows = [
      row({
        id: 'content-moved',
        updated_at: '2026-01-01T00:00:00Z',
        workspace_content_stats: {
          draft_count: 0,
          pending_review_count: 0,
          approved_count: 0,
          published_count: 0,
          updated_at: '2026-08-25T00:00:00Z',
        },
      }),
      row({ id: 'record-only', updated_at: '2026-06-01T00:00:00Z' }),
    ]
    expect(tileFacts(rows[0]).lastActivity).toBe('2026-08-25T00:00:00Z')
    expect(partition(rows).live.map((c) => c.id)).toEqual(['content-moved', 'record-only'])
  })

  it('falls back to the workspace timestamp when the stats row exists but has no updated_at', () => {
    const facts = tileFacts(
      row({
        id: 'a',
        updated_at: '2026-06-01T00:00:00Z',
        workspace_content_stats: {
          draft_count: 1,
          pending_review_count: 0,
          approved_count: 0,
          published_count: 0,
        },
      }),
    )
    expect(facts.lastActivity).toBe('2026-06-01T00:00:00Z')
  })

  it('reads a null count as zero rather than NaN', () => {
    const facts = tileFacts(
      row({
        id: 'a',
        workspace_content_stats: {
          draft_count: null,
          pending_review_count: 3,
          approved_count: null,
          published_count: null,
        },
      }),
    )
    expect(facts.produced).toBe(3)
  })
})

describe('computeTotals', () => {
  it('AE6 — counts live clients only, so a test client\'s 30 pieces do not inflate the number', () => {
    const rows = [
      row({
        id: 'real',
        workspace_content_stats: {
          draft_count: 10,
          pending_review_count: 20,
          approved_count: 30,
          published_count: 40,
        },
      }),
      row({
        id: 'sandbox',
        is_test: true,
        workspace_content_stats: {
          draft_count: 30,
          pending_review_count: 0,
          approved_count: 0,
          published_count: 0,
        },
      }),
    ]
    const totals = computeTotals(partition(rows).live)
    expect(totals.produced).toBe(100)
    expect(totals.clients).toBe(1)
    expect(totals.awaitingReview).toBe(20)
  })

  it('an onboarding client contributes nothing either', () => {
    const rows = [
      row({
        id: 'onb',
        onboarding_status: 'onboarding',
        workspace_content_stats: {
          draft_count: 7,
          pending_review_count: 0,
          approved_count: 0,
          published_count: 0,
        },
      }),
    ]
    expect(computeTotals(partition(rows).live)).toMatchObject({ produced: 0, clients: 0 })
  })

  it('returns all zeros for no live clients', () => {
    expect(computeTotals([])).toEqual({
      draft: 0,
      awaitingReview: 0,
      approved: 0,
      published: 0,
      produced: 0,
      clients: 0,
    })
  })
})

describe('groupExceptionsByClient', () => {
  function exception(
    workspaceId: string,
    kind: WorkspaceException['kind'],
    n: number,
    workspaceName = `WS ${workspaceId}`,
  ): WorkspaceException {
    return {
      id: `${workspaceId}:${kind}:${n}`,
      kind,
      workspaceId,
      workspaceName,
      title: 't',
      detail: 'd',
      href: `/w/${workspaceId}`,
      createdAt: '2026-08-01T00:00:00Z',
    }
  }

  const items = [
    ...Array.from({ length: 5 }, (_, i) => exception('A', 'content_review', i, 'Alpha')),
    exception('A', 'failed_run', 0, 'Alpha'),
    ...Array.from({ length: 2 }, (_, i) => exception('B', 'content_review', i, 'Beta')),
    ...Array.from({ length: 9 }, (_, i) => exception('T', 'content_review', i, 'Tester')),
  ]

  it('groups per client, biggest first, with test clients last', () => {
    // T has the most items (9) but is a test client, so it sorts after both real clients.
    const groups = groupExceptionsByClient(items, new Set(['T']))
    expect(groups.map((g) => g.workspaceId)).toEqual(['A', 'B', 'T'])
    expect(groups.map((g) => g.count)).toEqual([6, 2, 9])
  })

  it('renders the breakdown as "5 awaiting review · 1 failed run"', () => {
    const groups = groupExceptionsByClient(items, new Set(['T']))
    expect(groups[0].breakdown.map((b) => b.label).join(' · ')).toBe(
      '5 awaiting review · 1 failed run',
    )
  })

  it('keeps every item, with its original href, inside its group', () => {
    const groups = groupExceptionsByClient(items, new Set(['T']))
    expect(groups[0].items).toHaveLength(6)
    expect(groups[0].items.every((i) => i.href === '/w/A')).toBe(true)
    expect(groups.flatMap((g) => g.items)).toHaveLength(items.length)
  })

  it('sorts test clients last even when they are the only ones with items', () => {
    const groups = groupExceptionsByClient(
      [exception('T', 'content_review', 0), exception('T2', 'content_review', 0)],
      new Set(['T', 'T2']),
    )
    expect(groups.every((g) => g.isTest)).toBe(true)
  })

  it('breaks a count tie by name so the order is stable across renders', () => {
    const groups = groupExceptionsByClient(
      [exception('Z', 'content_review', 0, 'Zulu'), exception('A', 'content_review', 0, 'Alpha')],
      new Set(),
    )
    expect(groups.map((g) => g.workspaceName)).toEqual(['Alpha', 'Zulu'])
  })

  it('returns no groups for an empty stream', () => {
    expect(groupExceptionsByClient([], new Set())).toEqual([])
  })
})

describe('formatKindCount', () => {
  it('pluralises a countable kind and leaves a mass phrase alone', () => {
    expect(formatKindCount('failed_run', 1)).toBe('1 failed run')
    expect(formatKindCount('failed_run', 3)).toBe('3 failed runs')
    expect(formatKindCount('content_review', 1)).toBe('1 awaiting review')
    expect(formatKindCount('content_review', 5)).toBe('5 awaiting review')
  })

  it('gives the six agent kinds distinct phrases', () => {
    // ExceptionQueue's chips label four of these "Agent". Reusing those would render
    // "3 agent · 2 agent" on one line.
    const labels = (
      [
        'agent_dispatch_stuck',
        'agent_wait_stuck',
        'agent_effect_indeterminate',
        'agent_cancel_pending',
        'agent_partial_publish',
        'agent_configuration_failed',
      ] as const
    ).map((k) => formatKindCount(k, 2))
    expect(new Set(labels).size).toBe(6)
  })
})

describe('buildLaunchpadModel', () => {
  const base = {
    queryFailed: false,
    amNameById: NO_AMS,
    complianceById: NO_COMPLIANCE,
    exceptions: [],
    exceptionTotal: 0,
    exceptionsPartial: false,
  }

  it('AE3 — reports the true total alongside the loaded count when the cap bit', () => {
    const model = buildLaunchpadModel({
      ...base,
      rows: [row({ id: 'a' })],
      exceptions: Array.from({ length: 149 }, (_, i) => ({
        id: `x${i}`,
        kind: 'content_review' as const,
        workspaceId: 'a',
        workspaceName: 'A',
        title: 't',
        detail: 'd',
        href: '/w/a',
        createdAt: '2026-08-01T00:00:00Z',
      })),
      exceptionTotal: 224,
    })
    expect(model.needsYou.shown).toBe(149)
    expect(model.needsYou.total).toBe(224)
  })

  it('AE11 — carries the partial flag through untouched', () => {
    const model = buildLaunchpadModel({ ...base, rows: [], exceptionsPartial: true })
    expect(model.needsYou.partial).toBe(true)
  })

  it('AE16 — a failed client query is a distinct state from no clients', () => {
    const failed = buildLaunchpadModel({ ...base, rows: null, queryFailed: true })
    const empty = buildLaunchpadModel({ ...base, rows: [], queryFailed: false })
    expect(failed.queryFailed).toBe(true)
    expect(empty.queryFailed).toBe(false)
    // Both render no tiles — the difference is what the page is allowed to SAY about it.
    expect(failed.live).toEqual([])
    expect(empty.live).toEqual([])
  })

  it('marks a group as test using the partition, not the exception stream', () => {
    // The exception rows carry no flag; the only way to know T is a sandbox is the partition.
    const model = buildLaunchpadModel({
      ...base,
      rows: [row({ id: 'real' }), row({ id: 'sandbox', is_test: true })],
      exceptions: [
        {
          id: '1',
          kind: 'content_review',
          workspaceId: 'sandbox',
          workspaceName: 'Sandbox',
          title: 't',
          detail: 'd',
          href: '/w/sandbox',
          createdAt: '2026-08-01T00:00:00Z',
        },
      ],
      exceptionTotal: 1,
    })
    expect(model.needsYou.groups[0].isTest).toBe(true)
  })
})
