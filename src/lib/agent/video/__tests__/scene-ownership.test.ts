import { beforeEach, describe, expect, it, vi } from 'vitest'

import { unusableScenes, unusableScenesMessage, generationBelongs } from '@/lib/agent/video/scene-ownership'
import type { StoryboardSection } from '@/lib/agent/video/build-storyboard'

const BASE = 'https://proj.supabase.co'
const file = (owner: string, name: string) => `${BASE}/storage/v1/object/public/ai_videos/${owner}/${name}`

function db(answers: { run?: unknown; runError?: boolean; gens?: unknown[]; genError?: boolean }) {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {}
      Object.assign(b, {
        select: () => b,
        eq: () => b,
        in: async () => answers.genError ? { data: null, error: { message: 'down' } } : { data: answers.gens ?? [], error: null },
        maybeSingle: async () => answers.runError ? { data: null, error: { message: 'down' } } : { data: answers.run === undefined ? { publisher_id: 'owner' } : answers.run, error: null },
      })
      void table
      return b
    },
  } as never
}

const section = (over: Partial<StoryboardSection>): StoryboardSection => ({
  title: 't', duration: 6, narration: '', image_prompt: '', render_status: 'completed',
  generation_id: 'gen', clip_url: file('owner', 'gen.mp4'), narration_url: null, ...over,
})
const check = (client: never, ...sections: StoryboardSection[]) => unusableScenes(client, { runId: 'run', workspaceId: 'ws', sections })
const gen = (publisher_id: string, client_workspace_id: string | null = null, id = 'gen') => ({ id, publisher_id, client_workspace_id })

beforeEach(() => { vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', BASE) })

describe('generationBelongs', () => {
  it.each([
    ['the run owner', gen('owner'), true],
    ['a colleague in the workspace', gen('colleague', 'ws'), true],
    ['another person elsewhere', gen('stranger', 'other'), false],
    ['another person with no workspace', gen('stranger'), false],
    ['a row with no owner', { publisher_id: null, client_workspace_id: null }, false],
  ])('%s', (_name, row, expected) => expect(generationBelongs(row, 'owner', 'ws')).toBe(expected))

  it('a run with no owner matches nobody by accident', () => {
    expect(generationBelongs({ publisher_id: null, client_workspace_id: null }, null, 'ws')).toBe(false)
  })
})

describe('unusableScenes (ENG-2383)', () => {
  it('passes the owner\'s clips and a colleague\'s retry with its narration', async () => {
    expect(await check(db({ gens: [gen('owner'), gen('colleague', 'ws', 'gen-2')] }),
      section({ narration_url: file('owner', 'n.wav') }),
      section({ generation_id: 'gen-2', clip_url: file('colleague', 'gen-2.mp4'), narration_url: file('colleague', 'n.wav') }),
    )).toEqual([])
  })

  it.each([
    ['somebody else\'s video', [gen('stranger', 'other')], {}],
    ['a clip address in somebody else\'s folder', [gen('owner')], { clip_url: file('stranger', 'x.mp4') }],
    ['a narration address in somebody else\'s folder', [gen('owner')], { narration_url: file('stranger', 'x.wav') }],
    ['an address that climbs out', [gen('owner')], { clip_url: file('owner', '..%2fstranger/x.mp4') }],
    ['no video id and somebody else\'s address', [], { generation_id: null, clip_url: file('stranger', 'x.mp4') }],
  ])('refuses %s', async (_name, gens, over) => {
    expect(await check(db({ gens }), section({ render_status: 'failed' }), section(over))).toEqual([{ index: 1, reason: 'foreign' }])
  })

  it('says a deleted library video is missing, not somebody else\'s', async () => {
    const scenes = await check(db({ gens: [gen('stranger', 'other', 'gen-2')] }), section({}), section({ generation_id: 'gen-2' }))
    expect(scenes).toEqual([{ index: 0, reason: 'missing' }, { index: 1, reason: 'foreign' }])
    expect(unusableScenesMessage(scenes!)).toBe('scene 2 uses a video from outside this workspace; scene 1 uses a video that no longer exists')
    expect(unusableScenesMessage([{ index: 0, reason: 'missing' }, { index: 2, reason: 'missing' }])).toBe('scenes 1, 3 use videos that no longer exist')
  })

  it('looks only at scenes that would be stitched', async () => {
    expect(await check(db({ runError: true }), section({ render_status: 'failed' }), section({ clip_url: null }))).toEqual([])
  })

  it.each([
    ['the run', { runError: true }],
    ['a run that is gone', { run: null }],
    ['the videos', { genError: true }],
  ])('is null, never a pass, when it cannot read %s', async (_name, answers) => {
    expect(await check(db(answers), section({}))).toBeNull()
  })
})
