import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

type Row = { metadata: Record<string, unknown>; version: number; selected: boolean; qa: Record<string, unknown> | null }
/** The render rows, by id, as the metadata helpers read and write them (compare-and-set on `version`). */
const store = vi.hoisted(() => ({ rows: new Map<string, Row>(), copy: undefined as unknown }))
const mocks = vi.hoisted(() => ({ render: vi.fn(), select: vi.fn() }))
vi.mock('@/lib/content/render-ai-reference-carousel', () => ({
  renderAiReferenceCarouselForRun: (...args: unknown[]) => mocks.render(...args),
}))
vi.mock('@/lib/content/carousel-render-variants', () => {
  const view = (row: Row) => ({ renderMetadata: row.metadata, isSelected: row.selected, qaSnapshot: row.qa })
  const updateIf = async (params: { variantId: string; buildPatch: (current: ReturnType<typeof view>) => Record<string, unknown> | null }): Promise<{ variant: ReturnType<typeof view>; applied: boolean }> => {
    const row = store.rows.get(params.variantId)
    if (!row) throw new Error('render variant metadata load failed: missing row')
    const seen = row.version
    const patch = params.buildPatch(view({ ...row, metadata: structuredClone(row.metadata) }))
    if (!patch) return { variant: view(row), applied: false }
    // The compare-and-set: a writer that landed since the read wins, and this one re-reads.
    if (row.version !== seen) return updateIf(params)
    row.metadata = { ...row.metadata, ...patch }
    row.version += 1
    return { variant: view(row), applied: true }
  }
  return {
    updateCarouselRenderVariantMetadataIf: updateIf,
    patchCarouselRenderVariantMetadata: async (params: { variantId: string; patch: Record<string, unknown> }) =>
      (await updateIf({ variantId: params.variantId, buildPatch: () => params.patch })).variant,
    selectCarouselRenderVariant: (...args: unknown[]) => {
      const variantId = (args[0] as { variantId: string }).variantId
      for (const [id, row] of store.rows) row.selected = id === variantId
      return mocks.select(...args)
    },
  }
})

import { carouselCopyFingerprint, NO_PHOTO_CLAIM_EXPIRY_SECONDS, noPhotoSlidesResultFields } from '@/lib/content/carousel-no-photo-slides'
import {
  applyNoPhotoSlidesChoice,
  checkNoPhotoSlidesChoice,
  claimNoPhotoSlidesChoice,
  markNoPhotoClaimSubmitted,
  markNoPhotoClaimSubmitting,
  markNoPhotoClaimUnresolved,
  NO_PHOTO_CHOICE_UNRESOLVED_CODE,
  NoPhotoSlidesRefusal,
} from '@/lib/content/resolve-no-photo-slides'

const VARIANT = '90000000-0000-4000-8000-000000000009'
const COPY = { slides: [1, 2, 3].map((position) => ({ position, content: { headline: `Headline ${position}`, body: `Body ${position}` } })) }
const SLIDES = [
  { position: 1, reason_codes: ['photo_window'] },
  { position: 2, reason_codes: ['no_real_photo_text_only'] },
  { position: 3, reason_codes: ['no_real_photo_text_only'] },
]
const metadata = (extra: Record<string, unknown> = {}) => ({ copy_fingerprint: carouselCopyFingerprint(COPY), slides: SLIDES, ...extra })

/** A client over the render rows in `store` and the piece's copy (`store.copy`). */
function client() {
  const filters: Array<[string, unknown]> = []
  const from = (table: string) => {
    const eqs = new Map<string, unknown>()
    let update: Record<string, unknown> | null = null
    const query = {
      select: () => query,
      in: () => query,
      update: (values: Record<string, unknown>) => { update = values; return query },
      eq: (column: string, value: unknown) => {
        eqs.set(column, value)
        filters.push([column, value])
        if (update && column === 'id') {
          const row = store.rows.get(String(value))
          if (row && update.qa_snapshot) row.qa = update.qa_snapshot as Record<string, unknown>
          return Promise.resolve({ error: null })
        }
        return query
      },
      maybeSingle: async () => {
        if (table === 'content_outputs') return { data: { carousel_copy: store.copy }, error: null }
        const id = eqs.get('is_selected') === true
          ? String([...store.rows].find(([, row]) => row.selected)?.[0])
          : String(eqs.get('id'))
        const row = store.rows.get(id)
        return { data: row ? { id, run_id: 'run-1', is_selected: row.selected, render_metadata: row.metadata } : null, error: null }
      },
    }
    return query
  }
  return { client: { from } as unknown as SupabaseClient, filters }
}

