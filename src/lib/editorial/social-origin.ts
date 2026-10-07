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
  /**
   * ENG-1133 — the watched accounts those posts came through. Differs from `accounts` on a collab
   * owned by an account the client does not watch. Absent on agreements built before it existed.
   */
  foundThrough?: readonly string[]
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
   * `feed`: a feed article. `corroborated` (ENG-643): a watch-list story the web search found
   * reported by one of the client's OWN publications — a real article with a citable URL, so it
   * passes gate G2 on its own terms. `social` — a watch-list story with no article — is never
   * produced any more (ENG-606); the value stays in the union so an old plan's material still reads.
   */
  /** ENG-1025 — `watch_list`: the watch list had it and a major outlet (or two reputable ones) reported it. */
  origin: 'feed' | 'social' | 'corroborated' | 'watch_list'
  /** Present when watched accounts were talking about this, whichever way it originated. */
  agreement?: SocialAgreement
  /**
   * ENG-1070 — carried by two independent WEBSITES rather than a news outlet, and the sites among
   * them the workspace owner has not yet said they trust. A pick with any is held until they answer.
   */
  viaWeb?: boolean
  pendingOutlets?: readonly { host: string; publisher: string; url: string }[]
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
    foundThrough: cluster.foundThrough,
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

/**
 * A watch-list story no news source has reported, as the card shows it.
 *
 * ENG-606 (U10). Deliberately NOT a `MorningCandidate` and deliberately not given an `id`: it is
 * never proposed, never picked and never made, so giving it the shape of a candidate is what let it
 * be treated as one. A durable identity is step 3's problem (dismiss) and has to survive the lead
 * post changing as new posts arrive — `postUrl` is today's React key and nothing more.
 */
export interface UnreportedStory {
  /** The lead post's first line, trimmed. What a client reads first. */
  title: string
  /** Distinct accounts that posted it. The number that ranks it. */
  accounts: readonly string[]
  /**
   * ENG-643 — the press has this, but not a publication the client reads. The story stays here
   * (it cannot be made from an outlet nobody ticked) and the card says who reported it.
   */
  reportedBy?: { publisher: string; url: string; publishedAt: string | null }
  /** ENG-1133 — see {@link SocialAgreement.foundThrough}. */
  foundThrough?: readonly string[]
  /** Who ran it first — a different fact from who did best, and the one worth showing. */
  firstBy: string
  /** Best engagement any one post saw. Null when none reported a number. */
  topEngagement: number | null
  /** The permalink. Evidence a human can open, never a citation — see the module docblock. */
  postUrl: string
  /** When the earliest post landed. */
  firstPostedAt: string | null
}

export interface SocialOriginResult {
  /**
   * The feed's own candidates, annotated where the watch list agrees with them.
   *
   * ⚠ ONLY the feed's. A story nobody has reported is NOT here — see {@link unreported}.
   */
  candidates: OriginatedCandidate[]
  /**
   * Watch-list stories no news article covers, ranked as `clusterByStory` ranked them: most
   * accounts first, then engagement.
   */
  unreported: UnreportedStory[]
}

/**
 * Fold ENG-600's story groups into the candidate list.
 *
 * A group that matches a feed article ANNOTATES it — the article keeps its url and its citability,
 * and gains the evidence line saying who was talking about it. That is "news becomes the proof
 * rather than the origin" in one move: the social signal decided it mattered, the article makes it
 * publishable.
 *
 * ── ⚠ A group that matches nothing NEVER REACHES THE MODEL ──
 *
 * ENG-606, after three production runs proved the original design cannot work. U7 made such a group
 * its own candidate and told the model, on the candidate itself, that it "may be proposed". Gate G2
 * — two hundred lines earlier, in the rules the model applies first — says a social post FAILS,
 * with no exception. The gate won every time: THR's card recorded 8 passed-over items, all G2, all
 * social, three of them Deadline exclusives, and the client was told "Nothing worth posting today".
 *
 * Stating the exception on G2 instead broke the morning outright — four unparseable answers in a
 * row on the one workspace whose pack carried these candidates (PR #876, reverted as #877).
 *
 * So they are not candidates. They come back as {@link UnreportedStory} and the card renders them
 * itself. A story that is never proposed cannot be refused, and the model spends nothing weighing
 * something it is forbidden to choose.
 *
 * Dropping them entirely — which is what happened before U7 — is still not an option: a client
 * cannot tell "nothing happened" from "nothing checked out", and a story breaking on social before
 * the press writes it up is the most valuable thing this feature can surface.
 */
export function applySocialOrigin(
  clusters: readonly StoryCluster[],
  feedCandidates: readonly MorningCandidate[],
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

  const unreported: UnreportedStory[] = unmatched.map((cluster) => {
    const agreement = agreementOf(cluster)
    return {
      title: cluster.lead.caption.split('\n')[0].slice(0, 200),
      accounts: agreement.accounts,
      ...(agreement.foundThrough ? { foundThrough: agreement.foundThrough } : {}),
      firstBy: agreement.firstBy,
      topEngagement: agreement.topEngagement,
      // `safePermalink` still matters even though nothing can cite this: the url reaches an `href`,
      // and a caption-derived string is not a url until something says so.
      postUrl: safePermalink(cluster.lead.postUrl),
      firstPostedAt: cluster.firstPostedAt,
    }
  })

  return { candidates: annotated, unreported }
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
  // ENG-1133 — a collab owner reached through a watched feed is not itself watched.
  const watched = new Set((agreement.foundThrough ?? accounts).map((a) => a.toLowerCase()))
  const allWatched = accounts.every((a) => watched.has(a.toLowerCase()))
  return `${accounts.length} ${allWatched ? 'watched accounts' : 'accounts'} posted this — ${named}${rest}, first by ${firstBy}${traction}`
}
