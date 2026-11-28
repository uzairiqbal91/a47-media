/**
 * ENG-2244 (27 Nov) — the STYLE / LAYOUT examples' own time, before a slide's paint clock starts.
 *
 * Its own module, free of the ladder's image stack, so a renderer test that stands the ladder in
 * still runs the real wait. `generate-graphic-image.ts` reads its two rules (`isStyleLike`,
 * `preparedCleanly`) from here, so the wait and the ladder judge a preparation the same way.
 */
import type { PreparedReference, ReferencePrewarm } from './generate-graphic-image'
import type { CostAttribution } from './usage-meter'

/** The only thing a label changes about preparation: a style/layout reference is face-masked, and
 *  described when asked. Every other label (content, logo, none) is prepared the same way. */
export const isStyleLike = (label: string | undefined) => label === 'style' || label === 'layout'

/** A preparation that fully worked. Anything less is not handed to a consumer that arrives later. */
export function preparedCleanly(prepared: PreparedReference): boolean {
  return prepared.trace.status === 'loaded'
    && !prepared.trace.faceScanFailed
    && !prepared.trace.styleDescriptionFailed
}

/**
 * Andre's rule: wait longer for the style examples rather than paint without them. On production a
 * slide's examples (the deck anchor above all: a fresh picture, described and face-scanned on every
 * render) took 53–122 s in a slow vision hour, and that came out of the paint's own budget: deck
 * 99e4cbb8 waited 63–75 s and its painter then ran out of time at 120 s. This waits, up to
 * `allowanceMs`, for the render's shared preparations of these references to finish cleanly, so the
 * ladder takes them ready and the paint keeps its whole budget. A preparation that ended unclean
 * (dropped, or its description or face scan failed) is started once more, shared by every slide.
 *
 * Changes nothing about what is painted: the ladder takes the same preparations it would have
 * joined. What is not ready when the allowance runs out, the ladder waits for on its own clock, as
 * before (ENG-2060's cut, the reduced retry). Returns at once when nothing is still preparing, so a
 * normal slide is not slower. Never rejects.
 */
/** The preparations each render's waits started (a prewarm is one render's): at most one per reference. */
const restartedByRender = new WeakMap<ReferencePrewarm, Set<string>>()

export async function awaitPreparedReferences(
  prewarm: ReferencePrewarm | undefined,
  references: Array<{ url: string; label: string | undefined }>,
  options: {
    describeStyle: boolean
    allowanceMs: number
    /** The run the reads it starts are spent on (ENG-1141), as the ladder's own would have been. */
    attribution?: CostAttribution
  },
): Promise<{ waitedMs: number; ready: boolean }> {
  const startedAt = Date.now()
  const styleLike = references.filter((reference) => reference.url && isStyleLike(reference.label))
  if (!prewarm || options.allowanceMs <= 0 || styleLike.length === 0) return { waitedMs: 0, ready: styleLike.length === 0 }
  const endsAt = startedAt + options.allowanceMs
  let restarted = restartedByRender.get(prewarm)
  if (!restarted) {
    restarted = new Set()
    restartedByRender.set(prewarm, restarted)
  }
  const settledBy = (pending: Promise<PreparedReference>) => new Promise<PreparedReference | undefined>((resolve) => {
    const timer = setTimeout(() => resolve(undefined), Math.max(0, endsAt - Date.now()))
    pending.then((prepared) => { clearTimeout(timer); resolve(prepared) }, () => { clearTimeout(timer); resolve(undefined) })
  })
  const one = async ({ url, label }: { url: string; label: string | undefined }): Promise<boolean> => {
    // The first look, and at most one shared preparation again after an unclean one.
    for (let round = 0; round < 2; round += 1) {
      let pending = prewarm.take(url, label, options.describeStyle)
      // Not preparing (never warmed, or its warm-up ended unclean): start the render's shared one, ONCE
      // per render whichever slide asks first, so a reference that keeps failing costs one more try,
      // never one per slide. A reference only the prewarm serves (a pre-keyed photo window) is never fetched.
      const key = `${options.describeStyle ? 'described' : 'plain'} ${url}`
      if (!pending && !restarted.has(key) && /^https?:\/\//i.test(url) && !prewarm.servesOnly?.(url)) {
        restarted.add(key)
        prewarm.warm([url], label === 'layout' ? 'layout' : 'style', {
          describeStyle: options.describeStyle,
          ...(options.attribution ? { attribution: options.attribution } : {}),
        })
        pending = prewarm.take(url, label, options.describeStyle)
      }
      if (!pending || Date.now() >= endsAt) return false
      const prepared = await settledBy(pending)
      if (!prepared) return false
      if (preparedCleanly(prepared)) return true
    }
    return false
  }
  const ready = (await Promise.all(styleLike.map(one))).every(Boolean)
  return { waitedMs: Date.now() - startedAt, ready }
}
