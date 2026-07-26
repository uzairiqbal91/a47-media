/**
 * ENG-179 U2/U3/U6 — the graphics-queue worker.
 *
 * The claim is the single most important line in this feature: two ticks rendering one run is a
 * double image spend on every overlapping minute. So the LOSING claim is tested first and hardest —
 * a claim that always succeeds passes every happy-path test in this file and double-charges in
 * production.
 *
 * The fake client is a real little database (`graphics-queue-db.ts`), not a chain of canned return
 * values, precisely so the compare-and-set is exercised rather than assumed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const renderMock = vi.fn()
vi.mock('@/lib/content/infographic-image', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/content/infographic-image')>()
  return { ...actual, generateInfographicImage: (...args: unknown[]) => renderMock(...args) }
})
// The compliance re-check is a real module with its own DB reads; the worker only needs to be
// observed calling it, and its own suite covers what it does.
const onContentEditedMock = vi.fn(async () => ({ voided: false, reason: 'no_piece' }))
vi.mock('@/lib/compliance/gate', () => ({ onContentEdited: (...a: unknown[]) => onContentEditedMock(...(a as [])) }))

import {
  drainGraphicsQueue,
  requeueGraphicRun,
  resolveStrandedGraphicRun,
  MAX_GRAPHIC_ATTEMPTS,
  MAX_GRAPHICS_PER_TICK,
} from '@/lib/content/graphics-queue'
import { RUN_STATUS_AWAITING_IMAGE, RUN_STATUS_RENDERING } from '@/lib/content/graphics-queue-status'
// The module mock above spreads the real module, so this is the SAME class the worker catches —
// an `instanceof` check against a separately-declared lookalike would pass here and fail in prod.
import { InfographicTooLargeError } from '@/lib/content/infographic-image'
import { emptyDb, makeClient, type FakeDb } from './graphics-queue-db'

const RUN_A = 'run-aaaa'
const WORKSPACE = 'ws-1'
const CONVERSATION = 'conv-1'

function seed(opts: { runs?: number; conversationId?: string | null; status?: string; attempts?: number } = {}): FakeDb {
  const db = emptyDb()
  const count = opts.runs ?? 1
  // The conversation the runs point at, anchored to the same workspace. The worker re-checks this
  // pairing before posting a failure notice, because `runs.conversation_id` — unlike
  // `client_workspace_id` — is not covered by the re-anchor trigger and so is client-writable.
  db.agent_conversations.push({ id: CONVERSATION, workspace_id: WORKSPACE })
  for (let i = 0; i < count; i++) {
    const id = count === 1 ? RUN_A : `run-${i}`
    db.runs.push({
      id,
      status: opts.status ?? RUN_STATUS_AWAITING_IMAGE,
      created_at: `2026-07-26T10:0${i}:00.000Z`,
      metadata: opts.attempts ? { graphics_queue: { attempts: opts.attempts } } : {},
      client_workspace_id: WORKSPACE,
      automation_id: null,
      conversation_id: opts.conversationId === undefined ? CONVERSATION : opts.conversationId,
      news_id: 'news-1',
      news: { id: 'news-1', title: 'Port fees', summary: 'A summary.' },
    })
    db.artifacts.push({
      id: `artifact-${i}`,
      run_id: id,
      artifact_type: 'storyboard',
      created_at: '2026-07-26T09:00:00.000Z',
      content: { graphic_structure: { slides_or_sections: [{ headline: 'Fees jump 40%' }] } },
    })
    db.content_outputs.push({
      id: `output-${i}`,
      run_id: id,
      is_current: true,
      content: 'INFOGRAPHIC_FORMAT',
      infographic_image: { news_id: 'news-1', artifact_id: `artifact-${i}`, caption: 'A caption', status: 'pending', attempts: 0 },
    })
  }
  return db
}

const OK_RENDER = {
  ok: true as const,
  imageUrl: 'https://cdn.example/run/v1.png',
  storagePath: `${RUN_A}/v1.png`,
  model: 'gpt-image-2',
  refTier: 'uploaded' as const,
  promptUsed: 'prompt',
  mimeType: 'image/png' as const,
}

beforeEach(() => {
  renderMock.mockReset()
  onContentEditedMock.mockClear()
})

describe('the claim (KTD2) — the line that stops a double render', () => {
  it('AE4 — two overlapping ticks over one pending run produce exactly ONE render', async () => {
    const db = seed()
    const client = makeClient(db)

    // A render that does not resolve until both ticks have had their chance to claim. Without the
    // pause the first tick would finish before the second even read the queue, and the race this
    // test exists for would never occur.
    let release: () => void = () => {}
    const rendering = new Promise<void>((r) => (release = r))
    renderMock.mockImplementation(async () => {
      await rendering
      return OK_RENDER
    })

    const both = Promise.all([drainGraphicsQueue(client), drainGraphicsQueue(client)])
    await Promise.resolve()
    release()
    const [first, second] = await both

    expect(renderMock).toHaveBeenCalledTimes(1)
    expect(first.claimed + second.claimed).toBe(1)
    expect(first.skipped + second.skipped).toBe(1)
    expect(first.rendered + second.rendered).toBe(1)
  })

  it('a run whose status already moved is SKIPPED — no render, no spend', async () => {
    const db = seed()
    const client = makeClient(db)
    renderMock.mockResolvedValue(OK_RENDER)

    // The queue read hands back a snapshot; by the time the claim runs, another worker has it.
    const original = client.from.bind(client)
    let firstQueueRead = true
    client.from = (table: string) => {
      const q = original(table)
      if (table === 'runs' && firstQueueRead) {
        firstQueueRead = false
        const q2 = q as unknown as { then: unknown }
        const realThen = (q2.then as Function).bind(q)
        ;(q2 as { then: unknown }).then = (onOk: Function, onErr: Function) =>
          realThen((res: { data: unknown }) => {
            // …and the row moves out from under us between the read and the claim.
            db.runs[0].status = RUN_STATUS_RENDERING
            return onOk(res)
          }, onErr)
      }
      return q
    }

    const result = await drainGraphicsQueue(client)

    expect(renderMock).not.toHaveBeenCalled()
    expect(result.claimed).toBe(0)
    expect(result.skipped).toBe(1)
  })
})

describe('rendering and attaching', () => {
  it('AE3 — a pending run renders, the image attaches, and the run completes', async () => {
    const db = seed()
    renderMock.mockResolvedValue(OK_RENDER)

    const result = await drainGraphicsQueue(makeClient(db))

    expect(result.rendered).toBe(1)
    const graphic = db.content_outputs[0].infographic_image as Record<string, unknown>
    expect(graphic.image_url).toBe(OK_RENDER.imageUrl)
    expect(graphic.status).toBe('completed')
    expect(db.runs[0].status).toBe('completed')
    expect(db.runs[0].completed_at).toBeTruthy()
  })

  it('PRESERVES the caption the copy pass wrote minutes earlier', async () => {
    const db = seed()
    renderMock.mockResolvedValue(OK_RENDER)
    await drainGraphicsQueue(makeClient(db))
    expect((db.content_outputs[0].infographic_image as Record<string, unknown>).caption).toBe('A caption')
  })

  it('PRESERVES a disclaimer the compliance gate injected WHILE the picture was rendering', async () => {
    // ENG-185. `attachRenderedInfographic` rebuilds the column from a snapshot read BEFORE the
    // render — which takes minutes — and explicitly re-writes `caption: existing?.caption`. Since
    // ENG-179 lands the row before the image, "submit for approval while the picture is still
    // queued" is the ordinary case, so the gate's injected disclaimer sat squarely in that window
    // and was silently reverted here. Fail-closed downstream (the approval is voided anyway), but
    // the operator got no reason and the gate's work was thrown away.
    const db = seed()
    const DISCLOSED = 'A caption\n\nCapital at risk.'
    renderMock.mockImplementation(async () => {
      // The gate writes the same column mid-render, exactly as `persistScanContent` does.
      const row = db.content_outputs[0]
      row.infographic_image = {
        ...(row.infographic_image as Record<string, unknown>),
        caption: DISCLOSED,
        __compliance_disclaimer: { kind: 'compliance_disclaimer', items: [{ ruleId: 'd1', text: 'Capital at risk.' }] },
      }
      return OK_RENDER
    })

    await drainGraphicsQueue(makeClient(db))

    const graphic = db.content_outputs[0].infographic_image as Record<string, unknown>
    expect(graphic.caption).toBe(DISCLOSED)
    expect(graphic.__compliance_disclaimer).toBeDefined()
    // …and the render still landed.
    expect(graphic.image_url).toBe(OK_RENDER.imageUrl)
  })

  it('re-checks compliance after attaching, because the picture changes the hashed artifact', async () => {
    const db = seed()
    renderMock.mockResolvedValue(OK_RENDER)
    await drainGraphicsQueue(makeClient(db))
    expect(onContentEditedMock).toHaveBeenCalledTimes(1)
  })

  it('an empty queue returns promptly and touches nothing', async () => {
    const db = emptyDb()
    const result = await drainGraphicsQueue(makeClient(db))
    expect(result).toEqual({ claimed: 0, rendered: 0, requeued: 0, failed: 0, skipped: 0, unresolved: 0 })
    expect(renderMock).not.toHaveBeenCalled()
  })

  /**
   * The render SUCCEEDED and the completion write was lost.
   *
   * This is the state the completion write was moved out of the render's try for. Inside it, the
   * rejecting write was caught by the render's own catch, read as a failed RENDER, and the graphic
   * went back on the queue with its picture already attached — a second paid render of one piece,
   * which is the exact double-spend the CAS claim exists to prevent, arriving through the error
   * handler. The row must instead stay at `rendering` for the sweep to reconcile.
   */
  it('does NOT re-render a graphic whose picture landed but whose completion write was lost', async () => {
    const db = seed()
    renderMock.mockResolvedValue(OK_RENDER)
    db.failWrites = (table, payload) =>
      table === 'runs' && payload.status === 'completed' ? 'connection reset' : null

    const first = await drainGraphicsQueue(makeClient(db))

    expect(renderMock).toHaveBeenCalledTimes(1)
    expect(first.unresolved).toBe(1)
    expect(first.rendered).toBe(0)
    // Not requeued — a requeue is what would buy the second image.
    expect(first.requeued).toBe(0)
    expect(db.runs[0].status).toBe(RUN_STATUS_RENDERING)
    // The picture is attached and must not be thrown away.
    expect((db.content_outputs[0].infographic_image as Record<string, unknown>).image_url).toBe(OK_RENDER.imageUrl)

    // A later tick cannot pick it up either: it is no longer `awaiting_image`.
    const second = await drainGraphicsQueue(makeClient(db))
    expect(renderMock).toHaveBeenCalledTimes(1)
    expect(second.claimed).toBe(0)
  })

  /**
   * The non-terminal requeue is CAS-confirmed for the same reason the terminal write is: counting a
   * write that did not land makes the card say "queued" for something no tick can claim.
   */
  it('does not report a requeue whose write was lost, and leaves the card alone', async () => {
    const db = seed()
    renderMock.mockRejectedValue(new Error('provider 502'))
    db.failWrites = (table, payload) =>
      table === 'runs' && payload.status === RUN_STATUS_AWAITING_IMAGE ? 'connection reset' : null

    const result = await drainGraphicsQueue(makeClient(db))

    expect(result.requeued).toBe(0)
    expect(result.unresolved).toBe(1)
    // The row never left `rendering`, so the card must not claim otherwise — both stay consistent
    // for the stranded-render sweep to reconcile.
    expect(db.runs[0].status).toBe(RUN_STATUS_RENDERING)
    expect((db.content_outputs[0].infographic_image as Record<string, unknown>).status).not.toBe('pending')
  })

  it('the sweep then reconciles that run to completed, not failed', async () => {
    const db = seed()
    renderMock.mockResolvedValue(OK_RENDER)
    db.failWrites = (table, payload) =>
      table === 'runs' && payload.status === 'completed' ? 'connection reset' : null
    await drainGraphicsQueue(makeClient(db))
    db.failWrites = undefined

    const outcome = await resolveStrandedGraphicRun(
      makeClient(db),
      db.runs[0] as { id: string; metadata: unknown },
      'the worker was killed mid-render',
    )

    expect(outcome).toBe('completed')
    expect(db.runs[0].status).toBe('completed')
    expect((db.content_outputs[0].infographic_image as Record<string, unknown>).status).toBe('completed')
  })

  it('claims only up to the per-tick bound and leaves the rest pending', async () => {
    const db = seed({ runs: 3 })
    renderMock.mockResolvedValue(OK_RENDER)

    const result = await drainGraphicsQueue(makeClient(db))

    expect(result.claimed).toBe(MAX_GRAPHICS_PER_TICK)
    const stillPending = db.runs.filter((r) => r.status === RUN_STATUS_AWAITING_IMAGE)
    expect(stillPending).toHaveLength(3 - MAX_GRAPHICS_PER_TICK)
  })
})

