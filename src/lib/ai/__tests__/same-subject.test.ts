// @vitest-environment node
/** ENG-1303 — a page corroborating a social post must be about the post's own subject. */
import { describe, expect, it, vi } from 'vitest'

import { sameSubjectPages } from '../same-subject'

const post = { author: 'Videoclaw', text: 'AI video creation is getting more powerful. That is why I built Videoclaw. Today we launch.' }
const pages = [
  { url: 'https://www.einpresswire.com/videoclaw-launch', title: 'Videoclaw launches AI video agent', excerpt: 'Videoclaw, the AI video agent…' },
  { url: 'https://www.medeo.app/video-generator/ai-viral-video-generator', title: 'AI Viral Video Generator: Turn Trends Into Your Next Video', excerpt: 'Medeo turns trends into videos…' },
]
const reply = (body: unknown) => ({ content: JSON.stringify(body), finishReason: 'stop', model: 'm', usage: null, costUsd: 0, requestId: 'r' })

describe('sameSubjectPages', () => {
  it('keeps the page about Videoclaw, drops the generic AI-video page (staging, 14 Oct)', async () => {
    const call = vi.fn(async () => reply({ pages: [{ index: 0, same: true }, { index: 1, same: false }] }))
    expect(await sameSubjectPages([post], pages, call as never)).toEqual({ same: [true, false], judged: true })
    const [system, user] = call.mock.calls[0] as unknown as [string, string]
    expect(system).toMatch(/SAME specific subject/)
    expect(user).toMatch(/<post>[\s\S]*built Videoclaw/)
    expect(user).toMatch(/<page>[\s\S]*medeo\.app/)
  })

  it('several pasted posts: a page about any of them stays', async () => {
    const call = vi.fn(async () => reply({ pages: [{ index: 0, same: true }, { index: 1, same: true }] }))
    await sameSubjectPages([post, { author: 'Medeo', text: 'Medeo launches its viral video generator.' }], pages, call as never)
    expect(String((call.mock.calls[0] as unknown[])[1]).match(/<post>/g)).toHaveLength(2)
  })

  it('a page the answer leaves out is not the same subject', async () => {
    const call = vi.fn(async () => reply({ pages: [{ index: 0, same: true }] }))
    expect((await sameSubjectPages([post], pages, call as never)).same).toEqual([true, false])
  })

  it('a failed or empty judgement keeps every page (the topic judge already passed them)', async () => {
    expect(await sameSubjectPages([post], pages, vi.fn(async () => { throw new Error('down') }) as never)).toEqual({ same: [true, true], judged: false })
    expect((await sameSubjectPages([post], pages, vi.fn(async () => reply({ nope: 1 })) as never)).same).toEqual([true, true])
    expect((await sameSubjectPages([post], [], vi.fn() as never)).same).toEqual([])
    // No time left before the research deadline: not asked, every page kept.
    const late = vi.fn()
    expect((await sameSubjectPages([post], pages, late as never, 2_000)).same).toEqual([true, true])
    expect(late).not.toHaveBeenCalled()
  })
})
