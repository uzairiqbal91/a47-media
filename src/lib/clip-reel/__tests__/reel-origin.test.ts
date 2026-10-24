// @vitest-environment node
/**
 * ENG-1181 — the morning never touches a chat reel: the morning maker's claim and the card notice
 * read morning reels only (a chat reel has no plan and no card).
 */
import { describe, expect, it } from 'vitest'

import { claimReel } from '../reel-store'
import { notifyUnannouncedVideoPlans } from '@/lib/editorial/reel-card-notice'
import { dropAlreadyReposted } from '@/lib/editorial/morning-videos'

function recorder(rows: Record<string, unknown[]> = {}) {
  const eqs: Array<[string, string, unknown]> = []
  const svc = {
    from(table: string) {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      for (const name of ['select', 'update', 'gte', 'limit', 'in', 'is']) chain[name] = self
      chain.eq = (column: string, value: unknown) => { eqs.push([table, column, value]); return chain }
      chain.maybeSingle = async () => ({ data: null, error: null })
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows[table] ?? [], error: null })
      return chain
    },
  }
  return { svc: svc as never, eqs }
}

describe('morning reels only', () => {
  it('the morning maker never claims a chat reel', async () => {
    const { svc, eqs } = recorder()
    await claimReel(svc, 'reel-1', new Date())
    expect(eqs).toContainEqual(['editorial_reels', 'origin', 'morning'])
  })

  it('the card notice never reads a chat reel', async () => {
    const { svc, eqs } = recorder()
    expect(await notifyUnannouncedVideoPlans(svc, new Date())).toBe(0)
    expect(eqs).toContainEqual(['editorial_reels', 'origin', 'morning'])
  })
})

describe('repost memory', () => {
  it('a chat reel keeps its clip out of the morning only once it is made', async () => {
    const video = (id: string) => ({ id, postUrl: `https://www.instagram.com/reel/${id}/`, account: '@a', platform: 'instagram' }) as never
    const { svc } = recorder({
      editorial_reels: [
        { source_post_url: 'https://www.instagram.com/reel/made/', origin: 'chat', status: 'ready' },
        { source_post_url: 'https://www.instagram.com/reel/failed/', origin: 'chat', status: 'failed' },
        { source_post_url: 'https://www.instagram.com/reel/morning/', origin: 'morning', status: 'failed' },
      ],
    })
    const kept = await dropAlreadyReposted(svc, 'ws-1', [video('made'), video('failed'), video('morning'), video('new')], new Date())
    expect(kept.map((v: { id: string }) => v.id)).toEqual(['failed', 'new'])
  })

  it('ENG-1617 (review) — the clean copy a reel was made from is remembered too, and a YouTube video under either spelling', async () => {
    const { svc } = recorder({
      editorial_reels: [{ source_post_url: 'https://www.instagram.com/reel/credited/', origin: 'morning', status: 'ready', copy_url: 'https://x.com/creator/status/1111111111111111111' }],
      editorial_video_candidates: [{ post_url: 'https://www.youtube.com/shorts/aaaaaaaaaa1', copy_url: null }],
    })
    const at = (id: string, postUrl: string) => ({ id, postUrl, account: '@a', platform: 'instagram' }) as never
    const kept = await dropAlreadyReposted(svc, 'ws-1', [
      at('copy', 'https://x.com/creator/status/1111111111111111111'),
      at('watch', 'https://www.youtube.com/watch?v=aaaaaaaaaa1'),
      at('new', 'https://www.youtube.com/watch?v=bbbbbbbbbb2'),
    ], new Date())
    expect(kept.map((v: { id: string }) => v.id)).toEqual(['new'])
  })
})
