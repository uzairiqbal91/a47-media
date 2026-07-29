/**
 * Is a `modality:"text"` piece an ARTICLE (illustratable prose), or one of the other written forms
 * the same modality carries?
 *
 * Since the #369 free-form rework, `isTextFormat` is true for EVERY `modality:"text"` request, and
 * the agent's own prompt routes video scripts, shot lists, sonnets, press releases and captions
 * through it alongside articles. Two behaviours must apply to articles only:
 *   - threading source photos through the body (`generateBodyImages`) — an illustrated script is
 *     not what anyone asked for; and
 *   - stripping bracketed image placeholders (`stripInlineImagePlaceholders`) — a shot list's
 *     `[VISUAL: drone shot of the stadium]` is the deliverable, not noise to delete.
 *
 * Lives in its own module (rather than inline in `pipeline.ts`) so it can be unit-tested without
 * dragging in the pipeline's dependency graph.
 */

/**
 * Words that mark a request as a non-article written form.
 *
 * Deliberately asymmetric: a false POSITIVE only costs an article its in-body images and leaves any
 * stray `[Image N: …]` marker in the body — cosmetic, visible, fixable by an edit. A false NEGATIVE
 * splices photos into a script and silently deletes its stage directions — content corruption the
 * operator may not notice. So when a word is ambiguous, we still prefer to keep it out of this list
 * only if it is genuinely common in ordinary article topics.
 *
 * Excluded on purpose: `dialogue` and `narration`, both of which are ordinary article subject matter
 * ("the dialogue between the two nations", "the narration of the war in state media") and would
 * wrongly veto real articles.
 *
 * The word list is split by how ambiguous each noun is (see the three patterns below). Both error
 * directions have now been demonstrated in review, so neither a blanket-plural nor a singular-only
 * list is right: a bare plural over-vetoed 15 of 24 realistic article topics, while singular-only
 * let "two video scripts" through.
 *
 * A structural `format_intent.text_kind` supplied by the agent would beat inferring from prose, and
 * is the right fix when the intent schema next changes; this keyword veto is the version that works
 * against today's free-text `description`.
 */
/**
 * Words that only ever name a deliverable, never ordinary article subject matter. Safe in both
 * singular and plural, and with the hyphenated spellings ("voice-over", "shot-list").
 */
const UNAMBIGUOUS_NON_ARTICLE =
  /\b(screenplays?|story[- ]?boards?|shot[- ]?lists?|voice[- ]?overs?|monologues?|teleprompters?|sonnets?|haikus?|lyrics)\b/i

/**
 * Words that name a deliverable in the SINGULAR ("a video script", "an Instagram caption") but are
 * ordinary article subject matter in the plural: "Python scripts", "closed captions", "Quran verses",
 * "the president tweets", "Meta Threads", "poems of Mahmoud Darwish". Matching their bare plural
 * vetoed 15 of 24 realistic article descriptions in review, silently stripping real articles of their
 * images — so the plural only counts when the operator is plainly ordering several of them.
 */
const AMBIGUOUS_NON_ARTICLE_SINGULAR = /\b(script|caption|verse|tweet|thread|poem|poetry)\b/i
const AMBIGUOUS_NON_ARTICLE_PLURAL =
  /\b(?:\d+|a few|a couple of|some|several|two|three|four|five|six|ten|multiple|various)\s+(?:[\w-]+\s+){0,3}(scripts|captions|verses|tweets|threads|poems)\b/i

/** True when the operator's wording marks the piece as a non-article written form. */
function isNonArticleRequest(description: string): boolean {
  return (
    UNAMBIGUOUS_NON_ARTICLE.test(description) ||
    AMBIGUOUS_NON_ARTICLE_SINGULAR.test(description) ||
    AMBIGUOUS_NON_ARTICLE_PLURAL.test(description) ||
    // Case-SENSITIVE so the abbreviation "VO" vetoes while the surname "Vo" (as in Vo Nguyen Giap)
    // does not. It cannot live in the /i patterns above for exactly that reason.
    /\bVO\b/.test(description)
  )
}

/**
 * True when a text-modality piece should be treated as an article.
 *
 * `description` is the operator's free-form request (`format_intent.description`). When it is absent
 * — legacy fixed-spec runs, which predate free-form intent and are articles by construction — the
 * answer is true, preserving the behaviour those runs already had.
 */
export function isArticleTextRequest(description: string | null | undefined): boolean {
  if (!description) return true
  return !isNonArticleRequest(description)
}
