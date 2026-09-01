/**
 * ENG-185 — the disclaimer machinery for a GRAPHIC's social caption.
 *
 * A graphic is the one publishable shape whose text does not live in `content_outputs.content`.
 * `content` is the literal sentinel `'INFOGRAPHIC_FORMAT'` (two load-bearing readers classify by
 * it: `gate.ts` and `resolveArticleBody`), and the caption rides the `infographic_image` jsonb
 * beside it — deliberately, per ENG-182. So the gate's normal path, which scans and injects into
 * whatever `scanContent` points at, has nothing to read and nowhere safe to write.
 *
 * Two rules this module exists to hold:
 *
 *  1. **`content` is never written.** The gate's generic `persistScanContent` updates `content`;
 *     for a graphic that would clobber the sentinel with `{__compliance_disclaimer: …}` and turn
 *     the row into an unrecognised text piece. Everything here targets `infographic_image`.
 *
 *  2. **The scan surface is the CAPTION, not the jsonb.** `collectScannableText` walks every
 *     string it is handed; the raw `infographic_image` carries `prompt_used` (the entire image
 *     prompt), `image_url`, `storage_path`, `model`. Scanning those raises flags about text no
 *     reader ever sees and would make a prohibited-phrase rule fire on our own prompt wording.
 *     {@link graphicScanContent} projects the jsonb down to the two keys the gate owns.
 *
 * The structured block is the tamper-evident record (it is what `validateDisclaimerContentEquality`
 * checks and what the approval hash binds via `media.infographic_image`). But a structured key is
 * not something a reader sees, and for a graphic the caption IS the published text — so the
 * disclaimer must also appear literally in the caption that ships. {@link composeDisclosedCaption}
 * puts it there; {@link captionCarriesDisclaimers} is what the publish chokepoint verifies, on the
 * caption ACTUALLY being posted rather than on the one we stored (the operator can retype it).
 */

import { type DisclaimerBlock, COMPLIANCE_DISCLAIMER_KEY, extractDisclaimerBlock } from './disclaimers';
import type { ComplianceRule } from './ruleset';

/**
 * The ruleset dimension a graphic resolves to.
 *
 * Before this, `loadPieceArtifact` derived `'text'` for a graphic (nothing else matched), which is
 * wrong in both directions: a firm's text-body disclaimer applied to a picture caption, and a
 * graphic-specific rule could not be expressed at all. `null`-format rules still apply to graphics,
 * as they apply to every format.
 */
export const GRAPHIC_FORMAT = 'graphic';

/** The `content_outputs.content` sentinel that marks a row as a graphic. */
export const INFOGRAPHIC_SENTINEL = 'INFOGRAPHIC_FORMAT';

export function isGraphicContent(content: unknown): boolean {
  return typeof content === 'string' && content.trim() === INFOGRAPHIC_SENTINEL;
}

/** The caption as stored on the `infographic_image` jsonb, or null when there is none. */
export function graphicCaption(infographicImage: unknown): string | null {
  return captionField(infographicImage);
}

/**
 * The caption as stored on `carousel_copy`, or null when there is none (ENG-451).
 *
 * A carousel ships this string beside its slides, taken from the request body on five of the six
 * publish surfaces — the same unhashed-caption hazard `graphicCaption` exists for.
 *
 * Unlike a graphic's, this caption is genuinely OPTIONAL: 933 of 1101 carousels in production carry
 * none. So `null` here is an ordinary carousel, never a defect — see the control table on
 * `PieceArtifact.publishableCaption` for which rules may and may not refuse on it.
 */
export function carouselCaption(carouselCopy: unknown): string | null {
  return captionField(carouselCopy);
}

/** Shared reader: a non-empty `caption` string on a jsonb column, else null. */
function captionField(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const caption = (value as Record<string, unknown>).caption;
  return typeof caption === 'string' && caption.trim() ? caption : null;
}

/**
 * Project `infographic_image` down to the gate's scan surface: the caption and the protected
 * disclaimer block, nothing else. See the module header for why handing over the whole jsonb is
 * not an option.
 */
export function graphicScanContent(infographicImage: unknown): Record<string, unknown> {
  const scan: Record<string, unknown> = { caption: graphicCaption(infographicImage) };
  const block = extractDisclaimerBlock(infographicImage);
  if (block) scan[COMPLIANCE_DISCLAIMER_KEY] = block;
  return scan;
}

