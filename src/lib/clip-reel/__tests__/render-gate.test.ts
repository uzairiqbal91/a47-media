/** ENG-1154 — renders on one instance queue up instead of sharing the CPU. */
import { describe, expect, it } from 'vitest'

import { withRenderSlot } from '../render-gate'

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('withRenderSlot', () => {
  it('runs renders one at a time, in the order they asked', async () => {
    const log: string[] = []
    let running = 0
    let most = 0
    const job = (name: string) => withRenderSlot(10_000, async () => {
      running += 1
      most = Math.max(most, running)
      log.push(`start ${name}`)
      await sleep(15)
      log.push(`end ${name}`)
      running -= 1
      return name
    })
    expect(await Promise.all([job('a'), job('b'), job('c')])).toEqual(['a', 'b', 'c'])
    expect(most).toBe(1)
    expect(log).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c'])
  })

  it('a render that throws still lets the next one go', async () => {
    const first = withRenderSlot(10_000, async () => { await sleep(5); throw new Error('boom') })
    const second = withRenderSlot(10_000, async () => 'ok')
    await expect(first).rejects.toThrow('boom')
    expect(await second).toBe('ok')
  })

  it('stops waiting after maxWaitMs and renders anyway', async () => {
    let releaseStuck!: () => void
    const stuck = withRenderSlot(10_000, () => new Promise<string>((resolve) => { releaseStuck = () => resolve('stuck') }))
    const started = Date.now()
    const next = await withRenderSlot(20, async () => 'went ahead')
    expect(next).toBe('went ahead')
    expect(Date.now() - started).toBeLessThan(1_000)
    releaseStuck()
    expect(await stuck).toBe('stuck')
  })
})
