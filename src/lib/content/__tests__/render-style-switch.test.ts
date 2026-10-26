/**
 * ENG-1547 — a queued style switch is painted into that same version, in the choice stored on the
 * version, never in the run's `style_choice` (which names the set still on screen). Writing the
 * choice before the paint (the chip said "Using" a set nothing was painted in) is the defect
 * (ENG-1656); the selection writes it (`syncStyleChoiceWithSelection`, tested on its own).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const renderMock = vi.fn()
const completeMock = vi.fn()

vi.mock('@/lib/content/render-carousel-variants', () => ({
  renderCarouselVariantsForRun: (...args: unknown[]) => renderMock(...args),
}))
vi.mock('@/lib/content/carousel-render-variants', async (original) => {
  const actual = await original<typeof import('@/lib/content/carousel-render-variants')>()
  return {
    ...actual,
    completeCarouselRenderVariant: (...args: unknown[]) => completeMock(...args),
  }
})

import { renderQueuedStyleSwitch } from '@/lib/content/render-style-switch'

const WS = '55555555-5555-4555-8555-555555555555'
const PIECE = '77777777-7777-4777-8777-777777777777'
const RUN = '88888888-8888-4888-8888-888888888888'
const VARIANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CHOICE = { setId: 'set-1', name: 'Red Signal', source: 'switch', reason: 'Switched to Red Signal.' }

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: VARIANT,
    content_output_id: PIECE,
    run_id: RUN,
    client_workspace_id: WS,
    method: 'ai_reference',
    status: 'queued',
    attempt_number: 2,
    is_selected: false,
    image_urls: [],
    qa_snapshot: null,
    render_metadata: { styleSwitch: true, styleChoice: CHOICE, previousVariantId: 'old' },
    model: null,
    prompt_version: null,
    created_at: '2026-10-25T00:00:00.000Z',
    updated_at: '2026-10-25T00:00:00.000Z',
    ...overrides,
  }
}

/** One variant row; reads see its current state, the queued→rendering claim is conditional. */
function client(seed: { variant: Record<string, unknown> | null }) {
  const writes: Array<{ status?: string; id?: string }> = []
  const supabase = {
    from() {
      const filters: Record<string, unknown> = {}
      const builder = {
        select() { return builder },
        eq(column: string, value: unknown) { filters[column] = value; return builder },
        update(payload: Record<string, unknown>) {
          return {
            eq(column: string, value: unknown) {
              filters[column] = value
              return {
                eq(column2: string, value2: unknown) {
                  filters[column2] = value2
                  return {
                    select() { return this },
                    async maybeSingle() {
                      if (!seed.variant) return { data: null, error: null }
                      if (filters.status === 'queued' && seed.variant.status !== 'queued') {
                        return { data: null, error: null }
                      }
                      Object.assign(seed.variant, payload)
                      writes.push({ status: payload.status as string | undefined, id: seed.variant.id as string })
                      return { data: { id: seed.variant.id }, error: null }
                    },
                  }
                },
              }
            },
          }
        },
        async maybeSingle() {
          if (!seed.variant) return { data: null, error: null }
          if (filters.id && seed.variant.id !== filters.id) return { data: null, error: null }
          return { data: { ...seed.variant }, error: null }
        },
      }
      return builder
    },
  }
  return { client: supabase as unknown as SupabaseClient, writes }
}

function run(supabase: SupabaseClient) {
  return renderQueuedStyleSwitch({
    client: supabase,
    workspaceId: WS,
    contentOutputId: PIECE,
    variantId: VARIANT,
    actorUserId: 'staff-1',
    deadlineAt: 1_000,
  })
}

describe('renderQueuedStyleSwitch', () => {
  beforeEach(() => {
    renderMock.mockReset()
    completeMock.mockReset()
    completeMock.mockResolvedValue({})
  })

  it("paints the queued row in the version's own choice and reports it selected", async () => {
    const seed = { variant: row() }
    const { client: supabase, writes } = client(seed)
    renderMock.mockImplementation(async () => {
      Object.assign(seed.variant, { status: 'pass', is_selected: true })
      return { ok: true, rendered: 5, total: 5, imageUrls: ['a'] }
    })

    const result = await run(supabase)

    expect(writes[0]).toMatchObject({ status: 'rendering', id: VARIANT })
    expect(renderMock).toHaveBeenCalledWith(expect.objectContaining({
      runId: RUN,
      method: 'ai_reference',
      expectedWorkspaceId: WS,
      actorUserId: 'staff-1',
      deadlineAt: 1_000,
      unattended: true,
      styleSwitch: { variantId: VARIANT, styleChoice: CHOICE },
    }))
    expect(completeMock).not.toHaveBeenCalled()
    expect(result).toEqual({ ok: true, selected: true })
  })

  it('a partial paint stays unselected and is not failed', async () => {
    const seed = { variant: row() }
    const { client: supabase } = client(seed)
    renderMock.mockImplementation(async () => {
      Object.assign(seed.variant, { status: 'needs_review', is_selected: false })
      return { ok: true, rendered: 4, total: 5, imageUrls: ['a'] }
    })

    await expect(run(supabase)).resolves.toEqual({ ok: true, selected: false })
    expect(completeMock).not.toHaveBeenCalled()
  })

  it('fails a row the renderer returned early on without opening it, so the next switch is not blocked', async () => {
    const seed = { variant: row() }
    const { client: supabase } = client(seed)
    renderMock.mockResolvedValue({ ok: false, rendered: 0, total: 0, imageUrls: [], error: 'Not a carousel' })

    await expect(run(supabase)).resolves.toEqual({ ok: false, selected: false, error: 'Not a carousel' })
    expect(completeMock).toHaveBeenCalledWith(expect.objectContaining({
      variantId: VARIANT,
      status: 'failed',
      renderMetadata: expect.objectContaining({ error: 'Not a carousel' }),
    }))
  })

  it('fails a row the renderer threw on before settling it, so the next switch is not blocked', async () => {
    const seed = { variant: row() }
    const { client: supabase } = client(seed)
    renderMock.mockRejectedValue(new Error('painter crashed'))

    await expect(run(supabase)).rejects.toThrow('painter crashed')
    expect(completeMock).toHaveBeenCalledWith(expect.objectContaining({
      variantId: VARIANT,
      status: 'failed',
      imageUrls: [],
    }))
  })

  it('does not paint a version someone already picked up', async () => {
    const seed = { variant: row({ status: 'rendering' }) }
    const { client: supabase } = client(seed)
    await expect(run(supabase)).resolves.toMatchObject({ ok: false, error: 'Switch version was already picked up' })
    expect(renderMock).not.toHaveBeenCalled()
  })

  it('does not claim a version that is not a style switch', async () => {
    const seed = { variant: row({ render_metadata: {} }) }
    const { client: supabase } = client(seed)
    await expect(run(supabase)).resolves.toMatchObject({ ok: false, error: 'Not a style switch version' })
    expect(renderMock).not.toHaveBeenCalled()
  })
})
