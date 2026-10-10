import { unreadableArticlePublisher } from '@/lib/feed/known-publishers'

import type { MorningPack } from './morning-pack'
import type { ValidatedPlan } from './morning-validate'
import { distinctOwners, judgeOutlets, outletHost, outletKey, type OutletJudgement } from './outlet-reputability'
import {
  findTwoReputableSources,
  isMajorOutlet,
  isPopularWatchStory,
  isSubjectsOwnWebsite,
  type SourceEngine,
  type TwoSourceDeps,
} from './two-source-search'
import type { ItemMaterial, PlanItemDraft, PlanSource } from './types'

/**
 * ENG-1025 — the guarantee, in code: no pick or backup ships without one MAJOR outlet or TWO separate
 * REPUTABLE ones — or, for a popular watch-list post (6 Oct, `isPopularWatchStory`), one reputable one.
 *
 * Every source on every chosen item is judged (`outlet-reputability.ts` — mostly rule hits and
 * remembered verdicts, so usually no model call), and only reputable, openable outlets count. A
 * `watch_list` candidate arrives with two already. A feed article arrives with one — its own
 * publication — so each chosen item still short of two gets ONE search for reputable reports of the
 * same story; found → the item's sources BECOME those reputable reports (an unreputable feed article
 * is dropped from them rather than cited beside them). Not found → the item is passed over at G2 with
 * a plain reason, and the first backup that clears the same bar takes its slot.
 *
 * ⚠ An OUTAGE is not a quiet day. When the search itself was unavailable, the passed-over reason and
 * the thin-day sentence say so — a client must never read "nothing had been reported" because our
 * search provider was down.
 */

export const TWO_SOURCE_GATE = 'G2'
export const ONE_OUTLET_REASON =
  'No major news outlet, or two reputable ones (one, for a popular watch-list post), had reported this by the morning.'
export const SEARCH_DOWN_REASON =
  'The news search was unavailable this morning, so a second reputable outlet could not be checked.'
/** The gate's searches run all at once (at most picks + backups), so its worst case is one round. */
export const TWO_SOURCE_GATE_POOL = 8

export interface TwoSourceGateResult {
  plan: ValidatedPlan
  searched: number
  dropped: number
  searchUnavailable: boolean
}

/**
 * ENG-1025 follow-up (Andre, 6 Oct) — a watch-list item popular enough to stand on ONE reputable
 * outlet. Read from the item's own `material`, which records the accounts and best engagement the
 * morning saw; the same {@link isPopularWatchStory} the pre-model check asks.
 */
function isPopularWatchItem(item: PlanItemDraft): boolean {
  const material = item.material as ItemMaterial | undefined
  if (material?.story_from !== 'watch_list' || !material.watch_list) return false
  return isPopularWatchStory(material.watch_list.accounts.length, material.watch_list.top_engagement)
}

/**
 * One major outlet, or two separate reputable ones (Andre, 5 Oct — see `TwoSourceResult.qualifies`),
 * or one reputable outlet behind a popular watch-list post (6 Oct).
 */
function isSourced(item: PlanItemDraft, judged: Map<string, OutletJudgement>): boolean {
  const sources = item.sources
  // ENG-1078 — two outlets of one owner count once.
  const reputable = distinctOwners(reputableOutlets(sources, judged))
  if (reputable >= 2) return true
  if (reputable >= 1 && isPopularWatchItem(item)) return true
  if (isCarriedByTwoWebsites(item, judged)) return true
  return sources.some((source) => {
    const verdict = judged.get(outletHost(source.url) ?? '')
    return verdict?.verdict === 'reputable' && isMajorOutlet(verdict.basis) && !unreadableArticlePublisher(source.url)
  })
}

/**
 * ENG-1070 — a watch-list item the morning found on two independent WEBSITES: it stands when its
 * sources are still two separate outlets judged reputable, trusted by this workspace, or `unsure`
 * (the owner is asked on the card, and the item is held until they answer).
 */
function isCarriedByTwoWebsites(item: PlanItemDraft, judged: Map<string, OutletJudgement>): boolean {
  const material = item.material as ItemMaterial | undefined
  if (material?.story_from !== 'watch_list' || material.via_web !== true) return false
  const outlets = new Set<string>()
  for (const source of item.sources) {
    const host = outletHost(source.url)
    const key = outletKey(source.url)
    if (!host || !key || unreadableArticlePublisher(source.url)) continue
    const judgement = judged.get(host)
    if (judgement?.verdict !== 'reputable' && judgement?.verdict !== 'unsure') continue
    // ENG-1216 — the subject's or organiser's own site is its publicity, not an independent website.
    // Asked of the item's HEADLINE, never a source's own title (a masthead names itself there).
    if (isSubjectsOwnWebsite(source.url, judgement.basis, item.headline)) continue
    outlets.add(key)
  }
  // ENG-1078 — two sites of one owner are one outlet.
  return distinctOwners(outlets) >= 2
}

