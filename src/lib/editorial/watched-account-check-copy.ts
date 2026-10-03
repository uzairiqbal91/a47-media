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
 * ENG-1008 — the short label beside a watched account on the settings screen, for its LAST stored
 * check. `null` for `readable`: that one is the green "Checked" badge, not a line of text.
 *
 * Each names what the check saw, never a verdict on the morning: the morning reads every account
 * ticked "read for ideas" whatever this says, and its own result is on the Today card.
 */
export function watchedAccountLastCheckLabel(status: WatchedAccountCheckStatus): string | null {
  switch (status) {
    case 'readable':
      return null
    case 'not_found':
      return 'Not found when checked'
    case 'private':
      return 'Private when checked'
    case 'no_posts':
      return 'No posts when checked'
    case 'unreadable':
    case 'indeterminate':
      return 'Last check did not finish'
    case 'not_configured':
    case 'no_handle':
      return 'Not checked'
  }
}

/**
 * Mirrors `WatchedAccountPlatform`, restated so this file stays import-free.
 *
 * Defaulted, because every caller before U4 had only one platform to name and a required parameter
 * would have been a compile error standing in for a decision nobody needs to make twice.
 */
export type WatchedAccountCheckPlatform = 'instagram' | 'tiktok'

/** How each platform is written in a sentence, and what its own site root is called. */
const PLATFORM_COPY: Record<WatchedAccountCheckPlatform, { name: string; host: string }> = {
  instagram: { name: 'Instagram', host: 'instagram.com' },
  tiktok: { name: 'TikTok', host: 'tiktok.com' },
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
 * ── ⚠ Every sentence that names a platform takes it from the CALLER ──
 *
 * Found in production 2026-09-10: with the picker set to TikTok, a rejected handle was refused with
 * *"That does not look like an Instagram handle."* U4 taught `parseWatchedAccountRef` about a
 * second platform and left the wording of its refusals behind — the docblock below even said "U4 is
 * when the answer changes", and U4 did not change it. A refusal that names the platform the client
 * did NOT choose reads as a broken screen, and on `wrong_host` it stated something that had stopped
 * being true: that Instagram is the only watchable platform.
 *
 * So the platform is a parameter. A third platform adds a row to `PLATFORM_COPY` and nothing else.
 *
 * Mirrors `AccountRefRefusal`, restated so this file stays import-free.
 */
export function watchedAccountInputRefusal(
  reason: 'empty' | 'not_a_url' | 'wrong_host' | 'site_root' | 'single_post' | 'not_a_handle',
  platform: WatchedAccountCheckPlatform = 'instagram',
): string {
  const { name, host } = PLATFORM_COPY[platform] ?? PLATFORM_COPY.instagram
  switch (reason) {
    case 'empty':
      return 'Type a handle first.'
    case 'not_a_url':
      return `That does not look like a handle or a ${name} link.`
    case 'wrong_host':
      // The link is for a different site than the picker is set to — which is a thing a client can
      // fix in one click, so the sentence points at the picker rather than at a limitation.
      return `That link is not ${name}. Switch the platform above, or paste a ${name} account.`
    case 'site_root':
      return `That is ${host} itself. Paste the account, or just type the handle.`
    case 'single_post':
      return 'That is a link to one post, not to an account. Paste the account, or just type the handle.'
    case 'not_a_handle':
      return `That does not look like a ${name} handle. Try it as @handle.`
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
