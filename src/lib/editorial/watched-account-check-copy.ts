/**
 * ENG-597 (ENG-594 U3) — what a client is told when a handle they typed will not check out.
 *
 * The unit exists so these four sentences are DIFFERENT. Before it, a typo, a private account, a
 * deleted account and an account that had simply posted nothing were one silence, discovered inside
 * a morning run weeks later. Collapsing them again in the copy would give the check back its old
 * failure with a spinner in front of it.
 *
 * ── Each sentence says what we saw, then what to do ──
 *
 * A refusal a client cannot act on is a dead end. "That account is private" is a fact; "so I cannot
 * read it — pick a public account instead" is the fact plus the exit.
 *
 * ── What none of them say ──
 *
 * None claims the account does not exist. `not_found` is what the actor returns for a typo, a
 * rename and a deletion alike, and we cannot tell which — so the copy names the three and asks the
 * client to check, rather than asserting a fact about somebody's account that we do not have.
 *
 * PURE — no imports. Safe for a client bundle, and testable without a network or a token.
 */

/** Mirrors `AccountCheckOutcome['status']`, restated so this file imports nothing. */
export type WatchedAccountCheckStatus =
  | 'readable'
  | 'not_found'
  | 'private'
  | 'no_posts'
  | 'unreadable'
  | 'indeterminate'
  | 'not_configured'
  | 'no_handle'

/** `@handle`, for a sentence. Accepts either spelling so callers need not normalise first. */
function at(handle: string): string {
  const bare = handle.trim().replace(/^@+/, '')
  return bare ? `@${bare}` : 'that account'
}

/**
 * The sentence for one outcome.
 *
 * `readable` gets one too — a check that succeeds silently teaches a client nothing about what the
 * check did, and the post count is the evidence that it really looked.
 */
export function watchedAccountCheckMessage(
  status: WatchedAccountCheckStatus,
  handle: string,
  detail?: { postsCount?: number },
): string {
  const name = at(handle)
  switch (status) {
    case 'readable': {
      const posts = detail?.postsCount
      return typeof posts === 'number' && posts > 0
        ? `${name} checks out — ${posts.toLocaleString('en-US')} posts I can read.`
        : `${name} checks out.`
    }
    case 'not_found':
      return `I could not find ${name}. Check the spelling — a renamed or deleted account looks the same to me.`
    case 'private':
      return `${name} is private, so I cannot read what they post. Pick a public account instead.`
    case 'no_posts':
      return `${name} exists but has not posted anything, so there is nothing for me to read yet.`
    case 'unreadable':
      return `I could not check ${name} just now. Try again in a moment.`
    case 'indeterminate':
      return `The check on ${name} did not finish. Try again in a moment.`
    case 'not_configured':
      return `I cannot check accounts right now, so ${name} has been added unchecked.`
    case 'no_handle':
      return 'Type a handle first.'
  }
}

/**
 * What a CLIENT is told when the thing they typed is not a handle at all.
 *
 * `parseInstagramAccountRef` makes this decision and carries its own `message`, but that message is
 * written for the model behind `read_social_account` — it names sibling tools (`read_image_url`,
 * `watch_video`) and tells the model how to answer. Shown to a client in a setup wizard, "use
 * read_image_url" is not help, it is a leak of the machinery. Same decision, different audience,
 * one parser.
 *
 * Mirrors `AccountRefRefusal`, restated so this file stays import-free.
 */
export function watchedAccountInputRefusal(
  reason: 'empty' | 'not_a_url' | 'wrong_host' | 'site_root' | 'single_post' | 'not_a_handle',
): string {
  switch (reason) {
    case 'empty':
      return 'Type a handle first.'
    case 'not_a_url':
      return 'That does not look like a handle or an Instagram link.'
    case 'wrong_host':
      // Named rather than hinted: TikTok is the one a client is most likely to try, and U4 is when
      // the answer changes. Saying "not yet" is honest about which it is.
      return 'That is not an Instagram account. Only Instagram accounts can be watched for now.'
    case 'site_root':
      return 'That is instagram.com itself. Paste the account, or just type the handle.'
    case 'single_post':
      return 'That is a link to one post, not to an account. Paste the account, or just type the handle.'
    case 'not_a_handle':
      return 'That does not look like an Instagram handle. Try it as @handle.'
  }
}

/**
 * May a handle with this outcome join the list?
 *
 * `not_configured` is the one non-`readable` status that passes, and it is not a loophole: it means
 * no Apify token is set in this environment, so NOTHING ran and no claim was made about the
 * account. Refusing there would make the watch list unusable in every environment without a vendor
 * token — including a client's own preview — to enforce a check that did not happen. The entry is
 * recorded unchecked and says so, which is the honest version of the same state a pre-U3 entry is in.
 */
export function checkAllowsAdd(status: WatchedAccountCheckStatus): boolean {
  return status === 'readable' || status === 'not_configured'
}
