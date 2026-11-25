/**
 * @vitest-environment node
 *
 * ENG-2320: a remake keeps the post caption saved on the ad it remakes. The loop, its Supabase store, the
 * live remake start, the brand filing and the caption save and read are the real ones, on an in-memory
 * database. Only the paid steps (the video start, the AI check, the caption writer) are fakes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const startVideo = vi.hoisted(() => vi.fn())
vi.mock('@/lib/mcp/start-media', () => ({ startVideo }))
vi.mock('@/lib/agent/media-bridge', () => ({ linkGenerationToWorkspace: async () => ({ linked: true }) }))

import { enqueueAutoCheck, runAutoCheck, type AutoCheckDeps } from '@/lib/ads/auto-check-ad'
import { keepBrandWorkspace, liveAutoCheckDeps } from '@/lib/ads/auto-check-live'
import { AD_CHECK_IDS, type AdReview } from '@/lib/ads/ad-review'
import { saveAutomationPostCaption } from '@/lib/ads/automation-post-caption'
import { NO_CAPTION_RULES } from '@/lib/mcp/post-it-caption'
import { adPostCaption, copyAdPostCaption, saveAdPostCaption } from '@/lib/social/ad-post-caption'

const AD = '11111111-1111-4111-8111-111111111111'
const OWNER = '22222222-2222-4222-8222-222222222222'
const BRAND = '33333333-3333-4333-8333-333333333333'
const CAPTION = 'For anyone who keeps Sunday on the table all week.\n\nSave it or send it to someone.'
const BEATS = [{ role: 'hook' as const, startSec: 0, endSec: 2, text: 'Sunday, on the table.' }]

type Row = Record<string, unknown>
const DRAFTS = 'creator_video_social_drafts'
const VIDEOS = 'ai_video_generations'
const KEYS: Record<string, string> = { [DRAFTS]: 'generation_id', ad_auto_checks: 'generation_id' }

/** Just enough of the Supabase client for these four tables. `broken` makes one table's calls error. */
function memoryDb() {
  const tables: Record<string, Row[]> = { [VIDEOS]: [], [DRAFTS]: [], ad_auto_checks: [], ad_auto_check_remakes: [] }
  const broken = new Set<string>()
  /** Videos whose draft the database refuses. */
  const refused = new Set<string>()
  const client = {
    from(name: string) {
      const rows = tables[name]
      const filters: Array<(row: Row) => boolean> = []
      let patch: Row | null = null
      const run = () => {
        if (broken.has(name)) return { data: null, error: { message: `${name} is down` } }
        const found = rows.filter((row) => filters.every((fn) => fn(row)))
        if (patch) for (const row of found) Object.assign(row, patch)
        return { data: found.map((row) => ({ ...row })), error: null }
      }
      const query = {
        select: () => query,
        order: () => query,
        limit: () => query,
        or: () => query,
        eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return query },
        in(column: string, values: unknown[]) { filters.push((row) => values.includes(row[column])); return query },
        is(column: string, value: unknown) { filters.push((row) => (row[column] ?? null) === value); return query },
        not(column: string, _op: string, value: unknown) { filters.push((row) => (row[column] ?? null) !== value); return query },
        update(next: Row) { patch = next; return query },
        async insert(next: Row) { rows.push({ created_at: new Date().toISOString(), ...next }); return { error: null } },
        async upsert(next: Row, options: { ignoreDuplicates?: boolean }) {
          if (broken.has(name)) return { error: { message: `${name} is down` } }
          if (refused.has(String(next[KEYS[name]]))) return { error: { message: 'refused' } }
          const existing = rows.find((row) => row[KEYS[name]] === next[KEYS[name]])
          if (!existing) rows.push({ ...next })
          else if (!options.ignoreDuplicates) Object.assign(existing, next)
          return { error: null }
        },
        async maybeSingle() {
          const { data, error } = run()
          return { data: data?.[0] ?? null, error }
        },
        then(resolve: (value: unknown) => unknown) { return Promise.resolve(run()).then(resolve) },
      }
      return query
    },
  }
  return { client: client as unknown as SupabaseClient, tables, broken, refused }
}

function video(id: string): Row {
  return {
    id, publisher_id: OWNER, client_workspace_id: null, status: 'completed',
    reupload_status: 'completed', storage_path: `${OWNER}/${id}.mp4`,
    options: { adCaptions: { status: 'ready', beats: BEATS } },
  }
}

