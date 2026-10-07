/**
 * ENG-600 (ENG-594 U6) — several accounts posting the same story outranks one popular post.
 *
 * Andre, 2026-09-10: *"If there are similar videos being posted or similar themes or topics being
 * posted across multiple different accounts, this means that there is a much stronger signal that
 * this is something which is trending."*
 *
 * This is what makes a watch list worth more than the sum of its accounts. Without it, ten accounts
 * are ten separate popularity contests.
 *
 * ── ⚠ The ticket said this needed a model. Measured, it does not ──
 *
 * ENG-600 specified clustering "by story, not by caption similarity", on the grounds that *"two
 * accounts covering the same event write nothing alike"*, and required it to ride inside U5's
 * batched model call.
 *
 * Two things made that wrong. First, U5's beat filter was deferred to ENG-601, so there is no
 * batched call to ride in. Second, and more usefully: **two accounts covering one story write a
 * great deal alike**, because news captions name the same things. Measured over A47 News's real
 * bar-clearing posts (226 captions, 2026-09-10), the top-scoring cross-account pairs of the day
 * were all genuine same-story matches, carried by exactly these words:
 *
 *   onpassive · garmin · wizz · bucharest · krakow · houthi · talabat · midasevents · creek
 *
 * Proper nouns. That is also precisely why the same technique FAILED for U5's beat filter and was
 * rejected there: a beat is abstract topic labels ("UAE expat life"), and a caption is a concrete
 * event ("Wizz Air returns to Dubai"). Labels and instances share no words. Two instances of the
 * same event share names. Same tool, opposite outcomes, for a reason worth keeping written down.
 *
 * So this is deterministic, free, and runs in microseconds — which also satisfies the ticket's
 * "no second model pass" requirement outright rather than by sharing a call.
 *
 * ── Why rare words, and not just "words in common" ──
 *
 * The one false pair in the measured set shared `after`, `traffic`, `warned` across two unrelated
 * stories (UK flight delays / a police road warning). True pairs ride on rare words; false ones on
 * common ones. Weighting by inverse document frequency over THIS MORNING'S candidates makes that
 * difference the whole score: a word every account used today carries almost nothing, and a word
 * two accounts used carries a lot.
 */
import type { AccountPost } from '@/lib/ingest/instagram-account-posts'

/**
 * Words too common to carry a story, removed before scoring.
 *
 * Deliberately SHORT. The IDF weighting already flattens anything frequent in today's set, so this
 * list only has to remove the words that are common in English but might be rare in one morning's
 * 200 captions — where a small corpus would otherwise score them as distinctive.
 */
const STOP_WORDS: ReadonlySet<string> = new Set([
  'this', 'that', 'these', 'those', 'with', 'from', 'they', 'them', 'their', 'there', 'here',
  'have', 'has', 'had', 'been', 'being', 'were', 'was', 'are', 'will', 'just', 'about', 'into',
  'over', 'under', 'more', 'most', 'some', 'such', 'very', 'what', 'when', 'where', 'which',
  'while', 'your', 'yours', 'ours', 'also', 'than', 'then', 'now', 'today', 'news', 'new',
  'after', 'before', 'first', 'last', 'best', 'like', 'link', 'read', 'full', 'story',
])

/** Shorter than this is rarely a name and often an artefact of stripping punctuation. */
const MIN_TOKEN_CHARS = 4

/**
 * ⚠ BOTH must hold for two posts to be the same story.
 *
 * ── Why a RATIO and not a raw weight ──
 *
 * The first version of this required the summed rare-word weight to clear 20, taken straight from
 * the measurement over 226 posts. That number is **corpus-size dependent** and would have shipped a
 * silent bug: inverse document frequency scales with how many posts are in the set, so a rare word
 * is worth ~4.5 in a 226-post week and ~1 in a 20-post morning. A real morning carries 10 to 30
 * candidates — measured median 11 — so a fixed threshold of 20 would have clustered NOTHING in
 * production while every measurement said it worked. The unit tests caught it because their
 * fixtures are small, which is exactly the size production is.
 *
 * Dividing the shared weight by the weight of the SHORTER caption removes the scale. Measured, that
 * ratio is stable where the sum is not: true pairs sit at 0.342 / 0.336 / 0.328 / 0.324 as the
 * corpus shrinks 226 → 128 → 75 → 48.
 *
 * ── The numbers ──
 *
 * `shared >= 6 AND ratio >= 0.30`, measured against A47 News's real week:
 *
 *   corpus   true kept   missed   false groups
 *     226      11/11       0          4
 *     128      11/11       0          1
 *      75      11/11       0          0
 *      48      11/11       0          0
 *
 * The false groups only appear when a whole WEEK is compared at once, which never happens: the
 * morning clusters one day. At production sizes the rule is clean.
 *
 * Tuned for PRECISION over recall on purpose. A false group tells a client "three accounts are all
 * covering this" when they are not — it manufactures the exact signal Andre wants to trust. Missing
 * a real group costs one lead, which the card has others of.
 */