describe('failure, retry budget and notification', () => {
  it('a failed attempt returns the run to awaiting_image with its attempt count incremented', async () => {
    const db = seed()
    renderMock.mockRejectedValue(new Error('provider 503'))

    const result = await drainGraphicsQueue(makeClient(db))

    expect(result.requeued).toBe(1)
    expect(db.runs[0].status).toBe(RUN_STATUS_AWAITING_IMAGE)
    expect((db.runs[0].metadata as any).graphics_queue.attempts).toBe(1)
    expect(db.agent_messages).toHaveLength(0)
  })

  /**
   * ENG-184: every writer that puts a run back into `awaiting_image` must RE-STAMP `queued_at`, because
   * that stamp is the only clock the stranded-queue sweep will measure. Without it the sweep has nothing
   * to date the row by, and the row waits forever — the strand this whole feature exists to end.
   */
  it('re-stamps queued_at when a failed attempt goes back on the queue', async () => {
    const db = seed()
    renderMock.mockRejectedValue(new Error('provider 503'))

    await drainGraphicsQueue(makeClient(db))

    const stamp = (db.runs[0].metadata as any).graphics_queue.queued_at
    expect(typeof stamp).toBe('string')
    expect(Number.isFinite(Date.parse(stamp))).toBe(true)
    // The claim's clock does NOT survive the trip back to the queue: leaving it would let the
    // stranded-RENDER sweep measure a row that is no longer rendering.
    expect((db.runs[0].metadata as any).graphics_queue.rendering_started_at).toBeUndefined()
  })

  /**
   * ENG-184: `last_claim_at` is the reaper's ONLY evidence that the queue is being served, and it is
   * the one key here that must survive every transition.
   *
   * `rendering_started_at` cannot do this job: every write that ends a render rebuilds `graphics_queue`
   * from its whitelist and erases it, so a probe reading it asks "is something rendering in this exact
   * instant" — which a drain that is alive but between renders answers NO, and a render that fails fast
   * never registers at all. The reaper would then declare a healthy backlog stranded.
   */
  it('stamps a claim receipt that SURVIVES the render outcome', async () => {
    const before = Date.now()

    // (a) a successful render, which completes the run
    const okDb = seed()
    renderMock.mockResolvedValue(OK_RENDER)
    await drainGraphicsQueue(makeClient(okDb))
    const afterSuccess = (okDb.runs[0].metadata as any).graphics_queue.last_claim_at
    expect(okDb.runs[0].status).toBe('completed')
    expect(typeof afterSuccess).toBe('string')
    expect(Date.parse(afterSuccess)).toBeGreaterThanOrEqual(before)

    // (b) a fast failure that goes back on the queue — the case that left no trace at all
    const requeueDb = seed()
    renderMock.mockRejectedValue(new Error('Storyboard not found'))
    await drainGraphicsQueue(makeClient(requeueDb))
    expect(requeueDb.runs[0].status).toBe(RUN_STATUS_AWAITING_IMAGE)
    expect(typeof (requeueDb.runs[0].metadata as any).graphics_queue.last_claim_at).toBe('string')

    // (c) a terminal failure, which rebuilds the whole object
    const failDb = seed({ attempts: MAX_GRAPHIC_ATTEMPTS - 1 })
    renderMock.mockRejectedValue(new Error('provider 503'))
    await drainGraphicsQueue(makeClient(failDb))
    expect(failDb.runs[0].status).toBe('failed')
    expect(typeof (failDb.runs[0].metadata as any).graphics_queue.last_claim_at).toBe('string')
  })

  /** An operator Retry must not erase the receipt either — it goes through the same writer. */
  it('keeps the claim receipt across an operator retry', async () => {
    const db = seed({ status: 'failed', attempts: MAX_GRAPHIC_ATTEMPTS })
    ;(db.runs[0].metadata as any).graphics_queue.last_claim_at = '2026-07-26T10:00:00.000Z'

    await requeueGraphicRun(makeClient(db), RUN_A)

    expect((db.runs[0].metadata as any).graphics_queue.last_claim_at).toBe('2026-07-26T10:00:00.000Z')
  })

  it('AE5 — attempts exhausted fails the run with its reason, and posts ONE message to the originating conversation', async () => {
    const db = seed({ attempts: MAX_GRAPHIC_ATTEMPTS - 1 })
    renderMock.mockRejectedValue(new Error('provider 503'))

    const result = await drainGraphicsQueue(makeClient(db))

    expect(result.failed).toBe(1)
    expect(db.runs[0].status).toBe('failed')
    expect(String(db.runs[0].skip_reason)).toContain('provider 503')
    expect((db.content_outputs[0].infographic_image as any).status).toBe('failed')
    expect((db.content_outputs[0].infographic_image as any).error).toContain('provider 503')

    expect(db.agent_messages).toHaveLength(1)
    expect(db.agent_messages[0].conversation_id).toBe(CONVERSATION)
    expect(db.agent_messages[0].workspace_id).toBe(WORKSPACE)
    expect(String(db.agent_messages[0].content)).toContain('provider 503')
  })

  /**
   * ENG-179 made "approved, THEN the artwork appears" reachable for the first time: before it, the
   * row did not exist until the image did, so nobody could approve a graphic that had no picture.
   * The feed offers Approve on a `draft` graphic with no gate on its render state.
   *
   * `onContentEdited` covers the regulated track only — with no `compliance_pieces` row it is a
   * documented no-op — so on the majority, non-regulated path the publish gate
   * (`content_outputs.review_status`) has to be re-drafted here, exactly as `edit-text/route.ts`
   * already does for the identical gap.
   */
  it('voids a non-regulated approval when the picture lands, or an unapproved artwork ships as approved', async () => {
    const db = seed()
    db.content_outputs[0].review_status = 'approved'
    renderMock.mockResolvedValue(OK_RENDER)

    await drainGraphicsQueue(makeClient(db))

    expect(db.content_outputs[0].review_status).toBe('draft')
    expect((db.content_outputs[0].infographic_image as any).image_url).toBe(OK_RENDER.imageUrl)
  })

  /**
   * The approval that matters is the one granted DURING the render.
   *
   * A render takes minutes and the card is approvable throughout, so the likeliest sequence is:
   * worker starts (row reads `draft`) → operator approves → picture lands. A void decided from the
   * row as it was read at the start would skip exactly this case — the only one where an approval
   * ends up covering artwork the approver never saw. The void is therefore a conditional write whose
   * predicate the database evaluates against the row as it is at that moment.
   */
  it('voids an approval granted WHILE the render was running, not just one seen at the start', async () => {
    const db = seed()
    db.content_outputs[0].review_status = 'draft'
    renderMock.mockImplementation(async () => {
      // The operator approves mid-render, after the worker has already read this row once.
      db.content_outputs[0].review_status = 'approved'
      return OK_RENDER
    })

    await drainGraphicsQueue(makeClient(db))

    expect(db.content_outputs[0].review_status).toBe('draft')
  })

  /**
   * The deliberate ASYMMETRY between the two void sites, pinned so it is not "tidied" back.
   *
   * The attach path voids, because the picture is changing under an approval. Reconciliation must
   * NOT: it runs up to 30 minutes after the artwork became visible, so the approval it would discard
   * was most likely given by an operator looking at the finished graphic. Re-adding a void there
   * reverts a decision made ABOUT the current artwork — the very thing the void exists to prevent,
   * inverted.
   */
  it('the sweep does NOT void an approval given against artwork that already landed', async () => {
    const db = seed({ status: RUN_STATUS_RENDERING })
    db.content_outputs[0].infographic_image = {
      ...(db.content_outputs[0].infographic_image as Record<string, unknown>),
      image_url: 'https://cdn.example/run/v1.png',
      status: 'rendering',
    }
    // The operator saw the finished picture and approved it while the run sat stranded.
    db.content_outputs[0].review_status = 'approved'

    const outcome = await resolveStrandedGraphicRun(
      makeClient(db),
      db.runs[0] as { id: string; metadata: unknown },
      'the worker was killed mid-render',
    )

    expect(outcome).toBe('completed')
    expect(db.content_outputs[0].review_status).toBe('approved')
  })

  /**
   * The SECOND half of the bracket, pinned separately — and it needs its own test precisely because
   * the first half hides it.
   *
   * Both voids run after the render returns, so the "approved mid-render" case above is caught by
   * the PRE-attach call and says nothing about the post-attach one: deleting the latter left that
   * test green. The window only this call covers is narrower — an approval landing between the void
   * and the attach write — so it is provoked here by flipping the row as the attach lands. Without a
   * test naming it, the second call reads as a redundant duplicate and gets deleted as cleanup.
   */
  it('voids an approval that lands between the void and the attach write', async () => {
    const db = seed()
    db.content_outputs[0].review_status = 'draft'
    renderMock.mockResolvedValue(OK_RENDER)

    const client = makeClient(db)
    const original = client.from.bind(client)
    client.from = (table: string) => {
      const q = original(table)
      if (table === 'content_outputs') {
        const asUpdate = q as unknown as { update: (p: Record<string, unknown>) => unknown }
        const realUpdate = asUpdate.update.bind(q)
        asUpdate.update = (payload: Record<string, unknown>) => {
          // The operator approves in the instant the picture is being attached — after the first
          // void has already looked and found nothing to do.
          if ('infographic_image' in payload) db.content_outputs[0].review_status = 'approved'
          return realUpdate(payload)
        }
      }
      return q
    }

    await drainGraphicsQueue(client)

    expect(db.content_outputs[0].review_status).toBe('draft')
  })

  /**
   * The FIRST half of the bracket, and the only case it uniquely covers: the worker dies after the
   * picture is attached and never reaches the second void.
   *
   * Without the pre-attach call the row is left `approved` against artwork the approver never saw,
   * and `blockedByApprovalGate` reads that straight through — the stranded-render sweep will later
   * reconcile the run to `completed`, so nothing else ever revisits it. Deleting the first void
   * leaves every other test green, which is exactly why this one exists.
   */
  it('has already voided the approval if the worker dies after attaching the picture', async () => {
    const db = seed()
    db.content_outputs[0].review_status = 'approved'
    renderMock.mockResolvedValue(OK_RENDER)

    const client = makeClient(db)
    const original = client.from.bind(client)
    // One-shot: the kill happens once, at the attach. The drain loop's error path then writes the
    // card too, and a second throw would escape `drainGraphicsQueue` instead of simulating anything.
    let killed = false
    client.from = (table: string) => {
      const q = original(table)
      if (table === 'content_outputs') {
        const asUpdate = q as unknown as { update: (p: Record<string, unknown>) => unknown }
        const realUpdate = asUpdate.update.bind(q)
        asUpdate.update = (payload: Record<string, unknown>) => {
          const isAttach = 'infographic_image' in payload && 'image_url' in (payload.infographic_image as object)
          if (isAttach && !killed) {
            killed = true
            // The write LANDS (applied straight to the row, since the builder only executes when
            // awaited)…
            Object.assign(db.content_outputs[0], payload)
            // …and the function is killed before the next statement runs.
            throw new Error('function killed after attach')
          }
          return realUpdate(payload)
        }
      }
      return q
    }

    await drainGraphicsQueue(client)

    expect((db.content_outputs[0].infographic_image as Record<string, unknown>).image_url).toBe(OK_RENDER.imageUrl)
    expect(db.content_outputs[0].review_status).toBe('draft')
  })

  it('leaves a still-draft graphic alone — there is no approval to void', async () => {
    const db = seed()
    db.content_outputs[0].review_status = 'draft'
    renderMock.mockResolvedValue(OK_RENDER)

    await drainGraphicsQueue(makeClient(db))

    expect(db.content_outputs[0].review_status).toBe('draft')
  })

  it('does not re-draft an ALREADY PUBLISHED piece — that would misreport what is live', async () => {
    const db = seed()
    db.content_outputs[0].review_status = 'published'
    renderMock.mockResolvedValue(OK_RENDER)

    await drainGraphicsQueue(makeClient(db))

    expect(db.content_outputs[0].review_status).toBe('published')
  })

  it('a moderation refusal is terminal on the FIRST attempt — retrying cannot change a verdict', async () => {
    const db = seed()
    renderMock.mockResolvedValue({ ok: false, kind: 'moderation', message: 'declined on content-safety grounds' })

    const result = await drainGraphicsQueue(makeClient(db))

    expect(result.failed).toBe(1)
    expect(result.requeued).toBe(0)
    expect(db.runs[0].status).toBe('failed')
  })

  /**
   * MEASURED on production 2026-07-26, minutes after ENG-179 shipped: an oversized graphic burned
   * all three attempts — three paid image generations bought to learn what attempt one already knew.
   * Same prompt, same model, same bytes; the store was always going to refuse it.
   */
  it('an image too large for the bucket is terminal on the FIRST attempt', async () => {
    const db = seed()
    renderMock.mockRejectedValue(new InfographicTooLargeError('the storage bucket refused the image'))

    const result = await drainGraphicsQueue(makeClient(db))

    expect(renderMock).toHaveBeenCalledTimes(1)
    expect(result.failed).toBe(1)
    expect(result.requeued).toBe(0)
    expect(db.runs[0].status).toBe('failed')
    expect((db.runs[0].metadata as any).graphics_queue.attempts).toBe(1)
  })

  it('an ordinary storage outage is still RETRIED — only a size verdict is terminal', async () => {
    const db = seed()
    renderMock.mockRejectedValue(new Error('infographic upload failed: network error'))

    const result = await drainGraphicsQueue(makeClient(db))

    // Misclassifying this direction abandons a graphic on one blip.
    expect(result.requeued).toBe(1)
    expect(result.failed).toBe(0)
    expect(db.runs[0].status).toBe(RUN_STATUS_AWAITING_IMAGE)
  })

  /**
   * The worker writes into a conversation as SERVICE ROLE, so RLS is not the guard here — this check
   * is. `runs.conversation_id` is server-set at INSERT, but unlike `client_workspace_id` and
   * `metadata` it is NOT covered by the `runs_block_workspace_reanchor` trigger, so an authenticated
   * client can UPDATE it under `runs_update_own`. Repointed at another tenant's thread, the failure
   * notice would be posted straight into that thread.
   */
  it('refuses to post the failure notice into a conversation from another workspace', async () => {
    const db = seed({ attempts: MAX_GRAPHIC_ATTEMPTS - 1 })
    // The run still claims CONVERSATION, but that conversation now belongs to someone else.
    db.agent_conversations[0].workspace_id = 'ws-someone-else'
    renderMock.mockRejectedValue(new Error('provider 503'))

    const result = await drainGraphicsQueue(makeClient(db))

    // The run still reaches its terminal state and the card still shows the failure — only the
    // cross-tenant message is withheld.
    expect(result.failed).toBe(1)
    expect(db.runs[0].status).toBe('failed')
    expect((db.content_outputs[0].infographic_image as any).status).toBe('failed')
    expect(db.agent_messages).toHaveLength(0)
  })

  it('an automation run (no conversation) fails without a chat message and without throwing', async () => {
    const db = seed({ attempts: MAX_GRAPHIC_ATTEMPTS - 1, conversationId: null })
    renderMock.mockRejectedValue(new Error('provider 503'))

    const result = await drainGraphicsQueue(makeClient(db))

    expect(result.failed).toBe(1)
    expect(db.agent_messages).toHaveLength(0)
  })

  it('one failure produces one message, not one per section of the graphic', async () => {
    const db = seed({ attempts: MAX_GRAPHIC_ATTEMPTS - 1 })
    db.artifacts[0].content = {
      graphic_structure: { slides_or_sections: [{ headline: 'A' }, { headline: 'B' }, { headline: 'C' }] },
    }
    renderMock.mockRejectedValue(new Error('provider 503'))

    await drainGraphicsQueue(makeClient(db))

    expect(db.agent_messages).toHaveLength(1)
  })
})

