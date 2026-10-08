/**
 * ENG-1154 — one reel render at a time on this server instance.
 *
 * A morning starts its videos together: `dispatchReelPrep` POSTs one request per reel at once, and on
 * Fluid Compute those requests often land on the SAME instance and share its CPU. A render alone takes
 * ~35 s; three at once took 48–64 s each on 7 Oct and 105 s+ on 8 Oct, when two of A47 News's three
 * were killed at the 120 s ffmpeg limit. Queued, the three finish in ~35 s each, one after another.
 *
 * The queue is per instance (module state) — requests on other instances do not share a CPU and do
 * not wait. A waiter gives up waiting after `maxWaitMs` and renders anyway, so a stuck render ahead of
 * it can never cost a video its whole slot.
 */
let tail: Promise<void> = Promise.resolve()

export async function withRenderSlot<T>(maxWaitMs: number, render: () => Promise<T>): Promise<T> {
  const ahead = tail
  let release!: () => void
  const mine = new Promise<void>((resolve) => { release = resolve })
  tail = mine
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      ahead,
      new Promise<void>((resolve) => { timer = setTimeout(resolve, Math.max(0, maxWaitMs)) }),
    ])
  } finally {
    clearTimeout(timer)
  }
  try {
    return await render()
  } finally {
    release()
  }
}
