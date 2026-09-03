/**
 * ENG-485 — filling ONE interview section must not delete the other five.
 *
 * `captured_answers` is a single jsonb column, so assigning it is a whole-object write, not a
 * patch. The transcript path owns all six sections and replacing is correct for it. The gap-fill
 * owns one — and the failure mode of getting that wrong is the worst kind: the write succeeds, the
 * screen says saved, and five sections of a client's brand voice are gone with nothing to report it.
 *
 * The second rule here is subtler and is the reason the merge reads the row rather than accepting
 * the caller's copy of the other five: a browser that loaded the page before an autosave landed
 * holds stale values, and writing them back reverts a save the operator already watched succeed.
 * Absence has to mean UNCHANGED, and only the server can promise that.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { updateInterview } from '@/lib/clients/interview-persistence'

interface Recorded {
  update: Record<string, unknown> | null
}

/**
 * A `client_interviews` table holding `stored`, recording whatever gets written to it.
 *
 * Reads are answered from `stored` so the merge is exercised against the row as it ACTUALLY is —
 * which is the only version of this test that could ever catch a caller-supplied copy winning.
 */
function interviewTable(stored: Record<string, unknown>): {
  client: SupabaseClient
  recorded: Recorded
} {
  const recorded: Recorded = { update: null }
  let selected = ''
  let mode: 'read' | 'write' = 'read'

  const chain: Record<string, unknown> = {}
  chain.select = vi.fn((columns: string) => {
    if (mode !== 'write') selected = columns
    return chain
  })
  chain.eq = vi.fn(() => chain)
  chain.update = vi.fn((payload: Record<string, unknown>) => {
    recorded.update = payload
    mode = 'write'
    return chain
  })
  chain.maybeSingle = vi.fn(async () => {
    // `select()` takes a comma-separated column list — ENG-485 reads both mergeable jsonb columns
    // in ONE round trip, so the fake has to answer the same way the client does.
    const row: Record<string, unknown> = {}
    for (const column of selected.split(',').map((c) => c.trim()).filter(Boolean)) {
      row[column] = stored[column] ?? null
    }
    return { data: row, error: null }
  })
  chain.single = vi.fn(async () => ({
    data: { id: 'i1', ...stored, ...(recorded.update ?? {}) },
    error: null,
  }))

  return {
    client: { from: vi.fn(() => chain) } as unknown as SupabaseClient,
    recorded,
  }
}

const FIVE_OF_SIX = {
  brand_voice: 'Direct and plain.',
  target_audience: 'Finance professionals in the Gulf.',
  topics_covered: 'Regulation, markets.',
  tone_style: '',
  editorial_perspective: 'Neutral, explanatory.',
  content_goals: 'Build authority.',
  additional_notes: 'Client prefers mornings.',
}

describe('merge_captured_answers', () => {
  it('keeps every section it was not given', async () => {
    const { client, recorded } = interviewTable({ captured_answers: FIVE_OF_SIX })

    await updateInterview(client, {
      interviewId: 'i1',
      merge_captured_answers: { tone_style: 'Warm and plain-spoken.' },
    })

    expect(recorded.update?.captured_answers).toEqual({
      ...FIVE_OF_SIX,
      tone_style: 'Warm and plain-spoken.',
    })
  })

  it('keeps `additional_notes`, which shares the column', async () => {
    const { client, recorded } = interviewTable({ captured_answers: FIVE_OF_SIX })

    await updateInterview(client, {
      interviewId: 'i1',
      merge_captured_answers: { tone_style: 'Warm.' },
    })

    const written = recorded.update?.captured_answers as Record<string, unknown>
    expect(written.additional_notes).toBe('Client prefers mornings.')
  })

  it('reads the CURRENT row rather than trusting anything the caller holds', async () => {
    // The row moved on since the page was rendered. A merge that took the other five from the
    // caller would write the older values back over the newer ones.
    const { client, recorded } = interviewTable({
      captured_answers: { ...FIVE_OF_SIX, brand_voice: 'EDITED SINCE THE PAGE LOADED' },
    })

    await updateInterview(client, {
      interviewId: 'i1',
      merge_captured_answers: { tone_style: 'Warm.' },
    })

    const written = recorded.update?.captured_answers as Record<string, unknown>
    expect(written.brand_voice).toBe('EDITED SINCE THE PAGE LOADED')
  })

  it('starts from an empty object when the row has no answers yet', async () => {
    const { client, recorded } = interviewTable({ captured_answers: null })

    await updateInterview(client, {
      interviewId: 'i1',
      merge_captured_answers: { tone_style: 'Warm.' },
    })

    expect(recorded.update?.captured_answers).toEqual({ tone_style: 'Warm.' })
  })

  it('refuses to be combined with the wholesale write', async () => {
    // One caller passing both has confused "I own everything" with "I own this key", and the two
    // have opposite consequences for the keys they do not mention.
    const { client } = interviewTable({ captured_answers: FIVE_OF_SIX })

    await expect(
      updateInterview(client, {
        interviewId: 'i1',
        captured_answers: { tone_style: 'Warm.' },
        merge_captured_answers: { tone_style: 'Warm.' },
      }),
    ).rejects.toThrow(/not both/)
  })
})

describe('how many round trips it costs', () => {
  it('reads both mergeable columns in ONE select, not one each', async () => {
    // Both merge paths used to issue their own SELECT on the same row by the same id, so a caller
    // doing both — which every gap-fill save does — paid three round trips before the UPDATE and
    // held two independent read-then-write windows instead of one.
    const { client } = interviewTable({
      captured_answers: FIVE_OF_SIX,
      field_origin_flags: { brand_voice: true },
    })

    await updateInterview(client, {
      interviewId: 'i1',
      merge_captured_answers: { tone_style: 'Warm.' },
      field_origin_flags: { tone_style: false },
    })

    const chain = (client.from as unknown as ReturnType<typeof vi.fn>).mock.results[0]
      .value as Record<string, ReturnType<typeof vi.fn>>
    expect(chain.maybeSingle).toHaveBeenCalledTimes(1)
  })

  it('merges the origin flags from that same read', async () => {
    const { client, recorded } = interviewTable({
      captured_answers: FIVE_OF_SIX,
      field_origin_flags: { brand_voice: true },
    })

    await updateInterview(client, {
      interviewId: 'i1',
      merge_captured_answers: { tone_style: 'Warm.' },
      field_origin_flags: { tone_style: false },
    })

    expect(recorded.update?.field_origin_flags).toEqual({
      brand_voice: true,
      tone_style: false,
    })
  })

  it('reads nothing at all when no merge is involved', async () => {
    const { client } = interviewTable({ captured_answers: FIVE_OF_SIX })

    await updateInterview(client, { interviewId: 'i1', transcript: 'a transcript' })

    const chain = (client.from as unknown as ReturnType<typeof vi.fn>).mock.results[0]
      .value as Record<string, ReturnType<typeof vi.fn>>
    expect(chain.maybeSingle).not.toHaveBeenCalled()
  })
})

describe('captured_answers still replaces', () => {
  it('writes exactly what it was given, dropping what it was not', async () => {
    // The transcript path depends on this: it owns all six and a merge would leave a previous
    // extraction's answers behind under a section the new one deliberately blanked.
    const { client, recorded } = interviewTable({ captured_answers: FIVE_OF_SIX })

    await updateInterview(client, {
      interviewId: 'i1',
      captured_answers: { brand_voice: 'Only this one.' },
    })

    expect(recorded.update?.captured_answers).toEqual({ brand_voice: 'Only this one.' })
  })
})
