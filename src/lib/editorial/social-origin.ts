/**
 * ENG-601 (ENG-594 U7) — social becomes where a story STARTS; news becomes the proof.
 *
 * The inversion the whole epic exists for. Until now the morning's candidates came from RSS feeds
 * and watched-account posts could only *steer* which of them got picked. Now a story the client's
 * accounts are all talking about is itself a candidate — and the news article, if one exists, is
 * what makes it publishable rather than what made it interesting.
 *
 * ── ⚠ Social still cannot be cited. That is structural, not a rule ──
 *
 * A social candidate carries its permalink, and `sourcesForCandidate` returns `[]` for any host on
 * `SOCIAL_HOST_SUFFIXES` — which includes `instagram.com` and `tiktok.com` (verified 2026-09-10, not
 * assumed: that list has twice been found missing a host it should have had, YouTube and then
 * Reddit). So a social-origin pick contributes NO source no matter what the model does with it, and
 * "shown but unmakeable" needs no new gate. It is the state a sourceless item was already in.
 *
 * Never remove a host from that list to "enable" this feature. The whole design rests on it.
 *
 * ── Corroboration is the SAME matcher as ENG-600 ──
 *
 * Deciding whether a news article covers the story a watch list is buzzing about is the identical
 * question ENG-600 already answers between two social posts: do these two texts describe one event?
 * So it reuses `sameStory` rather than inventing a second notion of sameness that could disagree
 * with the first — a rule written twice disagrees where nothing tests it.
 *
 * A feed article's title and summary stand in for a caption. That is a fair comparison for the
 * thing being matched on — proper nouns — because a headline names the same entities a caption
 * does.
 */
import type { AccountPost } from '@/lib/ingest/instagram-account-posts'
import type { MorningCandidate } from './morning-pack'
import { buildWordWeights, sameStory, type StoryCluster } from './story-clusters'

/**
 * What a group of agreeing accounts contributes to a pick.
 *
 * Carried onto the candidate so the card can say WHY something ranked where it did without opening
 * anything — Andre asked for this instead of a card redesign.
 */
export interface SocialAgreement {
  /** Distinct accounts that posted the story. The number that ranked it. */
  accounts: readonly string[]
  /** Who posted it earliest. Who ran it first is worth showing. */
  firstBy: string
  /** Best engagement any one of them saw. Null when none reported a number. */
  topEngagement: number | null
  /** The permalink of the strongest post — evidence a human can open, never a citation. */
  postUrl: string
}

/** A candidate, plus where it came from and what backs it. */
export interface OriginatedCandidate extends MorningCandidate {
  /**
   * `social` means the watch list found this and no news article corroborated it. Such a candidate
   * is displayed and cannot be made — see the module docblock for why that needs no new gate.
   */
  origin: 'feed' | 'social'
  /** Present when watched accounts were talking about this, whichever way it originated. */
  agreement?: SocialAgreement
}

/** `AccountPost` → the text we match a news article against. */
function clusterText(cluster: StoryCluster): string {
  return cluster.lead.caption
}

/** A feed candidate → the text that stands in for a caption. */
function candidateText(candidate: MorningCandidate): string {
  return `${candidate.title} ${candidate.summary}`.trim()
}

/** A pseudo-post so `sameStory` can compare a news article to a caption without a second matcher. */
function asPost(text: string): AccountPost {
  return {
    account: '@feed',
    ownerConfirmed: false,
    caption: text,
    postUrl: '',
    postedAt: null,
    postType: null,
    engagement: null,
    likes: null,
    comments: null,
    views: null,
  }
}

function agreementOf(cluster: StoryCluster): SocialAgreement {
  const timed = cluster.posts.filter((p) => p.postedAt)
  const first = timed.length > 0
    ? timed.reduce((a, b) => ((a.postedAt ?? '') <= (b.postedAt ?? '') ? a : b))
    : cluster.lead
  return {
    accounts: cluster.accounts,
    firstBy: first.account,
    topEngagement: cluster.topEngagement,
    postUrl: cluster.lead.postUrl,
  }
}

/**
 * A social permalink, made safe to carry as a candidate url.
 *
 * Returned as-is when it is a real http(s) url so `isSocialHost` can recognise it and refuse to
 * cite it. Anything unparseable becomes empty rather than being passed along — `sourcesForCandidate`
 * treats a falsy url as no source too, so both roads lead to the same safe place.
 */