const db = () => client().client
const ask = (slides: number[], choice: 'artwork' | 'text_only', owner = 'effect-1', variantId: string | undefined = VARIANT, now?: number) =>
  checkNoPhotoSlidesChoice(db(), { workspaceId: 'ws-1', contentOutputId: 'out-1', variantId, slides, choice, owner, ...(now ? { now } : {}) })
const claim = (target: Awaited<ReturnType<typeof ask>>, owner = 'effect-1', now?: number) =>
  claimNoPhotoSlidesChoice(db(), target, { workspaceId: 'ws-1', actorUserId: 'actor-1', owner, ...(now ? { now } : {}) })
const apply = (target: Awaited<ReturnType<typeof ask>>, owner = 'effect-1') =>
  applyNoPhotoSlidesChoice(db(), target, { workspaceId: 'ws-1', actorUserId: 'actor-1', owner })

/** The whole answer, as the effect handler runs it: check, claim, (submission), carry out. */
async function answer(slides: number[], choice: 'artwork' | 'text_only', owner = 'effect-1', variantId = VARIANT) {
  const target = await ask(slides, choice, owner, variantId)
  await claim(target, owner)
  if (choice === 'artwork') {
    await markNoPhotoClaimSubmitting(db(), target, owner)
    await markNoPhotoClaimSubmitted(db(), target, owner)
  }
  return apply(target, owner)
}

const row = (id = VARIANT) => store.rows.get(id)!
const choicesOn = (id: string) => row(id).metadata.no_photo_choices as Record<string, { choice: string; state: string; result_variant_id?: string }>

beforeEach(() => {
  vi.clearAllMocks()
  store.rows.clear()
  store.copy = COPY
  store.rows.set(VARIANT, { metadata: metadata(), version: 1, selected: true, qa: { safeSummary: 'AI-reference slides rendered.', reasonCodes: ['ai_generated_whole_slide'] } })
  let made = 0
  mocks.render.mockImplementation(async (params: { repaint: { positions: number[] } }) => {
    const id = `new-variant-${++made}`
    store.rows.set(id, {
      metadata: metadata({ slides: SLIDES.map((slide) => (params.repaint.positions.includes(slide.position) ? { position: slide.position, reason_codes: ['no_real_photo_artwork_chosen'] } : slide)) }),
      version: 1,
      selected: false,
      qa: null,
    })
    return { ok: true, rendered: 3, total: 3, imageUrls: ['a', 'b', 'c'], variant: { id } }
  })
})