describe('retry (AE6 / R11)', () => {
  it('moves a failed run back onto the queue exactly once, even when clicked twice', async () => {
    const db = seed({ status: 'failed', attempts: MAX_GRAPHIC_ATTEMPTS })
    const client = makeClient(db)

    const first = await requeueGraphicRun(client, RUN_A)
    const second = await requeueGraphicRun(client, RUN_A)

    expect(first.requeued).toBe(true)
    expect(second.requeued).toBe(false)
    expect(db.runs[0].status).toBe(RUN_STATUS_AWAITING_IMAGE)
  })

  it('a retry resets the attempt budget and clears the previous error', async () => {
    const db = seed({ status: 'failed', attempts: MAX_GRAPHIC_ATTEMPTS })
    db.content_outputs[0].infographic_image = { caption: 'A caption', status: 'failed', error: 'provider 503' }

    await requeueGraphicRun(makeClient(db), RUN_A)

    expect((db.runs[0].metadata as any).graphics_queue.attempts).toBe(0)
    const graphic = db.content_outputs[0].infographic_image as Record<string, unknown>
    expect(graphic.status).toBe('pending')
    expect(graphic.error).toBeNull()
    expect(graphic.caption).toBe('A caption')
  })

  /**
   * ENG-184: the operator's Retry is the writer most obviously in need of a fresh stamp — the run it
   * re-queues may have been created hours ago, so a stranded-queue sweep measuring `created_at` would
   * kill the retry on its very first tick. That is why the sweep has no `created_at` fallback at all,
   * and why this stamp is load-bearing rather than decorative.
   */
  it('stamps queued_at on an operator retry, so the queue sweep dates the RETRY and not the run', async () => {
    const db = seed({ status: 'failed', attempts: MAX_GRAPHIC_ATTEMPTS })
    const before = Date.now()

    await requeueGraphicRun(makeClient(db), RUN_A)

    const stamp = (db.runs[0].metadata as any).graphics_queue.queued_at
    expect(typeof stamp).toBe('string')
    expect(Date.parse(stamp)).toBeGreaterThanOrEqual(before)
  })

  it('a retry produces exactly ONE new render on the next tick', async () => {
    const db = seed({ status: 'failed', attempts: MAX_GRAPHIC_ATTEMPTS })
    const client = makeClient(db)
    renderMock.mockResolvedValue(OK_RENDER)

    await requeueGraphicRun(client, RUN_A)
    await requeueGraphicRun(client, RUN_A) // double-click
    const result = await drainGraphicsQueue(client)

    expect(renderMock).toHaveBeenCalledTimes(1)
    expect(result.rendered).toBe(1)
  })

  it('a run that never failed is not requeued', async () => {
    const db = seed({ status: 'completed' })
    const { requeued } = await requeueGraphicRun(makeClient(db), RUN_A)
    expect(requeued).toBe(false)
    expect(db.runs[0].status).toBe('completed')
  })
})

