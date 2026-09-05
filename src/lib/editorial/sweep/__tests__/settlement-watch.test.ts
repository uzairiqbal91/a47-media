import { describe, expect, it } from 'vitest'

import { FAILURE_REASONS } from '@/lib/editorial/types'

import { STALE_MAKING_MS, checkFormat, runSettlementWatch } from '../settlement-watch'
import {
  CLIENT,
  NOW,
  OWNER,
  WS,
  buildContext,
  buildDb,
  eventsOfType,
  itemRow,
  notifications,
  planRow,
} from './world'

const TASK = '55555555-5555-4555-8555-555555555555'

const confirmed = (overrides: Record<string, unknown> = {}) =>
  planRow({
    status: 'confirmed',
    confirmation_kind: 'silence',
    confirmed_at: '2026-09-06T07:00:00.000Z',
    ...overrides,
  })

const making = (overrides: Record<string, unknown> = {}) =>
  itemRow({
    execution_status: 'making',
    decision: 'keep',
    auto_approved: true,
    agent_task_id: TASK,
    // Entered `making` five minutes ago: well inside the 45-minute reaper window.
    updated_at: new Date(NOW.getTime() - 5 * 60_000).toISOString(),
    ...overrides,
  } as never)

const task = (overrides: Record<string, unknown> = {}) => ({
  id: TASK,
  status: 'completed',
  status_reason: null,
  last_error_message: null,
  error: null,
  finished_at: NOW.toISOString(),
  updated_at: NOW.toISOString(),
  ...overrides,
})

/** A `runs` row carrying the pointer this branch stamps. */
const run = (overrides: Record<string, unknown> = {}) => ({
  id: 'run-1',
  client_workspace_id: WS,
  created_at: '2026-09-06T09:10:00.000Z',
  metadata: { agent_task_id: TASK },
  ...overrides,
})

const qaSnapshot = (overrides: Record<string, unknown> = {}) => ({
  version: 1,
  status: 'pass',
  renderedCount: 7,
  expectedCount: 7,
  reasonCodes: [],
  safeSummary: '7 of 7 slides rendered',
  ...overrides,
})

const carousel = (overrides: Record<string, unknown> = {}) => ({
  id: 'out-1',
  run_id: 'run-1',
  client_workspace_id: WS,
  review_status: 'pending_review',
  is_current: true,
  created_at: '2026-09-06T09:20:00.000Z',
  video_url: null,
  generated_image_urls: Array.from({ length: 7 }, (_, i) => `https://cdn.test/slide-${i}.png`),
  carousel_copy: {
    slides: Array.from({ length: 7 }, (_, i) => ({ position: i + 1 })),
    render_metadata: { renderer: 'html_css', qa_snapshot: qaSnapshot() },
  },
  ...overrides,
})