function hookFails(): AdReview {
  const checks = Object.fromEntries(AD_CHECK_IDS.map((id) => [id, { pass: id !== 'hook', reason: 'weak opening' }])) as AdReview['checks']
  return {
    v: 6, promptHash: 'h', checks, overall: 'fail', reason: '', durationSeconds: 15, hasAudio: true,
    platform: 'tiktok', costUsd: 0.006, model: 'm', attempts: 1,
  }
}

type Db = ReturnType<typeof memoryDb>

/** One ad started by an automation: its video row under the brand, and its queued check. */
async function startedAd(): Promise<Db> {
  const db = memoryDb()
  db.tables[VIDEOS].push({ ...video(AD), client_workspace_id: BRAND })
  await enqueueAutoCheck(db.client, { generationId: AD, publisherId: OWNER, startInput: { prompt: 'A bouquet ad.' }, beats: BEATS })
  Object.assign(db.tables.ad_auto_checks[0], { status: 'waiting', platform: 'tiktok', results: [], remakes: 0, check_errors: 0, spent_cents: 0 })
  startVideo.mockImplementation(async () => {
    const id = `remake-${db.tables[VIDEOS].length}`
    db.tables[VIDEOS].push(video(id))
    return { text: 'Video started.', item: { id } }
  })
  return db
}

/** ENG-2303: the automation writes the instruction's caption on the ad it started. */
function automationSavesCaption(db: Db, write = async () => ({ ok: true as const, caption: CAPTION })) {
  return saveAutomationPostCaption(db.client, {
    generationId: AD, workspaceId: BRAND, caption: { rules: 'Who it is for.' }, product: 'The Sunday Bunch', voice: null,
  }, { loadRules: async () => NO_CAPTION_RULES, write })
}

/** One step of the loop: the current file fails its check, so it is remade. */
async function failAndRemake(db: Db): Promise<string> {
  const deps: AutoCheckDeps = {
    ...liveAutoCheckDeps(db.client),
    mode: 'remake',
    review: async () => hookFails(),
    format: () => ({ text: 'This ad did not pass.', data: {} as never }),
    isStaff: async () => true,
    quoteRemake: () => 100,
    alert: async () => {},
  }
  // The captions of the file being checked are burned by the caption job.
  for (const row of db.tables[VIDEOS]) row.options = { adCaptions: { status: 'ready', beats: BEATS } }
  return runAutoCheck(deps, AD)
}

const captionsOf = (db: Db, ids: string[]) => Promise.all(ids.map((id) => adPostCaption(db.client, id)))
const draftFor = (db: Db, id: string) => db.tables[DRAFTS].find((row) => row.generation_id === id)

beforeEach(() => startVideo.mockReset())

describe('ENG-2320: a remake keeps the post caption of the ad it remakes', () => {
  it('caption saved before the remake: every remake posts with it', async () => {
    const db = await startedAd()
    expect(await automationSavesCaption(db)).toEqual({ saved: true })
    expect(await failAndRemake(db)).toBe('remade')
    expect(await failAndRemake(db)).toBe('remade')
    expect(await captionsOf(db, [AD, 'remake-1', 'remake-2'])).toEqual([CAPTION, CAPTION, CAPTION])
    expect(draftFor(db, 'remake-2')).toMatchObject({ publisher_id: OWNER, caption: CAPTION, platforms: [], cover_path: null })
  })

  it('caption saved after the remakes started (a late retry of the run): they get it too', async () => {
    const db = await startedAd()
    expect(await failAndRemake(db)).toBe('remade')
    expect(await failAndRemake(db)).toBe('remade')
    expect(await automationSavesCaption(db)).toEqual({ saved: true })
    expect(await captionsOf(db, [AD, 'remake-1', 'remake-2'])).toEqual([CAPTION, CAPTION, CAPTION])
  })
})

