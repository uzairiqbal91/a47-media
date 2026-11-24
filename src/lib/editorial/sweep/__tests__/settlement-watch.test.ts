import { describe, expect, it } from 'vitest'

import { FAILURE_REASONS, HELD_REASONS } from '@/lib/editorial/types'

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

  it('settles every making piece from one bulk content_outputs read (ENG-620)', async () => {
    const task2 = '66666666-6666-4666-8666-666666666666'
    const db = buildDb({
      plans: [confirmed()],
      items: [
        making({ id: 'item-1', position: 1, agent_task_id: TASK }),
        making({
          id: 'item-2',
          position: 2,
          headline: 'Second piece',
          agent_task_id: task2,
          slot_at: '2026-09-06T10:00:00.000Z',
        }),
      ],
      agentTasks: [task(), task({ id: task2 })],
      runs: [
        run({ id: 'run-1', metadata: { agent_task_id: TASK } }),
        run({
          id: 'run-2',
          created_at: '2026-09-06T09:15:00.000Z',
          metadata: { agent_task_id: task2 },
        }),
      ],
      contentOutputs: [
        carousel({ id: 'out-1', run_id: 'run-1' }),
        carousel({
          id: 'out-2',
          run_id: 'run-2',
          created_at: '2026-09-06T09:25:00.000Z',
        }),
      ],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    expect(summary).toMatchObject({ making: 2, made: 2, failed: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'made',
      content_output_id: 'out-1',
    })
    expect(db.row('daily_plan_items', 'item-2')).toMatchObject({
      execution_status: 'made',
      content_output_id: 'out-2',
    })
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

  it('stamps the approval FROM the plan row — the owner under silence, the client when they decided — as nobody\'s review', async () => {
    const bySilence = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [carousel()],
    })
    await runSettlementWatch(await buildContext(bySilence))
    // ENG-892 — nobody reviewed the finished piece, so no person is recorded as its reviewer. Who
    // decided the story rides the event.
    expect(bySilence.row('content_outputs', 'out-1')).toMatchObject({
      review_status: 'approved',
      reviewed_by: null,
    })
    expect(eventsOfType(bySilence, 'approved_from_plan')[0].payload).toMatchObject({
      stamped: true,
      decision_kind: 'silence',
      auto_approved: true,
      decided_by: OWNER,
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
    expect(byHuman.row('content_outputs', 'out-1')).toMatchObject({ reviewed_by: null })
    expect(eventsOfType(byHuman, 'approved_from_plan')[0].payload).toMatchObject({
      decision_kind: 'human',
      auto_approved: false,
      decided_by: CLIENT,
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
    expect(failure).toContain('a carousel of five to ten slides, sized by the article')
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

  it('requires exactly two slides for a single card, the second of them the brand end card', () => {
    const base = {
      id: 'out-1',
      video_url: null,
      review_status: 'draft',
    }
    const closer = { position: 2, copy_policy: { archetype_role: 'close_cta' } }
    expect(
      checkFormat({ ...base, generated_image_urls: ['a', 'b'], carousel_copy: { slides: [{ position: 1 }, closer] } }, 'single_card').ok,
    ).toBe(true)
    expect(
      checkFormat({ ...base, generated_image_urls: ['a', 'b', 'c'], carousel_copy: { slides: [1, 2, 3] } }, 'single_card').ok,
    ).toBe(false)
    // ENG-609 — two story slides are the old, wrong shape.
    expect(
      checkFormat({ ...base, generated_image_urls: ['a', 'b'], carousel_copy: { slides: [1, 2] } }, 'single_card').ok,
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


/**
 * ENG-552 item 5 — the right shape, a different length.
 *
 * The slide count was unenforced entirely: a carousel passed on "two or more", so asking for six
 * and getting three was accepted silently, while the failure MESSAGE already quoted the number the
 * check ignored.
 *
 * It is recorded and NOT failed (Andre's call, 2026-09-07). The only mechanism available was
 * `format_mismatch`, which fails the item, and binning a rendered carousel one slide short destroys
 * work that is basically fine.
 */
/**
 * ENG-552 item 5 — the WIRING, asserted end to end.
 *
 * `checkFormat` learning the requested count is worth nothing if settlement never passes it. This
 * test failed against the call site before it was changed, which the unit tests above could not:
 * they call the function directly, so removing the argument at the call site left them all green.
 */
describe('the settlement watch records a slide-count divergence', () => {
  it('records the event and STILL marks the piece made', async () => {
    const db = buildDb({
      plans: [confirmed()],
      // The plan asked for six; the fixture renders seven.
      items: [making({ slide_count: 6 })],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [carousel()],
    })

    await runSettlementWatch(await buildContext(db))

    const divergence = eventsOfType(db, 'slide_count_divergence')
    expect(divergence).toHaveLength(1)
    expect(divergence[0].payload).toMatchObject({ requested: 6, delivered: 7 })

    // The whole point of option B: it is recorded, not punished.
    expect(eventsOfType(db, 'made')).toHaveLength(1)
    expect(eventsOfType(db, 'format_mismatch')).toHaveLength(0)
    // ENG-1024 — the maker re-sizes against the full article, so the card shows what was made.
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ slide_count: 7 })
  })

  it('records nothing when the piece is the length that was asked for', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making({ slide_count: 7 })],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [carousel()],
    })

    await runSettlementWatch(await buildContext(db))

    expect(eventsOfType(db, 'slide_count_divergence')).toHaveLength(0)
    expect(eventsOfType(db, 'made')).toHaveLength(1)
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ slide_count: 7 })
  })
})

describe('ENG-609 — a single card with no brand end card is the wrong shape', () => {
  const singleCard = (lastRole: string | undefined) => carousel({
    generated_image_urls: ['https://cdn.test/slide-1.png', 'https://cdn.test/slide-2.png'],
    carousel_copy: {
      slides: [
        { position: 1, copy_policy: { archetype_role: 'cover' } },
        { position: 2, ...(lastRole ? { copy_policy: { archetype_role: lastRole } } : {}) },
      ],
      render_metadata: {
        renderer: 'html_css',
        qa_snapshot: qaSnapshot({ renderedCount: 2, expectedCount: 2 }),
      },
    },
  })

  it('FAILS two story slides as a format mismatch, and says what slide 2 was', async () => {
    // Every single card made before ENG-609 had this shape: cover + a story "takeaway" slide.
    const db = buildDb({
      plans: [confirmed()],
      items: [making({ format: 'single_card', slide_count: 2 })],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [singleCard('text_editorial')],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    expect(summary).toMatchObject({ failed: 1, mismatched: 1, made: 0 })
    const failure = String(db.row('daily_plan_items', 'item-1')?.failure_reason)
    expect(failure).toContain('a single card (the card, then the brand end card — 2 slides)')
    expect(failure).toContain('2 slides with no brand end card (slide 2 is text editorial)')
    expect(eventsOfType(db, 'format_mismatch')).toHaveLength(1)
    expect(eventsOfType(db, 'made')).toHaveLength(0)
    // Never a quiet substitution: the piece is not approved and nothing is published.
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
  })

  it('marks the piece made when the second slide IS the brand end card', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making({ format: 'single_card', slide_count: 2 })],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [singleCard('close_cta')],
    })

    await runSettlementWatch(await buildContext(db))

    expect(eventsOfType(db, 'format_mismatch')).toHaveLength(0)
    expect(eventsOfType(db, 'made')).toHaveLength(1)
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ format_delivered: 'single_card' })
  })

  it('checkFormat reads the DELIVERED role; a slide with no policy at all is unclassified', () => {
    const base = { id: 'out-1', video_url: null, review_status: 'draft' }
    expect(checkFormat({
      ...base,
      generated_image_urls: ['a', 'b'],
      carousel_copy: { slides: [{ position: 1 }, { position: 2, copy_policy: { archetype_role: 'close_cta' } }] },
    }, 'single_card')).toMatchObject({ ok: true })
    expect(checkFormat({
      ...base,
      generated_image_urls: ['a', 'b'],
      carousel_copy: { slides: [1, 2] },
    }, 'single_card')).toMatchObject({
      ok: false,
      got: '2 slides with no brand end card (slide 2 is unclassified)',
      code: FAILURE_REASONS.formatMismatch,
    })
    // A carousel is never asked for an end card, so it never fails for the lack of one.
    expect(checkFormat({
      ...base,
      generated_image_urls: ['a', 'b', 'c'],
      carousel_copy: { slides: [1, 2, 3], render_metadata: { renderer: 'html_css', qa_snapshot: qaSnapshot({ renderedCount: 3, expectedCount: 3 }) } },
    }, 'carousel')).toMatchObject({ ok: true })
  })
})