function safePermalink(url: string): string {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : ''
  } catch {
    return ''
  }
}

export interface SocialOriginResult {
  /**
   * Every candidate the model will see: the feed's own, annotated where the watch list agrees with
   * them, plus one per social story nobody has reported.
   */
  candidates: OriginatedCandidate[]
  /** How many social stories found no news article. The card says this rather than hiding it. */
  unverifiedCount: number
}

/**
 * Fold ENG-600's story groups into the candidate list.
 *
 * A group that matches a feed article ANNOTATES it — the article keeps its url and its citability,
 * and gains the evidence line saying who was talking about it. That is "news becomes the proof
 * rather than the origin" in one move: the social signal decided it mattered, the article makes it
 * publishable.
 *
 * A group that matches nothing becomes its own candidate, marked `social`, carrying the permalink
 * that `sourcesForCandidate` will refuse to cite. Dropping it instead — which is what happened
 * before this unit — means a client cannot tell "nothing happened" from "nothing checked out", and
 * a story breaking on social before the press writes it up is the most valuable thing this feature
 * can surface.
 *
 * @param nextId ids must not collide with the feed's `c1`, `c2`, … so the model cannot confuse them.
 */
export function applySocialOrigin(
  clusters: readonly StoryCluster[],
  feedCandidates: readonly MorningCandidate[],
  nextId: (index: number) => string = (i) => `s${i + 1}`,
): SocialOriginResult {
  // One weighting over EVERYTHING being compared, so a word common to the day's news counts as
  // little against a caption as it does against another caption.
  const weights = buildWordWeights([
    ...clusters.map(clusterText),
    ...feedCandidates.map(candidateText),
  ])

  const annotations = new Map<string, SocialAgreement>()
  const unmatched: StoryCluster[] = []

  for (const cluster of clusters) {
    const clusterPost = asPost(clusterText(cluster))
    const match = feedCandidates.find((candidate) =>
      sameStory(clusterPost, asPost(candidateText(candidate)), weights),
    )
    if (match) {
      // First group to claim an article wins it. A second group matching the same article is a
      // clustering near-miss, not two stories — annotating twice would overwrite the evidence.
      if (!annotations.has(match.id)) annotations.set(match.id, agreementOf(cluster))
    } else {
      unmatched.push(cluster)
    }
  }

  const annotated: OriginatedCandidate[] = feedCandidates.map((candidate) => {
    const agreement = annotations.get(candidate.id)
    return agreement
      ? { ...candidate, origin: 'feed' as const, agreement }
      : { ...candidate, origin: 'feed' as const }
  })

  const social: OriginatedCandidate[] = unmatched.map((cluster, index) => ({
    id: nextId(index),
    title: cluster.lead.caption.split('\n')[0].slice(0, 200),
    summary: cluster.lead.caption,
    publisher: cluster.accounts.length > 1
      ? `${cluster.accounts.length} watched accounts`
      : cluster.lead.account,
    // The permalink. `sourcesForCandidate` refuses every host on SOCIAL_HOST_SUFFIXES, so carrying
    // it is safe AND useful: an operator can open the post that started this.
    url: safePermalink(cluster.lead.postUrl),
    tier: 'social',
    publishedAt: cluster.firstPostedAt,
    // Never a uuid, so nothing writes it into `feed_article_id`.
    feedArticleId: null,
    origin: 'social',
    agreement: agreementOf(cluster),
  }))

  return { candidates: [...annotated, ...social], unverifiedCount: social.length }
}

/**
 * The evidence line for a candidate, or null when nothing backs it.
 *
 * Reads agreement FIRST because that is what ranked it. A single account keeps a plain sentence, so
 * an ordinary lead never reads as though it were corroborated.
 */
export function agreementLine(agreement: SocialAgreement | undefined): string | null {
  if (!agreement) return null
  const { accounts, firstBy, topEngagement } = agreement
  const traction = topEngagement === null ? '' : `, best ${topEngagement} likes and comments`
  if (accounts.length < 2) return `${accounts[0] ?? firstBy} posted this${traction}`
  const named = accounts.slice(0, 4).join(', ')
  const rest = accounts.length > 4 ? ` and ${accounts.length - 4} more` : ''
  return `${accounts.length} watched accounts posted this — ${named}${rest}, first by ${firstBy}${traction}`
}
