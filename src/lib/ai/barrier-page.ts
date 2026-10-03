/**
 * ENG-998 fix-up — is this "article" really a barrier page: a paywall, a sign-in screen, a cookie
 * wall, a bot check, or text the site scrambled for non-subscribers?
 *
 * ── Why it exists ──
 * A barrier page answers HTTP 200 and has words on it, so it clears every check a read already
 * makes (status, content type, `empty_body`). On 2026-10-02 the second reader (ENG-998) came back
 * "successfully" with the FT's "Subscribe to unlock" page, Sky News's cookie wall (32 characters)
 * and Sifted's scrambled paywall text — any of them could have become the text a piece was written
 * from and the excerpt its fact check read. An unreadable pasted link must stay unreadable (KTD3):
 * the operator is asked for the text or another link, never handed a piece about a subscribe page.
 *
 * ── How it decides ──
 * Code only, no model, and every rule is a property of the page alone:
 *  1. Too little text besides the headline to be an article (a consent wall, a JavaScript shell,
 *     a headline over an empty body).
 *  2. On a SHORT page only: a title that is itself the barrier ("Subscribe to read", "Just a
 *     moment...", "Access denied"), or a paywall, sign-in, cookie or bot-check sentence. A long
 *     article that carries "Subscribe to unlock" in its footer is still the article; the length cap
 *     is what keeps that true.
 *  4. Scrambled text: Latin-script letters that look random — too few vowels AND too many of
 *     j, q, x and z for any written language (Sifted's paywall swaps every letter for a random one).
 *
 * Each threshold was set against real reads (2026-10-02): 177 pages from 38 news sites read
 * directly, in English, Urdu, Arabic, German, Spanish, Turkish, Vietnamese and Polish, plus the
 * second reader's NDTV and Dawn reads. The only one refused is an Al Jazeera VIDEO
 * page whose whole text was 188 characters of buttons — nothing a piece could be written from.
 */

/** Below this many characters of text besides the headline, a page is not an article. */
export const MIN_ARTICLE_TEXT_CHARS = 200

/**
 * A barrier title or a paywall / bot-check sentence only refuses a page whose text is shorter than
 * this. A real article is allowed a "subscribe" footer; a barrier page is little else.
 */
export const BARRIER_SENTENCE_MAX_PAGE_CHARS = 2500

/**
 * Cookie sentences need a much shorter page: a short real story about cookie rules or a privacy
 * change quotes "we use cookies" and "cookie policy" itself. A consent wall is a few lines.
 */
export const CONSENT_MAX_PAGE_CHARS = 600

/**
 * Scrambled text has BOTH of these; real prose has neither. Random letters give a vowel share
 * (a e i o u y) of 6/26 ≈ 0.23 and a j/q/x/z share of 4/26 ≈ 0.15; Sifted's page measured 0.219
 * and 0.148. In the 2026-10-02 sample the lowest real vowel share was 0.37 (English) and the
 * highest real j/q/x/z share 0.091 (Polish). Requiring both keeps a page of stock tickers (few
 * vowels) and Polish (many z and j) on the right side.
 */
export const SCRAMBLED_MAX_VOWEL_SHARE = 0.3
export const SCRAMBLED_MIN_RARE_LETTER_SHARE = 0.08
/** Too few letters to judge letter shares fairly. */
const SCRAMBLE_MIN_LETTERS = 300

export type BarrierKind = 'barrier_title' | 'too_short' | 'paywall' | 'consent' | 'bot_check' | 'scrambled'

/**
 * The page's own title or `<h1>` IS the barrier: the WHOLE title, allowing only a site name after a
 * spaced separator ("Subscribe to read | Financial Times", "Just a moment..."). A headline that starts
 * with the same words ("Access denied: Pakistan blocks X again", "Security check at Dubai airport
 * causes delays") is a story, not a barrier — and the rule only runs on a short page anyway.
 */
const BARRIER_TITLE =
  /^(?:subscribe to (?:read|continue|unlock)|subscribers? only|sign in(?: to (?:read|continue))?|log in|just a moment|attention required!?|access denied|are you a robot\??|security check|captcha|please verify|verify you are human|privacy (?:settings|preferences|choices)|cookie (?:consent|settings|preferences)|before you continue)(?:\s*(?:\.{3}|…))?(?:\s+[|\-–—]\s+[^|–—]{1,60})?$/i

/**
 * Sentences a locked article shows in place of its text. Deliberately narrow: "read the full story"
 * and "already a subscriber?" sit on real, fully served short articles (CNA's "Expand to read the full
 * story" did, 2026-10-02), so only sentences that ask the reader to pay, sign in or register to SEE
 * the article are here.
 */