function reputableOutlets(sources: readonly PlanSource[], judged: Map<string, OutletJudgement>): Set<string> {
  const outlets = new Set<string>()
  for (const source of sources) {
    const host = outletHost(source.url)
    const key = outletKey(source.url)
    if (!host || !key || unreadableArticlePublisher(source.url)) continue
    if (judged.get(host)?.verdict === 'reputable') outlets.add(key)
  }
  return outlets
}

export async function enforceTwoSources(
  plan: ValidatedPlan,
  pack: Pick<MorningPack, 'candidates'>,
  deps: TwoSourceDeps,
): Promise<TwoSourceGateResult> {
  const items = [...plan.picks, ...plan.backups]
  const judged = await judgeOutlets(
    items.flatMap((item) => item.sources.map((source) => ({ url: source.url, title: source.title }))),
    deps.outlets,
  )
  const byUrl = new Map(pack.candidates.map((candidate) => [candidate.url, candidate]))
  const needsSearch = items.filter(
    (item) =>
      item.sources.length > 0
      && !isSourced(item, judged)
      && !byUrl.get(item.sources[0].url)?.secondSourceSearched,
  )

  const { results } = needsSearch.length > 0
    ? await findTwoReputableSources(
      needsSearch.map((item, index) => ({
        key: String(index),
        query: (item.sources[0].title || item.headline).slice(0, 120),
        matchText: `${item.sources[0].title} ${item.headline}`,
        known: item.sources.map((source) => ({ url: source.url, title: source.title, publishedAt: source.published_at ?? null })),
        popular: isPopularWatchItem(item),
      })),
      { ...deps, pool: TWO_SOURCE_GATE_POOL },
    )
    : { results: new Map() }

  const completed = new Map<PlanItemDraft, PlanItemDraft>()
  const searchFailed = new Set<PlanItemDraft>()
  needsSearch.forEach((item, index) => {
    const result = results.get(String(index))
    if (result?.searchFailed) searchFailed.add(item)
    if (!result?.qualifies) return
    const feedArticleId = item.sources.find((source) => source.feed_article_id)
    completed.set(item, {
      ...item,
      sources: result.reports.map((report: { url: string; title: string; publisher: string; publishedAt: string | null; foundBy: SourceEngine[] }) => ({
        title: report.title,
        url: report.url,
        publisher: report.publisher,
        published_at: report.publishedAt,
        // The ingested row points at ITS url only — never re-attached to a different outlet's link.
        feed_article_id: feedArticleId && feedArticleId.url === report.url ? feedArticleId.feed_article_id : null,
        // A source the item already carried keeps the record it was written with.
        found_by: item.sources.find((source) => source.url === report.url)?.found_by ?? report.foundBy,
      })),
    })
  })
  // The search reports are judged by construction; carry their verdicts so the check below agrees.
  needsSearch.forEach((item, index) => {
    for (const report of results.get(String(index))?.reports ?? []) {
      const host = outletHost(report.url)
      if (host && !judged.has(host)) judged.set(host, { host, verdict: 'reputable', basis: report.basis, publisher: report.publisher })
    }
  })

  const qualified = (item: PlanItemDraft): PlanItemDraft | null => {
    const done = completed.get(item) ?? item
    return isSourced(done, judged) ? done : null
  }

  const rejected = [...plan.rejected]
  const notes = [...plan.notes]
  const passOver = (item: PlanItemDraft, kind: 'pick' | 'backup') => {
    const down = searchFailed.has(item)
    notes.push(`passed over a ${kind} without a major outlet or two reputable ones${down ? ' (search unavailable)' : ''}: "${item.headline}"`)
    rejected.push({
      ...item,
      slot_time: null,
      rejection_gate: TWO_SOURCE_GATE,
      rejection_reason: down ? SEARCH_DOWN_REASON : ONE_OUTLET_REASON,
    })
  }

  const backups: PlanItemDraft[] = []
  for (const backup of plan.backups) {
    const ok = qualified(backup)
    if (ok) backups.push(ok)
    else passOver(backup, 'backup')
  }

  const picks: PlanItemDraft[] = []
  let dropped = 0
  for (const pick of plan.picks) {
    const ok = qualified(pick)
    if (ok) {
      picks.push(ok)
      continue
    }
    dropped += 1
    passOver(pick, 'pick')
    const promoted = backups.shift()
    if (promoted) {
      notes.push(`promoted backup "${promoted.headline}" into the freed slot`)
      picks.push({ ...promoted, slot_time: pick.slot_time })
    }
  }

  const searchUnavailable = searchFailed.size > 0
  const emptied = plan.picks.length > 0 && picks.length === 0
  return {
    plan: {
      ...plan,
      picks,
      backups,
      rejected,
      notes,
      thinDay: plan.thinDay || emptied,
      thinDayReason: plan.thinDayReason
        ?? (emptied
          ? searchUnavailable
            ? 'The news search was unavailable this morning, so no story could be checked against a second reputable outlet.'
            : 'Nothing this morning had been reported by a major news outlet, or two reputable ones, yet.'
          : null),
    },
    searched: needsSearch.length,
    dropped,
    searchUnavailable,
  }
}