export const STORY_MIN_OVERLAP_RATIO = 0.30
export const STORY_MIN_SHARED_WORDS = 6

/** Caption → the distinctive words in it. Unicode-aware, so an Arabic caption is not emptied. */
export function storyTokens(caption: string): Set<string> {
  const out = new Set<string>()
  for (const word of caption.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (word.length < MIN_TOKEN_CHARS) continue
    if (STOP_WORDS.has(word)) continue
    out.add(word)
  }
  return out
}

/**
 * How much a shared word is worth, given how many of today's posts use it.
 *
 * Scoped to this morning's candidate set rather than a fixed corpus: "dubai" is meaningless for a
 * UAE client and highly distinctive for a Hollywood one, and the same constant cannot be right for
 * both. The set re-derives every morning, so it also follows a client's beat as it changes.
 */
export function buildWordWeights(captions: readonly string[]): Map<string, number> {
  const documentCount = captions.length
  const seenIn = new Map<string, number>()
  for (const caption of captions) {
    for (const word of storyTokens(caption)) seenIn.set(word, (seenIn.get(word) ?? 0) + 1)
  }
  const weights = new Map<string, number>()
  for (const [word, n] of seenIn) {
    /**
     * ⚠ `log(1 + N/df)`, NOT the textbook `log(N/df)`.
     *
     * The textbook form reaches ZERO when every document contains the word — and on a morning where
     * three posts arrive and all three are the same story, every word is in every post, so every
     * weight collapses to zero and nothing groups. That is precisely the morning this unit exists
     * to catch, and it failed silently: the measurement over 226 mixed posts could never produce it.
     *
     * This form cannot reach zero. Measured, it changes nothing at scale — 11/11 true pairs kept
     * and 0 false groups at production corpus sizes, identical to the textbook form — while a
     * two-post all-one-story corpus now scores 0.431 and groups.
     */
    weights.set(word, Math.log(1 + documentCount / Math.max(n, 1)))
  }
  return weights
}

/** Do these two posts cover the same story? Both measured thresholds must hold. */
export function sameStory(
  a: AccountPost,
  b: AccountPost,
  weights: Map<string, number>,
): boolean {
  const ta = storyTokens(a.caption)
  const tb = storyTokens(b.caption)
  const shared = [...ta].filter((w) => tb.has(w))

  /**
   * ⚠ The floor SCALES DOWN to the shorter caption. You cannot require six shared words from a
   * document that only has five.
   *
   * Found in production data, 2026-09-11: `"HARRY STYLES STADIUM TOUR 2027"` yields five story
   * tokens, so `sameStory(post, THE SAME POST)` returned FALSE — a caption too short to reach the
   * threshold could not match ITSELF. Consequences across four call sites, all silent:
   *
   *   · `recordLeads` wrote a NEW lead every morning for it — five rows for one story in one day
   *   · `clusterByStory` could never group two accounts posting it, so it never earned agreement
   *   · `dismissedFilter`'s text arm could never suppress it once dismissed
   *   · `resolveLeads` could never resolve it against an article
   *
   * Lowering the bar for a short caption does not loosen the guard: the ratio test below still
   * applies, and clearing it on a five-token document means the two texts share essentially every
   * distinctive word they have — which is what being the same story means. A long caption keeps the
   * full six-word floor, which is what the measured false pair was set against.
   */
  const floorWords = Math.min(STORY_MIN_SHARED_WORDS, ta.size, tb.size)
  if (shared.length < floorWords) return false

  const weigh = (words: Iterable<string>) => {
    let total = 0
    for (const w of words) total += weights.get(w) ?? 0
    return total
  }
  // Against the SHORTER caption: a two-line post that shares six distinctive words with a long one
  // has said almost the same thing, and dividing by the longer text would hide that.
  const floor = Math.min(weigh(ta), weigh(tb))
  if (floor <= 0) return false
  return weigh(shared) / floor >= STORY_MIN_OVERLAP_RATIO
}