const PAYWALL_SENTENCES: readonly RegExp[] = [
  /\bsubscribe (?:now )?to (?:unlock|read|continue|keep reading)\b/i,
  /\bunlock (?:this|the full) (?:article|story)\b/i,
  /\b(?:subscribe|subscription|sign in|log in|register|account)\b[^.]{0,60}\bto (?:continue|keep) reading\b/i,
  /\bthis (?:article|story|content) is (?:only )?(?:for|available to|reserved for) (?:paying |premium )?(?:subscribers|members)\b/i,
  /\byou(?:'ve| have) (?:reached|used|read) (?:your|all|the)\b[^.]{0,40}\b(?:free )?(?:articles?|stories|limit)\b/i,
  /\b(?:sign|log) in to (?:read|continue|keep reading|unlock|access) (?:this|the|more)\b/i,
  /\bcreate a (?:free )?account to (?:read|continue|keep reading)\b/i,
  /\btry unlimited access\b/i,
  /\bcancel any ?time during your trial\b/i,
]

const CONSENT_SENTENCES: readonly RegExp[] = [
  /\b(?:accept|allow|reject|decline) (?:all )?(?:cookies|tracking)\b/i,
  /\b(?:we|this (?:site|website)) uses? cookies\b/i,
  /\bcookie (?:settings|preferences|policy|consent|notice)\b/i,
  /\byour privacy (?:choices|settings|options)\b/i,
  /\b(?:manage|customi[sz]e) (?:your )?(?:consent|privacy|cookie) (?:preferences|settings|choices)\b/i,
]

const BOT_CHECK_SENTENCES: readonly RegExp[] = [
  /\bverify(?:ing)? (?:that )?you are (?:a )?human\b/i,
  /\bare you a robot\b/i,
  /\bchecking (?:if the site connection is secure|your browser)\b/i,
  /\benable javascript(?: and cookies)? to continue\b/i,
  /\bunusual (?:activity|traffic) from your (?:computer|network)\b/i,
]

/** Curly apostrophes to straight, so one spelling of "you've" matches both. */
function normalize(text: string): string {
  return text.replace(/[‘’ʼ]/g, "'")
}

/** The page's text without the headline the extractor re-attaches in front of it. */
function bodyWithoutHeadline(text: string, headline: string): string {
  const t = text.trim()
  const h = headline.trim()
  return h && t.startsWith(h) ? t.slice(h.length).trim() : t
}

/** Is this Latin-script text whose letters are scrambled? Non-Latin text is never judged. */
export function looksScrambled(text: string): boolean {
  const letters = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[a-z]/g)
  if (!letters || letters.length < SCRAMBLE_MIN_LETTERS) return false
  // Mostly another script (Arabic, Urdu, Chinese with an English byline): not ours to judge.
  const nonSpace = text.replace(/\s/g, '').length
  if (letters.length < nonSpace * 0.6) return false
  let vowels = 0
  let rare = 0
  for (const c of letters) {
    if ('aeiouy'.includes(c)) vowels++
    else if ('jqxz'.includes(c)) rare++
  }
  return vowels / letters.length < SCRAMBLED_MAX_VOWEL_SHARE && rare / letters.length >= SCRAMBLED_MIN_RARE_LETTER_SHARE
}

/**
 * Why this extracted page is a barrier and not the article, or null when it reads as an article.
 * Pure and deterministic. `text`, `headline` and `docTitle` are what the verifier's extraction gives.
 */
export function barrierPageKind(page: { text: string; headline: string; docTitle: string }): BarrierKind | null {
  const body = normalize(bodyWithoutHeadline(page.text, page.headline))
  if (body.length < MIN_ARTICLE_TEXT_CHARS) return 'too_short'

  if (body.length < BARRIER_SENTENCE_MAX_PAGE_CHARS) {
    // The `<h1>` is captured before the extractor strips anything, so a hidden "Sign in" modal can
    // be it: that is why the title rule, too, only refuses a short page.
    const title = normalize(page.docTitle.trim())
    const headline = normalize(page.headline.trim())
    if (BARRIER_TITLE.test(title) || BARRIER_TITLE.test(headline)) return 'barrier_title'
    if (PAYWALL_SENTENCES.some((re) => re.test(body))) return 'paywall'
    if (BOT_CHECK_SENTENCES.some((re) => re.test(body))) return 'bot_check'
  }
  if (body.length < CONSENT_MAX_PAGE_CHARS && CONSENT_SENTENCES.some((re) => re.test(body))) return 'consent'

  if (looksScrambled(body)) return 'scrambled'
  return null
}