describe('ENG-917 — the choice is checked against the render before anything is spent', () => {
  it('accepts the text-only slides of the selected render in this workspace, read scoped to the workspace and piece', async () => {
    const scoped = client()
    const target = await checkNoPhotoSlidesChoice(scoped.client, { workspaceId: 'ws-1', contentOutputId: 'out-1', variantId: VARIANT, slides: [3, 2, 3], choice: 'artwork', owner: 'effect-1' })
    expect(target).toEqual({ runId: 'run-1', contentOutputId: 'out-1', variantId: VARIANT, slides: [2, 3], choice: 'artwork' })
    expect(scoped.filters).toEqual(expect.arrayContaining([['id', VARIANT], ['content_output_id', 'out-1'], ['client_workspace_id', 'ws-1'], ['method', 'ai_reference']]))
  })

  it('ENG-917 (staging) — no variant_id, or the nil UUID a model invents, uses the piece\'s selected render, with every check', async () => {
    const scoped = client()
    const target = await checkNoPhotoSlidesChoice(scoped.client, { workspaceId: 'ws-1', contentOutputId: 'out-1', slides: [2, 1 + 1], choice: 'artwork', owner: 'effect-1' })
    expect(target).toEqual({ runId: 'run-1', contentOutputId: 'out-1', variantId: VARIANT, slides: [2], choice: 'artwork' })
    // Read from the piece in this workspace, as its selected AI render — never by a guessed id.
    expect(scoped.filters).toEqual(expect.arrayContaining([['content_output_id', 'out-1'], ['client_workspace_id', 'ws-1'], ['method', 'ai_reference'], ['is_selected', true]]))
    expect(scoped.filters.some(([column, value]) => column === 'id' && value === VARIANT)).toBe(false)
    await expect(ask([3], 'text_only', 'effect-1', '00000000-0000-0000-0000-000000000000')).resolves.toMatchObject({ variantId: VARIANT, slides: [3] })
    // The same checks: a slide that is not text-only is still refused.
    // (An empty id is the same as none.)
    await expect(ask([1], 'artwork', 'effect-1', '')).rejects.toThrow(/Slide 1 is not text-only/)
  })

  it('ENG-917 (staging) — a piece with no selected AI render says so plainly', async () => {
    row().selected = false
    await expect(ask([2], 'artwork', 'effect-1', '')).rejects.toThrow('Piece out-1 has no selected, completed AI render in this workspace, so there are no text-only slides to choose for.')
  })

  it('refuses a slide that is not text-only for want of a photo: the answer acts on those slides only', async () => {
    await expect(ask([1, 2], 'artwork')).rejects.toThrow('Slide 1 is not text-only for want of a real photo on that render; only slides 2 and 3 can be chosen for.')
  })

  it('refuses a render from another workspace (not found)', async () => {
    await expect(ask([2], 'artwork', 'effect-1', 'someone-elses')).rejects.toThrow(/not a completed AI render of piece out-1 in this workspace\. Call again without variant_id/)
  })

  it('refuses a stale render: one no longer selected, naming the selected one', async () => {
    store.rows.set('newer-variant', { metadata: metadata(), version: 1, selected: true, qa: null })
    row().selected = false
    await expect(ask([2], 'artwork')).rejects.toThrow('That render is no longer the one selected for this piece (it was re-rendered or another was picked), so its slides were not touched. The selected render is variant newer-variant: use its slide numbers.')
  })

  it('refuses a render whose copy was edited since it was painted, and says what to do', async () => {
    store.copy = { slides: COPY.slides.map((slide) => (slide.position === 1 ? { ...slide, content: { ...slide.content, body: 'Edited body' } } : slide)) }
    await expect(ask([2], 'artwork')).rejects.toBeInstanceOf(NoPhotoSlidesRefusal)
    await expect(ask([2], 'artwork')).rejects.toThrow(/words were edited after this render was painted.*Re-render the carousel first/)
  })

  it('review round 2 — an edit to the painted secondary body makes it stale too; a render made before fingerprints is let through', async () => {
    store.copy = { slides: COPY.slides.map((slide) => (slide.position === 2 ? { ...slide, content: { ...slide.content, secondary_body: 'A new second line' } } : slide)) }
    await expect(ask([2], 'artwork')).rejects.toThrow(/words were edited/)
    row().metadata = { slides: SLIDES }
    await expect(ask([2], 'artwork')).resolves.toMatchObject({ slides: [2] })
  })
})