/**
 * Fold the gate's updated scan surface back onto the CURRENT `infographic_image`, preserving every
 * key the gate does not own.
 *
 * The merge is not cosmetic. `infographic_image` has a second live writer — the graphics queue
 * (`attachRenderedInfographic`, `patchInfographicLifecycle`) flips `status`, attaches `image_url`
 * and counts `attempts` on its own cron. A wholesale column overwrite from a row the gate read
 * moments earlier would silently undo whichever of those landed in between; ENG-179 R9 is the same
 * failure one step milder ("a caption is written but never shown").
 */
export function mergeGraphicScanContent(
  current: unknown,
  updated: Record<string, unknown>,
): Record<string, unknown> {
  const base = (current && typeof current === 'object' ? current : {}) as Record<string, unknown>;
  const next: Record<string, unknown> = { ...base };

  // Only the two keys the gate owns are written back.
  if ('caption' in updated) next.caption = updated.caption ?? null;
  const block = updated[COMPLIANCE_DISCLAIMER_KEY];
  if (block === undefined || block === null) delete next[COMPLIANCE_DISCLAIMER_KEY];
  else next[COMPLIANCE_DISCLAIMER_KEY] = block;

  return next;
}

/** Case- and whitespace-insensitive form used for "does this text contain that disclaimer". */
export function normalizeForMatch(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

export interface CaptionDisclaimerCheck {
  ok: boolean;
  /** The disclaimer texts that are required but absent from the caption. */
  missing: string[];
}

/**
 * Does the caption that is ABOUT TO SHIP carry every required disclaimer?
 *
 * Checked against the caption in hand at the publish chokepoint, not against the stored one: five of
 * the six publish surfaces take their caption from the request body, so the operator can retype or
 * delete anything we injected. Substring matching (normalised) rather than equality — a compliant
 * caption is the editorial text PLUS the disclaimer, in whatever order the operator arranged them.
 */
export function captionCarriesDisclaimers(
  caption: string | null | undefined,
  required: ComplianceRule[],
): CaptionDisclaimerCheck {
  return textCarriesDisclaimers(
    caption,
    required.map((r) => (r.disclaimerText ?? '').trim()),
  );
}

/**
 * The same presence test over already-extracted disclaimer TEXTS rather than rules — so the clamp in
 * {@link composeDisclosedCaption} can verify its own output against the block it just composed from,
 * without a `ComplianceRule[]` it does not have.
 */
export function textCarriesDisclaimers(
  caption: string | null | undefined,
  texts: string[],
): CaptionDisclaimerCheck {
  const expected = texts.map((t) => t.trim()).filter((t) => t.length > 0);
  if (expected.length === 0) return { ok: true, missing: [] };

  const haystack = normalizeForMatch(caption ?? '');
  if (!haystack) return { ok: false, missing: expected };

  const missing = expected.filter((t) => !haystack.includes(normalizeForMatch(t)));
  return { ok: missing.length === 0, missing };
}

/**
 * Remove every required disclaimer's text from a scannable string (ENG-185).
 *
 * The prohibited-phrase checker must judge the operator's EDITORIAL copy. `collectScannableText`'s
 * `skipKeys` achieves that while the disclaimer lives only under the reserved key — but for a graphic
 * a copy of it also lives in `caption`, which is ordinary scannable text. Without this, a firm whose
 * mandated disclaimer happens to contain a phrase its own ruleset prohibits (the AE-DFSA baseline
 * ships `no risk`, and `resolveRuleset` lets a firm raise it to `fail`) gets a piece the gate itself
 * made unpublishable, refused with a message blaming copy the operator never wrote.
 *
 * Matching is on the raw text, not the normalised form: this rewrites the string that gets scanned,
 * so offsets must stay meaningful. A disclaimer whose whitespace was reflowed is not stripped — the
 * conservative direction, since over-stripping would hide a real violation.
 *
 * The removed span is replaced by a NON-WHITESPACE sentinel, not a space. `buildPhraseRegex` joins
 * its words with `\s+`, so collapsing "…guaranteed" + <disclaimer> + "returns…" to a space would
 * splice a prohibited phrase nobody wrote and BLOCK the publish on it. A non-word, non-space
 * character cannot be crossed by `\s+` or by a `\b` boundary.
 */
const STRIP_SENTINEL = ' | ';

export function stripDisclaimerTexts(text: string, required: ComplianceRule[]): string {
  let out = text;
  for (const rule of required) {
    const t = (rule.disclaimerText ?? '').trim();
    if (!t) continue;
    out = out.split(t).join(STRIP_SENTINEL);
  }
  return out;
}

/**
 * The caption as it should be POSTED: the editorial caption with any absent disclaimer appended.
 *
 * Idempotent — a disclaimer already present (in any casing/spacing) is not repeated, so re-opening
 * the composer or re-submitting does not stack copies.
 *
 * When the result would exceed `maxChars` the EDITORIAL text is clamped and the disclaimer kept
 * whole. That direction is not negotiable: a truncated legal disclaimer is worse than a truncated
 * headline, and the ceiling (Instagram's 2,200) is a platform limit that applies to the shipped
 * string, not an internal one we can wish away.
 */
export function composeDisclosedCaption(
  caption: string | null | undefined,
  block: DisclaimerBlock | null,
  maxChars?: number,
): string {
  const body = (caption ?? '').trim();
  const items = (block?.items ?? []).map((i) => i.text.trim()).filter((t) => t.length > 0);

  const present = normalizeForMatch(body);
  const toAppend = items.filter((t) => !present.includes(normalizeForMatch(t)));
  if (toAppend.length === 0) return body;

  const tail = toAppend.join('\n');
  if (!body) return tail;

  // SINGLE newline, not a blank line. X's `splitIntoTweetSegments` breaks on `/\n{2,}/` BEFORE any
  // length test, and `body.media` rides only the first segment — so a blank line here put every
  // gate-authored caption's disclaimer in a reply to the picture rather than on it, and the publish
  // chokepoint then refused 100% of regulated graphic X posts, naming a disclaimer the operator
  // could plainly see in the composer. One newline still renders the disclaimer on its own line
  // everywhere; it just does not start a new tweet.
  const composed = `${body}\n${tail}`;
  if (!maxChars || composed.length <= maxChars) return composed;

  // ── The clamp ────────────────────────────────────────────────────────────────────────────────
  //
  // Two rules, and the second is the one that is easy to get wrong.
  //
  // 1. The disclaimer is NEVER sliced. `tail.slice(0, maxChars)` used to truncate a legal disclaimer
  //    mid-sentence — the exact inversion of this function's own rule — and the truncated result
  //    then failed `captionCarriesDisclaimers` at approve, whose remedy ("re-submit to re-inject
  //    it") recomputed the identical truncation. That is a piece no one can ever approve.
  //
  // 2. The body is clamped, not DISCARDED. A body slice cuts from the end, which is exactly where a
  //    previously-appended disclaimer sits — so a caption already near the ceiling that gains a
  //    second required disclaimer would have the first one clipped, and the next submit would clip
  //    the second, oscillating forever. The fix is not to throw the body away (that silently
  //    destroys ~2,000 characters of the operator's copy, which submit then PERSISTS): it is to
  //    lift the disclaimers out of the body first and re-append the full set once. What is clamped
  //    is then only editorial text, and the result is stable across re-submits.
  const allTail = items.join('\n');
  const bare = removeTexts(body, items);
  const roomForBody = maxChars - allTail.length - 1; // -1 for the single `\n` separator

  // Only when the disclaimers alone do not fit does the body go entirely — and even then the
  // disclaimers ship whole rather than cut. This is the one path that may exceed `maxChars`; the
  // platform will reject it, which is a louder and safer failure than a truncated legal notice.
  if (roomForBody <= 0) return allTail;
  if (!bare) return allTail;
  return `${bare.slice(0, roomForBody).trimEnd()}\n${allTail}`;
}

/**
 * Lift each disclaimer out of `source` (literal, all occurrences), so the clamp re-appends the full
 * set exactly once instead of clipping a copy the body already carried.
 *
 * Fragments are trimmed and EMPTY ones dropped, which is what keeps the ordinary case clean: a
 * disclaimer appended to the end leaves `['body', '']` → `'body'`, with no stray separator in
 * shipped copy. Only a genuinely INTERIOR removal leaves a joiner, and that joiner is the
 * non-whitespace {@link STRIP_SENTINEL} rather than a space — `buildPhraseRegex` joins its words
 * with `\s+`, so collapsing "…guaranteed" + <disclaimer> + "returns…" to whitespace would splice a
 * prohibited phrase nobody wrote. That output is PERSISTED and SHIPPED here, not merely scanned, so
 * the splice would then be refused at publish as `caption_prohibited` on invented copy — with the
 * next submit recomputing it identically.
 */
function removeTexts(source: string, texts: string[]): string {
  let out = source;
  for (const t of texts) {
    if (!t) continue;
    out = out.split(t).map((s) => s.trim()).filter(Boolean).join(STRIP_SENTINEL);
  }
  return out.trim();
}