describe('checkFormat — the requested slide count', () => {
  const carousel = (images: number) => ({
    id: 'co-1',
    generated_image_urls: Array.from({ length: images }, (_, i) => `https://img/${i}.png`),
    carousel_copy: { slides: Array.from({ length: images }, () => ({ text: 'x' })) },
    video_url: null,
  }) as never

  it('reports a shortfall WITHOUT failing the piece', () => {
    const verdict = checkFormat(carousel(3), 'carousel', 6)

    expect(verdict.ok).toBe(true)
    expect(verdict.slideCountDivergence).toEqual({ requested: 6, delivered: 3 })
  })

  it('reports an OVERSHOOT too — the plan is the request either way', () => {
    const verdict = checkFormat(carousel(8), 'carousel', 6)

    expect(verdict.ok).toBe(true)
    expect(verdict.slideCountDivergence).toEqual({ requested: 6, delivered: 8 })
  })

  it('says nothing when the count matched', () => {
    const verdict = checkFormat(carousel(6), 'carousel', 6)

    expect(verdict.ok).toBe(true)
    expect(verdict.slideCountDivergence).toBeUndefined()
  })

  it('still FAILS a carousel that is not a carousel at all', () => {
    // The divergence is additive. A one-image "carousel" is the wrong shape, and that stays fatal.
    const verdict = checkFormat(carousel(1), 'carousel', 6)

    expect(verdict.ok).toBe(false)
    expect(verdict.slideCountDivergence).toBeUndefined()
  })

  it('does not report a divergence for a single_card', () => {
    // Two by definition, and already enforced exactly. A "divergence" there would be the mismatch
    // this is not about.
    const withCloser = {
      id: 'co-1',
      generated_image_urls: ['https://img/0.png', 'https://img/1.png'],
      carousel_copy: { slides: [{ text: 'x' }, { position: 2, copy_policy: { archetype_role: 'close_cta' } }] },
      video_url: null,
    } as never
    const verdict = checkFormat(withCloser, 'single_card', 6)

    expect(verdict.ok).toBe(true)
    expect(verdict.slideCountDivergence).toBeUndefined()
  })

  it('is unchanged when no count is supplied', () => {
    expect(checkFormat(carousel(3), 'carousel').slideCountDivergence).toBeUndefined()
  })
})

