import { describe, expect, it } from 'vitest'

import { footageRequestFrom } from '@/lib/editorial/sweep/clip-reel-port'

import { FakeSupabase, fakeClient, type FakeRow } from './fake-supabase'
import { supplyItemFootage } from '../footage-supply'

/**
 * ENG-533 / ENG-534 — what survives when a human supplies the clip.
 *
 * The whole point of these tests is a field that used to be DESTROYED. `supplyItemFootage` replaced
 * the entire `footage` object, so pasting a direct video URL onto a pick whose candidate the morning
 * run had already identified wiped `source_account` — and the compositor's clearance gate then
 * refused the clip ("The supplied clip has no owner handle"), so the piece silently became a
 * carousel. D15 makes the on-screen credit a CONDITION of use, so a clip nobody can be credited for
 * is a clip we may not use.
 */

const WS = '11111111-1111-4111-8111-111111111111'
const ACTOR = '22222222-2222-4222-8222-222222222222'

function itemWith(material: FakeRow): FakeSupabase {
  return new FakeSupabase({
    daily_plan_items: [
      {
        id: 'item-1',
        plan_id: 'plan-1',
        client_workspace_id: WS,
        kind: 'pick',
        position: 1,
        headline: 'Dubai port fees rise',
        execution_status: 'queued',
        material,
      },
    ],
    daily_plan_events: [],
  })
}

const candidate = {
  status: 'candidate',
  source_account: 'gulfnews',
  source_post_url: 'https://www.instagram.com/gulfnews/reel/abc/',
  credit_line: 'Clip: @gulfnews',
}

function footageOf(db: FakeSupabase): Record<string, unknown> {
  const material = db.row('daily_plan_items', 'item-1')?.material as { footage?: Record<string, unknown> }
  return material.footage ?? {}
}

describe('supplying a clip keeps whose clip it is (ENG-534)', () => {
  it('KEEPS the candidate’s owner, permalink and credit when the supply names nobody', async () => {
    const db = itemWith({ facts_available: ['fees rose 12 percent'], footage: candidate })

    const result = await supplyItemFootage(fakeClient(db), {
      itemId: 'item-1',
      workspaceId: WS,
      actorUserId: ACTOR,
      clipUrl: 'https://cdn.example.com/clip.mp4',
      licenceNote: 'the client has written permission',
    })

    expect(result.ok).toBe(true)
    const footage = footageOf(db)
    expect(footage).toMatchObject({
      status: 'supplied',
      clip_url: 'https://cdn.example.com/clip.mp4',
      licence_note: 'the client has written permission',
      // The three fields that used to be destroyed.
      source_account: 'gulfnews',
      source_post_url: 'https://www.instagram.com/gulfnews/reel/abc/',
      credit_line: 'Clip: @gulfnews',
      supplied_by: ACTOR,
    })

    // The end of the chain, and the reason any of this matters: the clearance gate can now be asked
    // for a SUPPLIED clip with an owner, instead of refusing it for having none.
    expect(footageRequestFrom(footage)).toMatchObject({
      ok: true,
      supplied: { clipUrl: 'https://cdn.example.com/clip.mp4', ownerHandle: 'gulfnews' },
    })
  })

  it('still preserves the sibling keys of `material`', async () => {
    // `facts_available` is what the morning run established. A wholesale write to `material` takes it
    // with the footage, and the piece is then written from nothing with nothing saying so.
    const db = itemWith({ facts_available: ['fees rose 12 percent'], footage: candidate })
    await supplyItemFootage(fakeClient(db), {
      itemId: 'item-1',
      workspaceId: WS,
      actorUserId: ACTOR,
      clipUrl: 'https://cdn.example.com/clip.mp4',
    })
    expect(db.row('daily_plan_items', 'item-1')?.material).toMatchObject({
      facts_available: ['fees rose 12 percent'],
    })
  })

  it('takes the handle the client typed, and normalises it', async () => {
    const db = itemWith({ footage: { status: 'none' } })

    await supplyItemFootage(fakeClient(db), {
      itemId: 'item-1',
      workspaceId: WS,
      actorUserId: ACTOR,
      clipUrl: 'https://cdn.example.com/clip.mp4',
      ownerHandle: '  @DubaiEye1038 ',
    })

    expect(footageOf(db)).toMatchObject({ status: 'supplied', source_account: 'dubaieye1038' })
    expect(footageRequestFrom(footageOf(db))).toMatchObject({
      ok: true,
      supplied: { ownerHandle: 'dubaieye1038' },
    })
  })

  it('drops the inherited permalink and credit when the supply names a DIFFERENT owner', async () => {
    // A credit line and a permalink belong to the account they were read from. Keeping either beside
    // a new handle would put one author's name under another author's footage.
    const db = itemWith({ footage: candidate })

    await supplyItemFootage(fakeClient(db), {
      itemId: 'item-1',
      workspaceId: WS,
      actorUserId: ACTOR,
      clipUrl: 'https://cdn.example.com/clip.mp4',
      ownerHandle: 'thenationalnews',
    })

    expect(footageOf(db)).toMatchObject({
      source_account: 'thenationalnews',
      source_post_url: null,
      credit_line: null,
    })
  })

  it('keeps the permalink and credit when the supply names the SAME owner', async () => {
    const db = itemWith({ footage: candidate })

    await supplyItemFootage(fakeClient(db), {
      itemId: 'item-1',
      workspaceId: WS,
      actorUserId: ACTOR,
      clipUrl: 'https://cdn.example.com/clip.mp4',
      ownerHandle: '@GulfNews',
    })

    expect(footageOf(db)).toMatchObject({
      source_account: 'gulfnews',
      source_post_url: 'https://www.instagram.com/gulfnews/reel/abc/',
      credit_line: 'Clip: @gulfnews',
    })
  })

  it('records whose clip it is, and whether the client said so, in the audit trail', async () => {
    const db = itemWith({ footage: candidate })
    await supplyItemFootage(fakeClient(db), {
      itemId: 'item-1',
      workspaceId: WS,
      actorUserId: ACTOR,
      clipUrl: 'https://cdn.example.com/clip.mp4',
    })

    const event = db.rows('daily_plan_events').find((row) => row.event_type === 'footage_supplied')
    expect(event?.payload).toMatchObject({
      source_account: 'gulfnews',
      // Inherited, not typed — without this the trail cannot answer "why was it credited to that".
      owner_handle_supplied: false,
    })
  })

  it('refuses once the piece is already being made', async () => {
    const db = itemWith({ footage: candidate })
    db.rows('daily_plan_items')[0].execution_status = 'making'

    const result = await supplyItemFootage(fakeClient(db), {
      itemId: 'item-1',
      workspaceId: WS,
      actorUserId: ACTOR,
      clipUrl: 'https://cdn.example.com/clip.mp4',
      ownerHandle: 'gulfnews',
    })

    expect(result).toEqual({ ok: false, reason: 'too_late' })
    // And nothing was written: a clip recorded onto a piece already rendering is a promise the render
    // will not keep.
    expect(footageOf(db)).toMatchObject({ status: 'candidate' })
  })
})