describe('ENG-917 — split answers, in either order', () => {
  it('text-only for slide 3, then artwork for slide 2: both carried out, and the selected render ends with both choices', async () => {
    await expect(answer([3], 'text_only')).resolves.toMatchObject({ status: 'recorded' })
    await expect(answer([2], 'artwork', 'effect-2')).resolves.toMatchObject({ status: 'rendered', variantId: 'new-variant-1' })
    expect(mocks.render).toHaveBeenCalledWith(expect.objectContaining({ repaint: { sourceVariantId: VARIANT, positions: [2], artwork: true } }))
    expect(choicesOn(VARIANT)).toMatchObject({ 3: { choice: 'text_only', state: 'done' }, 2: { choice: 'artwork', state: 'done', result_variant_id: 'new-variant-1' } })
    expect(row('new-variant-1').selected).toBe(true)
    expect(choicesOn('new-variant-1')).toEqual({ 3: expect.objectContaining({ choice: 'text_only', state: 'done' }), 2: expect.objectContaining({ choice: 'artwork', state: 'done' }) })
    expect(row('new-variant-1').metadata.no_photo_claim ?? null).toBeNull()
  })

  it('artwork for slide 2, then text-only for slide 3 — on the render the repaint selected', async () => {
    await answer([2], 'artwork')
    await expect(ask([3], 'text_only', 'effect-2')).rejects.toThrow(/The selected render is variant new-variant-1/)
    await expect(answer([3], 'text_only', 'effect-2', 'new-variant-1')).resolves.toMatchObject({ status: 'recorded' })
    expect(choicesOn('new-variant-1')).toMatchObject({ 2: { choice: 'artwork', state: 'done' }, 3: { choice: 'text_only', state: 'done' } })
  })

  it('a slide already chosen for is refused, saying what was chosen', async () => {
    await answer([3], 'text_only')
    await expect(ask([3, 2], 'artwork', 'effect-2')).rejects.toThrow('The operator already chose for slide 3 (slide 3: text-only). Only slides with no choice yet can be chosen for.')
  })

  it('review round 3 — a replay of the same text-only effect succeeds (the same answer again), while another effect\'s is refused', async () => {
    await expect(answer([3], 'text_only', 'effect-1')).resolves.toMatchObject({ status: 'recorded' })
    await expect(answer([3], 'text_only', 'effect-1')).resolves.toMatchObject({ status: 'recorded' })
    expect(choicesOn(VARIANT)[3]).toMatchObject({ choice: 'text_only', state: 'done', owner: 'effect-1' })
    await expect(ask([3], 'text_only', 'effect-2')).rejects.toThrow(/already chose for slide 3/)
    await expect(ask([3], 'artwork', 'effect-1')).rejects.toThrow(/already chose for slide 3/)
  })

  it('review round 2 — a text-only answer is settled at claim time: it is never left pending', async () => {
    const target = await ask([3], 'text_only')
    await claim(target)
    expect(choicesOn(VARIANT)[3]).toMatchObject({ choice: 'text_only', state: 'done' })
    expect(row().metadata.no_photo_claim).toBeUndefined()
  })
})