/**
 * ENG-615 — when a carousel is short because a slide DID NOT render, the failure names the slide and
 * the cause from the render variant, instead of the count-only "no rendered images".
 *
 * Measured on prod 2026-09-11 (THR): a single card's second slide was refused by the image model's
 * safety filter; slide 1 rendered. The client's card read "2 written slides but no rendered images"
 * — false, and it named neither the slide nor the reason.
 */
describe('ENG-615 — a short carousel names the slide that did not render', () => {
  // A single card that finished with one rendered image and one refused slide.
  const shortSingleCard = () =>
    carousel({
      generated_image_urls: ['https://cdn.test/slide-1.png'],
      carousel_copy: {
        slides: [{ position: 1 }, { position: 2, copy_policy: { archetype_role: 'close_cta' } }],
        render_metadata: { renderer: 'ai_reference' },
      },
    })

  const refusedVariant = (overrides: Record<string, unknown> = {}) => ({
    id: 'variant-1',
    content_output_id: 'out-1',
    is_selected: true,
    created_at: '2026-09-06T09:25:00.000Z',
    method: 'ai_reference',
    qa_snapshot: {
      renderedCount: 1,
      expectedCount: 2,
      slides: [
        { position: 1, status: 'needs_review' },
        { position: 2, status: 'failed', reason_codes: ['ai_reference_render_failed', 'image_model_refused'] },
      ],
    },
    ...overrides,
  })

  it('replaces "no rendered images" with the refused slide, and still fails as a mismatch', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making({ format: 'single_card', slide_count: 2 })],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [shortSingleCard()],
      renderVariants: [refusedVariant()],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    // The outcome is unchanged — it is still a mismatch that fails the piece and is never published.
    expect(summary).toMatchObject({ failed: 1, mismatched: 1, made: 0 })
    const failure = String(db.row('daily_plan_items', 'item-1')?.failure_reason)
    expect(failure).toContain('1 of 2 slides rendered')
    expect(failure).toContain('slide 2 was refused by the image model’s safety filter')
    expect(failure).not.toContain('no rendered images')
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
  })

  it('reads the SELECTED variant, not merely the newest', async () => {
    // A newer, unselected failed variant names slide 2; the selected one names slide 3. The message
    // must come from the shipped variant — regenerate overwrites content_outputs without a new row.
    const db = buildDb({
      plans: [confirmed()],
      items: [making({ format: 'single_card', slide_count: 2 })],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [shortSingleCard()],
      renderVariants: [
        refusedVariant({ id: 'selected', is_selected: true, created_at: '2026-09-06T09:20:00.000Z',
          qa_snapshot: { renderedCount: 1, expectedCount: 2, slides: [
            { position: 3, status: 'failed', reason_codes: ['ai_reference_render_failed', 'image_model_refused'] },
          ] } }),
        refusedVariant({ id: 'newer', is_selected: false, created_at: '2026-09-06T09:30:00.000Z' }),
      ],
    })

    await runSettlementWatch(await buildContext(db))
    const failure = String(db.row('daily_plan_items', 'item-1')?.failure_reason)
    expect(failure).toContain('slide 3 was refused')
    expect(failure).not.toContain('slide 2')
  })

  it('keeps the count-based message when there is no render variant to explain it', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making({ format: 'single_card', slide_count: 2 })],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [shortSingleCard()],
      // no renderVariants
    })

    await runSettlementWatch(await buildContext(db))
    const failure = String(db.row('daily_plan_items', 'item-1')?.failure_reason)
    expect(failure).toContain('a single image')
  })
})

