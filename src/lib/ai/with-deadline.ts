/**
 * Race `work` against a deadline. The loser's timer is cleared when the race settles, so a won
 * race leaves nothing armed; the timer is also unref'd so a lost race never keeps the process
 * alive. One helper for the graphic ladder and the infographic path, which used to carry a copy
 * each (ENG-616).
 */
export function withDeadline<T>(work: Promise<T>, ms: number, label: string, suffix = 'exceeded the image budget'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} ${suffix}`)), ms)
      if (typeof timer.unref === 'function') timer.unref()
    }),
  ]).finally(() => { if (timer !== undefined) clearTimeout(timer) })
}