describe('credits (U3 / R5, R11)', () => {
  /**
   * MEASURED, not assumed. The plan carried this as an assumption — "graphic credits are deducted in
   * the same place as other pipeline formats" — and the reading found the opposite: pipeline content
   * (text, carousel, audio, image) is not charged ANYWHERE. `deduct_credits` is called only by the
   * AI-video, avatar, story-studio, reel, ai-images and agent read/watch paths.
   *
   * So R5 and R11 hold by construction here, and these are the guards that keep them holding: if a
   * charge is ever introduced on the graphics path, these turn red and whoever adds it has to write
   * the refund in the same change rather than discovering the gap in production.
   */
  it('renders a graphic without charging anything', async () => {
    const db = seed()
    renderMock.mockResolvedValue(OK_RENDER)
    await drainGraphicsQueue(makeClient(db))
    expect(db.rpcCalls.filter((c) => c.fn === 'deduct_credits')).toHaveLength(0)
  })

  it('exhausts a graphic\'s attempts without charging anything — so there is nothing to refund', async () => {
    const db = seed({ attempts: MAX_GRAPHIC_ATTEMPTS - 1 })
    renderMock.mockRejectedValue(new Error('provider 503'))
    await drainGraphicsQueue(makeClient(db))
    expect(db.rpcCalls).toHaveLength(0)
  })

  it('charges nothing per ATTEMPT — a run that fails then succeeds costs the same as one that succeeds', async () => {
    const db = seed()
    renderMock.mockRejectedValueOnce(new Error('provider 503')).mockResolvedValue(OK_RENDER)

    await drainGraphicsQueue(makeClient(db)) // attempt 1 fails, requeued
    await drainGraphicsQueue(makeClient(db)) // attempt 2 succeeds

    expect(db.runs[0].status).toBe('completed')
    expect((db.runs[0].metadata as any).graphics_queue.attempts).toBe(2)
    expect(db.rpcCalls).toHaveLength(0)
  })

  it('a retry adds no charge either', async () => {
    const db = seed({ status: 'failed', attempts: MAX_GRAPHIC_ATTEMPTS })
    const client = makeClient(db)
    renderMock.mockResolvedValue(OK_RENDER)
    await requeueGraphicRun(client, RUN_A)
    await drainGraphicsQueue(client)
    expect(db.rpcCalls).toHaveLength(0)
  })
})