describe('ENG-2320: later versions and repairs', () => {
  it('a second remake keeps the caption a person fixed on the first, not the original one', async () => {
    const db = await startedAd()
    await automationSavesCaption(db)
    await failAndRemake(db)
    await saveAdPostCaption(db.client, 'remake-1', 'A person fixed this.', BRAND)
    await failAndRemake(db)
    expect(await captionsOf(db, [AD, 'remake-1', 'remake-2'])).toEqual([CAPTION, 'A person fixed this.', 'A person fixed this.'])
  })

  it('falls back to the original when the first remake has no caption, and never copies from itself', async () => {
    const db = await startedAd()
    await failAndRemake(db)
    await saveAdPostCaption(db.client, AD, CAPTION, BRAND)
    await failAndRemake(db)
    expect(await captionsOf(db, ['remake-2'])).toEqual([CAPTION])
    await keepBrandWorkspace(db.client, OWNER, AD, 'remake-2')
    expect(await captionsOf(db, ['remake-2'])).toEqual([CAPTION])
  })

  it('a retry repairs a copy that was cut off after the caption was saved, without writing it again', async () => {
    const db = await startedAd()
    await failAndRemake(db)
    await saveAdPostCaption(db.client, AD, CAPTION, BRAND)
    const write = vi.fn(async () => ({ ok: true as const, caption: 'Another caption.' }))
    expect(await automationSavesCaption(db, write)).toEqual({ saved: false })
    expect(write).not.toHaveBeenCalled()
    expect(await captionsOf(db, [AD, 'remake-1'])).toEqual([CAPTION, CAPTION])
  })

  it('a failed copy to the first remake does not skip the second', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = await startedAd()
    await failAndRemake(db)
    await failAndRemake(db)
    db.refused.add('remake-1')
    expect(await automationSavesCaption(db)).toEqual({ saved: true })
    expect(draftFor(db, 'remake-1')).toBeUndefined()
    expect(draftFor(db, 'remake-2')).toMatchObject({ caption: CAPTION })
    const misses = quiet.mock.calls.filter(([message]) => String(message).includes('caption was not copied to the remakes'))
    expect(misses).toHaveLength(1)
    quiet.mockRestore()
  })
})

describe('ENG-2320: what the copy never does', () => {
  it('never replaces a caption a person wrote on the remake, in either order, and is safe to repeat', async () => {
    const db = await startedAd()
    await failAndRemake(db)
    await saveAdPostCaption(db.client, 'remake-1', 'A person wrote this.', BRAND)
    await automationSavesCaption(db)
    await keepBrandWorkspace(db.client, OWNER, AD, 'remake-1')
    await keepBrandWorkspace(db.client, OWNER, AD, 'remake-1')
    expect(await captionsOf(db, ['remake-1'])).toEqual(['A person wrote this.'])
    expect(db.tables[DRAFTS]).toHaveLength(2)
  })

  it('saves nothing when the ad has no saved caption: the remake keeps its on-screen lines', async () => {
    const db = await startedAd()
    await failAndRemake(db)
    expect(db.tables[DRAFTS]).toEqual([])
    expect(await captionsOf(db, ['remake-1'])).toEqual(['Sunday, on the table.'])
  })

  it('never crosses a brand or an owner', async () => {
    const db = await startedAd()
    await automationSavesCaption(db)
    db.tables[VIDEOS].push(
      { ...video('other-brand'), client_workspace_id: '44444444-4444-4444-8444-444444444444' },
      { ...video('other-owner'), client_workspace_id: BRAND, publisher_id: '55555555-5555-4555-8555-555555555555' },
    )
    expect(await copyAdPostCaption(db.client, AD, 'other-brand', BRAND)).toBe(false)
    expect(await copyAdPostCaption(db.client, AD, 'other-owner', BRAND)).toBe(false)
    expect(await copyAdPostCaption(db.client, AD, 'gone', BRAND)).toBe(false)
    expect(db.tables[DRAFTS]).toHaveLength(1)
  })

  it('a copy that fails never fails the remake, starts it again, or undoes the saved caption', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = await startedAd()
    db.broken.add(DRAFTS)
    expect(await failAndRemake(db)).toBe('remade')
    expect(startVideo).toHaveBeenCalledOnce()
    expect(db.tables[VIDEOS].find((row) => row.id === 'remake-1')).toMatchObject({ client_workspace_id: BRAND })
    db.broken.clear()
    db.broken.add('ad_auto_check_remakes')
    expect(await automationSavesCaption(db)).toEqual({ saved: true })
    expect(draftFor(db, AD)).toMatchObject({ caption: CAPTION })
    quiet.mockRestore()
  })
})
