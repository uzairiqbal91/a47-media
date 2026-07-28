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
 * wrongly veto real articles. Bare `vo` is excluded too — it matches the surname/place "Vo"
 * ("a profile of Vo Nguyen Giap"); `voice ?over` already covers the script sense.
 *
 * EVERY noun carries an optional plural. "two video scripts" and "some captions" are the natural way
 * an operator asks for these, and a singular-only list silently lets them through — which is the
 * corrupting direction, not the harmless one.
 *
 * A structural `format_intent.text_kind` supplied by the agent would beat inferring from prose, and
 * is the right fix when the intent schema next changes; this keyword veto is the version that works
 * against today's free-text `description`.
 */
const NON_ARTICLE_TEXT_REQUEST =
  /\b(scripts?|screenplays?|storyboards?|shot ?lists?|voice ?overs?|monologues?|teleprompters?|sonnets?|poems?|poetry|haikus?|verses?|lyrics?|captions?|tweets?|threads?)\b/i

/**
 * True when a text-modality piece should be treated as an article.
 *
 * `description` is the operator's free-form request (`format_intent.description`). When it is absent
 * — legacy fixed-spec runs, which predate free-form intent and are articles by construction — the
 * answer is true, preserving the behaviour those runs already had.
 */
export function isArticleTextRequest(description: string | null | undefined): boolean {
  if (!description) return true
  return !NON_ARTICLE_TEXT_REQUEST.test(description)
}