describe('the settlement watch (ENG-534)', () => {
  it('finds the piece by the task pointer, enforces the format, and marks it made', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [carousel()],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    expect(summary).toMatchObject({ making: 1, made: 1, failed: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'made',
      content_output_id: 'out-1',
      format_delivered: 'carousel',
    })
    expect(eventsOfType(db, 'made')).toHaveLength(1)
  })

  it('will not adopt an output from another client’s run, even with a matching pointer', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task()],
      runs: [run({ client_workspace_id: 'someone-else' })],
      contentOutputs: [carousel({ client_workspace_id: 'someone-else' })],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    expect(summary.failed).toBe(1)
    expect(String(db.row('daily_plan_items', 'item-1')?.failure_reason)).toContain(
      FAILURE_REASONS.outputMissing,
    )
  })

  it('stamps the approval FROM the plan row — the owner under silence, the client when they decided', async () => {
    const bySilence = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [carousel()],
    })
    await runSettlementWatch(await buildContext(bySilence))
    expect(bySilence.row('content_outputs', 'out-1')).toMatchObject({
      review_status: 'approved',
      reviewed_by: OWNER,
    })
    expect(eventsOfType(bySilence, 'approved_from_plan')[0].payload).toMatchObject({
      stamped: true,
      decision_kind: 'silence',
      auto_approved: true,
    })

    const byHuman = buildDb({
      plans: [confirmed({ confirmation_kind: 'human', confirmed_by: CLIENT })],
      items: [making({ decision: 'keep', decided_by: CLIENT, auto_approved: false })],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [carousel()],
    })
    await runSettlementWatch(await buildContext(byHuman))
    // The person who actually answered this pick, not the account the routine spends as. Recording
    // the owner would erase the one fact that makes a human confirmation different from silence.
    expect(byHuman.row('content_outputs', 'out-1')).toMatchObject({ reviewed_by: CLIENT })
    expect(eventsOfType(byHuman, 'approved_from_plan')[0].payload).toMatchObject({
      decision_kind: 'human',
      auto_approved: false,
    })
  })

  it('does NOT stamp a regulated client’s piece — that approval belongs to a person', async () => {
    const db = buildDb({
      regulated: true,
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [carousel()],
    })

    await runSettlementWatch(await buildContext(db))

    // The piece is made; it is simply not approved. The publish dispatch then holds it with
    // `compliance_approval_required`, which is what the client is told.
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made' })
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
    expect(eventsOfType(db, 'approved_from_plan')[0].payload).toMatchObject({
      stamped: false,
      skip_reason: 'regulated',
    })
  })

  it('leaves a piece a person REJECTED rejected', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [carousel({ review_status: 'rejected' })],
    })

    await runSettlementWatch(await buildContext(db))

    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'rejected' })
    expect(eventsOfType(db, 'approved_from_plan')[0].payload).toMatchObject({
      stamped: false,
      skip_reason: 'already_decided',
      current_review_status: 'rejected',
    })
  })

  it('FAILS a piece made in the wrong shape, and says what we asked for', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [
        carousel({
          generated_image_urls: ['https://cdn.test/only-one.png'],
          carousel_copy: { slides: [{ position: 1 }], render_metadata: { renderer: 'html_css', qa_snapshot: qaSnapshot({ renderedCount: 1, expectedCount: 1 }) } },
        }),
      ],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    expect(summary).toMatchObject({ failed: 1, mismatched: 1, made: 0 })
    const failure = String(db.row('daily_plan_items', 'item-1')?.failure_reason)
    expect(failure).toContain(FAILURE_REASONS.formatMismatch)
    expect(failure).toContain('a carousel with 7 slides')
    expect(failure).toContain('a single image')
    // Never a quiet substitution: the piece is not approved and nothing is published.
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
    expect(eventsOfType(db, 'format_mismatch')).toHaveLength(1)
    expect(notifications(db).some((row) => row.type === 'system')).toBe(true)
  })

  it('counts rendered slides with the GAPS the ai_reference renderer leaves', async () => {
    // `html_css` writes `urls.filter(Boolean)`; the ai_reference selection RPC writes a
    // position-aligned array with `''` for a slide that did not render. Counting `.length` would
    // score a half-rendered carousel as complete.
    const verdict = checkFormat(
      {
        id: 'out-1',
        generated_image_urls: ['https://cdn.test/a.png', '', ''],
        carousel_copy: { slides: [1, 2, 3] },
        video_url: null,
        review_status: 'draft',
      },
      'carousel',
    )
    expect(verdict.ok).toBe(false)
    expect(verdict.got).toBe('a single image')
  })

  it('refuses a carousel whose QA evidence is missing or blocked, as its own failure', async () => {
    const missing = checkFormat(
      {
        id: 'out-1',
        generated_image_urls: ['a', 'b'],
        carousel_copy: { slides: [1, 2], render_metadata: { renderer: 'html_css' } },
        video_url: null,
        review_status: 'draft',
      },
      'carousel',
    )
    expect(missing).toMatchObject({ ok: false, code: FAILURE_REASONS.carouselQa })

    const short = checkFormat(
      {
        id: 'out-1',
        generated_image_urls: ['a', 'b'],
        carousel_copy: {
          slides: [1, 2, 3],
          render_metadata: { renderer: 'html_css', qa_snapshot: qaSnapshot({ renderedCount: 2, expectedCount: 3 }) },
        },
        video_url: null,
        review_status: 'draft',
      },
      'carousel',
    )
    // "The wrong shape" and "a slide did not render" have different remedies and different codes.
    expect(short).toMatchObject({ ok: false, code: FAILURE_REASONS.carouselQa })
  })

  it('requires exactly two slides for a single card', () => {
    const base = {
      id: 'out-1',
      video_url: null,
      review_status: 'draft',
    }
    expect(
      checkFormat({ ...base, generated_image_urls: ['a', 'b'], carousel_copy: { slides: [1, 2] } }, 'single_card').ok,
    ).toBe(true)
    expect(
      checkFormat({ ...base, generated_image_urls: ['a', 'b', 'c'], carousel_copy: { slides: [1, 2, 3] } }, 'single_card').ok,
    ).toBe(false)
  })

  it('records a failed run with the run’s own last words', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task({ status: 'failed', last_error_message: 'the source could not be verified' })],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    expect(summary.failed).toBe(1)
    const failure = String(db.row('daily_plan_items', 'item-1')?.failure_reason)
    expect(failure).toContain(FAILURE_REASONS.agentFailed)
    expect(failure).toContain('the source could not be verified')
    expect(String(notifications(db)[0]?.message)).toContain('the source could not be verified')
  })

  it('records a cancelled run as cancelled, not as a generic failure', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task({ status: 'cancelled', status_reason: 'stopped by an operator' })],
    })
    await runSettlementWatch(await buildContext(db))
    expect(String(db.row('daily_plan_items', 'item-1')?.failure_reason)).toContain(
      FAILURE_REASONS.agentCancelled,
    )
  })

  it('records a run that finished making nothing — which is what the directive ASKS for', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task({ status_reason: 'a 2-slide single card cannot be made from one source' })],
    })
    await runSettlementWatch(await buildContext(db))
    const failure = String(db.row('daily_plan_items', 'item-1')?.failure_reason)
    expect(failure).toContain(FAILURE_REASONS.outputMissing)
    expect(failure).toContain('single card cannot be made')
  })

  it('NEVER races the agent reconciler: a live run is left alone, however old', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making({ updated_at: new Date(NOW.getTime() - STALE_MAKING_MS - 60_000).toISOString() })],
      agentTasks: [task({ status: 'running' })],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    // `/api/cron/agent-reconcile` is the one thing allowed to decide a durable turn is dead. Two
    // reapers over the same turn is how a run gets failed twice.
    expect(summary).toMatchObject({ waiting: 1, failed: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'making' })
  })

  it('closes a piece stuck in `making` with no run behind it, after 45 minutes and not before', async () => {
    const young = buildDb({
      plans: [confirmed()],
      items: [making({ agent_task_id: null, updated_at: new Date(NOW.getTime() - 10 * 60_000).toISOString() })],
    })
    expect((await runSettlementWatch(await buildContext(young))).waiting).toBe(1)
    expect(young.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'making' })

    const old = buildDb({
      plans: [confirmed()],
      items: [making({ agent_task_id: null, updated_at: new Date(NOW.getTime() - STALE_MAKING_MS - 1).toISOString() })],
    })
    const summary = await runSettlementWatch(await buildContext(old))
    expect(summary).toMatchObject({ stale: 1, failed: 1 })
    expect(String(old.row('daily_plan_items', 'item-1')?.failure_reason)).toContain(
      FAILURE_REASONS.staleMaking,
    )
  })

  it('enforces a CAROUSEL for a clip_reel item that carries an agent task — the recorded fallback', async () => {
    // The invariant: the compositor runs inline and never creates a task, so a `clip_reel` item
    // with one is necessarily the fallback. Nothing extra is stored to know that.
    const db = buildDb({
      plans: [confirmed()],
      items: [making({ format: 'clip_reel' })],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [carousel()],
    })

    await runSettlementWatch(await buildContext(db))

    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'made',
      format: 'clip_reel',
      format_delivered: 'carousel',
    })
  })
})
