/**
 * ENG-1547 — the piece's stored style choice follows the version on screen. Selecting a switch
 * stores its choice; going back to the version it replaced restores the choice from before; any
 * other version leaves the choice alone. Otherwise the chip, re-renders and exports name a set the
 * deck on screen is not in.
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { syncStyleChoiceWithSelection } from '@/lib/content/run-metadata-merge'

const WS = 'ws-1'
const PIECE = 'piece-1'
const RUN = 'run-1'
const OLD_CHOICE = { setId: 'night', name: 'Night Edition', source: 'match', reason: 'Matched.' }
const NEW_CHOICE = { setId: 'red', name: 'Red Signal', source: 'switch', reason: 'Switched.' }

type Row = Record<string, unknown>

function world(variants: Row[]) {
  const merges: Array<Record<string, unknown>> = []
  const client = {
    from(table: string) {
      if (table !== 'content_render_variants') throw new Error(`unexpected table ${table}`)
      const filters: Array<[string, unknown]> = []
      const matched = () => variants.filter((row) => filters.every(([column, value]) => {
        if (column === 'render_metadata->>previousVariantId') {
          return (row.render_metadata as Row | undefined)?.previousVariantId === value
        }
        return row[column] === value
      }))
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => { filters.push([column, value]); return builder },
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({ data: matched()[0] ?? null, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: matched().reverse(), error: null }).then(resolve),
      }
      return builder
    },
    async rpc(name: string, args: Row) {
      if (name !== 'merge_run_metadata') return { error: { message: `unexpected rpc ${name}` } }
      merges.push(args)
      return { error: null }
    },
  }
  return { client: client as unknown as SupabaseClient, merges }
}

const original: Row = {
  id: 'v-original', content_output_id: PIECE, run_id: RUN, client_workspace_id: WS,
  render_metadata: { renderer: 'ai_reference' },
}
const switched: Row = {
  id: 'v-switch', content_output_id: PIECE, run_id: RUN, client_workspace_id: WS,
  render_metadata: { renderer: 'ai_reference', styleSwitch: true, styleChoice: NEW_CHOICE, previousVariantId: 'v-original', previousStyleChoice: OLD_CHOICE },
}

describe('syncStyleChoiceWithSelection', () => {
  it('selecting a switch stores the choice it was painted in', async () => {
    const { client, merges } = world([original, switched])
    await syncStyleChoiceWithSelection(client, 'v-switch')
    expect(merges).toEqual([{ p_run_id: RUN, p_workspace_id: WS, p_patch: { style_choice: NEW_CHOICE } }])
  })

  it('going back to the version a switch replaced restores the choice from before', async () => {
    const { client, merges } = world([original, switched])
    await syncStyleChoiceWithSelection(client, 'v-original')
    expect(merges).toEqual([{ p_run_id: RUN, p_workspace_id: WS, p_patch: { style_choice: OLD_CHOICE } }])
  })

  it('the version replaced had no stored choice: going back clears it, so the kit look is named', async () => {
    const fromKit = { ...switched, render_metadata: { ...(switched.render_metadata as Row), previousStyleChoice: null } }
    const { client, merges } = world([original, fromKit])
    await syncStyleChoiceWithSelection(client, 'v-original')
    expect(merges).toEqual([{ p_run_id: RUN, p_workspace_id: WS, p_patch: { style_choice: null } }])
  })

  it('any painted version puts back the choice it was painted in, so an older deck in the old set is named right', async () => {
    const older = { ...original, id: 'v-older', render_metadata: { renderer: 'ai_reference', paintedStyleChoice: OLD_CHOICE } }
    const { client, merges } = world([original, switched, older])
    await syncStyleChoiceWithSelection(client, 'v-older')
    expect(merges).toEqual([{ p_run_id: RUN, p_workspace_id: WS, p_patch: { style_choice: OLD_CHOICE } }])
  })

  it('any other version leaves the choice alone', async () => {
    const { client, merges } = world([original])
    await syncStyleChoiceWithSelection(client, 'v-original')
    expect(merges).toEqual([])
  })
})
