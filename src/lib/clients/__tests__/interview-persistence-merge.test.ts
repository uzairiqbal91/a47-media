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
    const key = selected.trim()
    return { data: { [key]: stored[key] ?? null }, error: null }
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