export interface StoryCluster {
  /** Every post in the group, newest evidence first. */
  posts: readonly AccountPost[]
  /** DISTINCT accounts, lowercased. This is the number that ranks the cluster. */
  accounts: readonly string[]
  /**
   * ENG-1133 — the DISTINCT watched handles these posts were found through. Equal to `accounts`
   * unless a collab or repost owned by someone else came in through a watched account's feed.
   */
  foundThrough: readonly string[]
  /** The strongest single post in the group — what the card would lead with. */
  lead: AccountPost
  /** Best engagement in the group. Null only when no post in it reported any. */
  topEngagement: number | null
  /** Earliest post time in the group. Who said it first is worth showing. */
  firstPostedAt: string | null
}

/**
 * Group this morning's posts by story, then rank agreement above raw numbers.
 *
 * ⚠ ONE ACCOUNT COUNTS ONCE. An account that posts five times about one thing has not corroborated
 * itself, and letting it would let the loudest account manufacture agreement on its own — which is
 * the opposite of the signal. `accounts` is a distinct set and it, not `posts.length`, does the
 * ranking.
 *
 * ⚠ WITHIN THE DAY ONLY. The caller passes one morning's window. A similarity key cannot tell a
 * repeat from a standing beat: an account posting about the same subject daily clusters with itself
 * across days and would look like a growing story forever.
 */
export function clusterByStory(posts: readonly AccountPost[]): StoryCluster[] {
  const weights = buildWordWeights(posts.map((p) => p.caption))

  // Union-find over "same story", so A~B and B~C put all three together even when A and C share
  // little directly — two accounts can each match a third's wording without matching each other.
  const parent = posts.map((_, i) => i)
  const find = (i: number): number => {
    let root = i
    while (parent[root] !== root) root = parent[root]
    for (let cur = i; parent[cur] !== root;) {
      const next = parent[cur]
      parent[cur] = root
      cur = next
    }
    return root
  }
  for (let i = 0; i < posts.length; i += 1) {
    for (let j = i + 1; j < posts.length; j += 1) {
      if (find(i) === find(j)) continue
      if (sameStory(posts[i], posts[j], weights)) parent[find(i)] = find(j)
    }
  }

  const grouped = new Map<number, AccountPost[]>()
  for (let i = 0; i < posts.length; i += 1) {
    const root = find(i)
    const bucket = grouped.get(root)
    if (bucket) bucket.push(posts[i])
    else grouped.set(root, [posts[i]])
  }

  const clusters: StoryCluster[] = [...grouped.values()].map((group) => {
    const accounts = [...new Set(group.map((p) => p.account.toLowerCase()))]
    const foundThrough = [...new Set(group.map((p) => (p.foundThrough ?? p.account).toLowerCase()))]
    const engagements = group.map((p) => p.engagement).filter((e): e is number => e !== null)
    const times = group.map((p) => p.postedAt).filter((t): t is string => Boolean(t)).sort()
    // The lead is the group's strongest post. A null engagement never wins — it has not
    // demonstrated anything, the same rule the trending bar applies.
    const lead = [...group].sort((a, b) => (b.engagement ?? -1) - (a.engagement ?? -1))[0]
    return {
      posts: group,
      accounts,
      foundThrough,
      lead,
      topEngagement: engagements.length > 0 ? Math.max(...engagements) : null,
      firstPostedAt: times[0] ?? null,
    }
  })

  return clusters.sort(rankClusters)
}

/**
 * Agreement FIRST, raw numbers second. This ordering is the whole unit.
 *
 * Three accounts on one story beats one account's big post, however big — that is Andre's brief,
 * and a comparator that put engagement first would silently invert it while every test about
 * "grouping" still passed.
 */
export function rankClusters(a: StoryCluster, b: StoryCluster): number {
  if (a.accounts.length !== b.accounts.length) return b.accounts.length - a.accounts.length
  // `?? -1` so an unreported engagement sorts below a genuine zero rather than tying with it.
  return (b.topEngagement ?? -1) - (a.topEngagement ?? -1)
}