describe('ENG-991 — nothing new in the window holds the pick instead of failing it', () => {
  it('holds a pick whose run found nothing new, with the plain reason, an event and a notification', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task({ output: { runtime: 'workflow', assistantMessageCount: 1, nothingNew: true } })],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    expect(summary).toMatchObject({ making: 1, held: 1, failed: 0, made: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.nothingNew,
    })
    expect(eventsOfType(db, 'held')[0].payload).toMatchObject({ held_reason: 'nothing_new' })
    expect(eventsOfType(db, 'execution_failed')).toHaveLength(0)
    const note = notifications(db)[0]
    expect(note?.type).toBe('morning_card_held')
    expect(String(note?.message)).toContain('no piece was made rather than use older news')
  })

  it('ENG-2185: a nothing-new run that also records its reason is still held, never failed', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task({ output: { runtime: 'workflow', assistantMessageCount: 1, nothingNew: true, stopReason: 'Nothing new today, so I made no piece.' } })],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    expect(summary).toMatchObject({ making: 1, held: 1, failed: 0, made: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.nothingNew,
    })
  })

  it('still fails a run that made nothing for any other reason', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task({ output: { runtime: 'workflow', assistantMessageCount: 1 } })],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    expect(summary).toMatchObject({ failed: 1, held: 0 })
    expect(String(db.row('daily_plan_items', 'item-1')?.failure_reason)).toContain(FAILURE_REASONS.outputMissing)
  })

  it('ENG-1580 — a run that stopped on purpose fails with its own reason, not the generic sentence', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task({ output: { runtime: 'workflow', assistantMessageCount: 1, stopReason: 'The source is about a homestay cleaning bill, not a fine, so I made nothing.' } })],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    expect(summary).toMatchObject({ failed: 1 })
    const reason = String(db.row('daily_plan_items', 'item-1')?.failure_reason)
    expect(reason).toBe(`${FAILURE_REASONS.outputMissing}: The source is about a homestay cleaning bill, not a fine, so I made nothing.`)
  })

  it('never holds over a piece the run did make', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making()],
      agentTasks: [task({ output: { nothingNew: true } })],
      runs: [run()],
      contentOutputs: [carousel()],
    })

    await runSettlementWatch(await buildContext(db))

    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({ execution_status: 'made' })
  })
})

describe('ENG-1862 — a story whose approval was taken back while it was made', () => {
  it('is held for a person as soon as it is made, never approved by the plan', async () => {
    const db = buildDb({
      plans: [confirmed()],
      items: [making({ approval_taken_back_at: '2026-09-06T09:25:00.000Z', approval_taken_back_by: CLIENT })],
      agentTasks: [task()],
      runs: [run()],
      contentOutputs: [carousel({ review_status: 'draft' })],
    })

    const summary = await runSettlementWatch(await buildContext(db))

    expect(summary).toMatchObject({ making: 1, made: 0 })
    expect(db.row('daily_plan_items', 'item-1')).toMatchObject({
      execution_status: 'held',
      held_reason: HELD_REASONS.approvalTakenBack,
      content_output_id: 'out-1',
    })
    // Surfaced for review, not approved behind the person's back.
    expect(db.row('content_outputs', 'out-1')).toMatchObject({ review_status: 'pending_review' })
    expect(eventsOfType(db, 'approved_from_plan')).toEqual([
      expect.objectContaining({ payload: expect.objectContaining({ skip_reason: 'approval_taken_back' }) }),
    ])
    expect(notifications(db)).toHaveLength(0)
  })
})