describe('ENG-917 review rounds 1, 2 — at most one answer in flight per render, claimed before anything is spent', () => {
  it('parallel artwork for DIFFERENT slides: one is claimed and paid for, the other refused with a message to wait', async () => {
    const [two, three] = await Promise.all([ask([2], 'artwork', 'effect-a'), ask([3], 'artwork', 'effect-b')])
    await claim(two, 'effect-a')
    await expect(claim(three, 'effect-b')).rejects.toThrow('An earlier artwork change for slide 2 is still being carried out, so this answer was not taken. Wait for it to finish, then try again; nothing was spent.')
    await markNoPhotoClaimSubmitting(db(), two, 'effect-a')
    await markNoPhotoClaimSubmitted(db(), two, 'effect-a')
    await apply(two, 'effect-a')
    expect(mocks.render).toHaveBeenCalledTimes(1)
    // The one repaint's render is selected, and slide 3 is still open on it.
    expect(row('new-variant-1').selected).toBe(true)
    expect(noPhotoSlidesResultFields({ attended: true, variantId: 'new-variant-1', renderMetadata: row('new-variant-1').metadata }).noPhotoSlides?.slides).toEqual([3])
  })

  it('a text-only answer while an artwork change is in flight is refused too (the new render must carry it)', async () => {
    await claim(await ask([2], 'artwork', 'effect-a'), 'effect-a')
    await expect(ask([3], 'text_only', 'effect-b')).rejects.toThrow(/still being carried out/)
  })

  it('a crash between the claim and the submission: the replay of the same effect takes its own claim and succeeds', async () => {
    const target = await ask([2], 'artwork', 'effect-1')
    await claim(target, 'effect-1')
    // …the function dies here; the ledger replays the operation (nothing was submitted).
    await expect(answer([2], 'artwork', 'effect-1')).resolves.toMatchObject({ status: 'rendered' })
    expect(mocks.render).toHaveBeenCalledTimes(1)
  })

  it('a claim that never reached its repaint expires: after the render lease plus a margin, another answer takes it over', async () => {
    const now = Date.now()
    await claim(await ask([2], 'artwork', 'dead-effect', VARIANT, now), 'dead-effect', now)
    await expect(ask([2], 'artwork', 'effect-2', VARIANT, now + 60_000)).rejects.toThrow(/still being carried out/)
    const later = now + NO_PHOTO_CLAIM_EXPIRY_SECONDS * 1_000 + 1
    const target = await ask([2], 'artwork', 'effect-2', VARIANT, later)
    await claim(target, 'effect-2', later)
    expect(row().metadata.no_photo_claim).toMatchObject({ owner: 'effect-2', state: 'claimed', slides: [2] })
  })

  it('review round 3 — an expired claim taken over: the stale owner, waking up, is refused BEFORE any submission, and only one repaint is paid for', async () => {
    const now = Date.now()
    const stale = await ask([2], 'artwork', 'effect-a', VARIANT, now)
    await claim(stale, 'effect-a', now)
    // Effect A stalls past the expiry; effect B takes the claim over and repaints.
    const later = now + NO_PHOTO_CLAIM_EXPIRY_SECONDS * 1_000 + 1
    const fresh = await ask([2], 'artwork', 'effect-b', VARIANT, later)
    await claim(fresh, 'effect-b', later)
    await markNoPhotoClaimSubmitting(db(), fresh, 'effect-b')
    // Effect A wakes up: its move to `submitting` finds the claim is no longer its own.
    await expect(markNoPhotoClaimSubmitting(db(), stale, 'effect-a')).rejects.toThrow('This answer\'s hold on slide 2 lapsed and another answer took it over, so it was not carried out; nothing was spent.')
    await expect(markNoPhotoClaimSubmitting(db(), stale, 'effect-a')).rejects.toBeInstanceOf(NoPhotoSlidesRefusal)
    await markNoPhotoClaimSubmitted(db(), fresh, 'effect-b')
    await apply(fresh, 'effect-b')
    expect(mocks.render).toHaveBeenCalledTimes(1)
  })

  it('review round 3 — a claim stuck `submitted` past the lease and margin is "still being checked", with the way out', async () => {
    const now = Date.now()
    const target = await ask([2], 'artwork', 'effect-1', VARIANT, now)
    await claim(target, 'effect-1', now)
    await markNoPhotoClaimSubmitting(db(), target, 'effect-1')
    await markNoPhotoClaimSubmitted(db(), target, 'effect-1')
    // Within the window: the change is being carried out.
    await expect(ask([3], 'text_only', 'effect-2', VARIANT, now + 60_000)).rejects.toThrow(/still being carried out/)
    // Past it (the process died after submitting): being checked, and how to move on — never "wait".
    const stuck = now + NO_PHOTO_CLAIM_EXPIRY_SECONDS * 1_000 + 1
    const refusal = ask([3], 'text_only', 'effect-2', VARIANT, stuck)
    await expect(refusal).rejects.toThrow(/is still being checked \(its outcome is not known yet\).*a full re-render makes a fresh render/)
    await expect(ask([3], 'text_only', 'effect-2', VARIANT, stuck)).rejects.not.toThrow(/Wait for it to finish/)
    const fields = noPhotoSlidesResultFields({ attended: true, variantId: VARIANT, renderMetadata: row().metadata, now: stuck })
    expect(fields.noPhotoSlides?.ask).toContain('is still being checked')
    expect(fields.noPhotoSlides?.ask).toContain('a full re-render makes a fresh render')
  })

  it('a claim whose repaint began never expires', async () => {
    const now = Date.now()
    const target = await ask([2], 'artwork', 'effect-1', VARIANT, now)
    await claim(target, 'effect-1', now)
    await markNoPhotoClaimSubmitting(db(), target, 'effect-1')
    // Submitting never expires either: no one takes over a claim about to pay.
    await expect(ask([2], 'artwork', 'effect-2', VARIANT, now + NO_PHOTO_CLAIM_EXPIRY_SECONDS * 1_000 + 1)).rejects.toThrow(/still being checked/)
    await markNoPhotoClaimSubmitted(db(), target, 'effect-1')
    await expect(ask([2], 'artwork', 'effect-2', VARIANT, now + 7 * 24 * 3_600_000)).rejects.toThrow(/still being checked/)
  })

  it('an indeterminate outcome keeps the slides locked, explained to the chat and on the render\'s review note for staff', async () => {
    const target = await ask([2], 'artwork', 'effect-1')
    await claim(target, 'effect-1')
    await markNoPhotoClaimSubmitted(db(), target, 'effect-1')
    await markNoPhotoClaimUnresolved(db(), target, 'effect-1')
    expect(row().metadata.no_photo_claim).toMatchObject({ state: 'indeterminate', slides: [2] })
    await expect(ask([2], 'artwork', 'effect-2')).rejects.toThrow('An earlier artwork change for slide 2 is still being checked (its outcome is not known yet), so no new answer for this carousel was taken. Tell the operator that change is still being checked by the team; nothing was spent.')
    const fields = noPhotoSlidesResultFields({ attended: true, variantId: VARIANT, renderMetadata: row().metadata })
    expect(fields.noPhotoSlides?.slides).toEqual([3])
    expect(fields.noPhotoSlides?.ask).toContain('The operator\'s earlier artwork change for slide 2 is still being checked')
    expect(row().qa).toMatchObject({ reasonCodes: expect.arrayContaining([NO_PHOTO_CHOICE_UNRESOLVED_CODE]) })
    expect(String(row().qa!.safeSummary)).toMatch(/^The operator's artwork change for slide 2 did not finish cleanly and its outcome is unknown/)
  })

  it('review round 2, item 4 — the claim re-checks the render in its own conditional write, and the copy right after', async () => {
    const target = await ask([2], 'artwork', 'effect-1')
    // Deselected between the check and the claim: the conditional write refuses.
    row().selected = false
    await expect(claim(target, 'effect-1')).rejects.toThrow(/no longer the one selected/)
    row().selected = true
    // Copy edited between the check and the claim: the claim is taken, re-read, and let go.
    store.copy = { slides: [...COPY.slides, { position: 4, content: { headline: 'New' } }] }
    await expect(claim(target, 'effect-1')).rejects.toThrow(/words were edited/)
    expect(row().metadata.no_photo_claim ?? null).toBeNull()
  })

  it('a repaint that definitely failed frees its slides to be chosen for again, and keeps the deck selected', async () => {
    mocks.render.mockResolvedValueOnce({ ok: false, rendered: 2, total: 3, imageUrls: [], variant: { id: 'failed-variant' }, error: 'painter refused' })
    const outcome = await answer([2], 'artwork')
    expect(outcome).toMatchObject({ status: 'failed', variantId: 'failed-variant' })
    expect(outcome.note).toContain('still selected')
    expect(mocks.select).not.toHaveBeenCalled()
    expect(choicesOn(VARIANT)[2]).toMatchObject({ state: 'failed' })
    expect(row().metadata.no_photo_claim ?? null).toBeNull()
    await expect(ask([2], 'text_only', 'effect-2')).resolves.toMatchObject({ slides: [2] })
  })
})
