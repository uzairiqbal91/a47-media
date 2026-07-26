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
  if (!infographicImage || typeof infographicImage !== 'object') return null;
  const caption = (infographicImage as Record<string, unknown>).caption;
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
  const expected = required
    .map((r) => (r.disclaimerText ?? '').trim())
    .filter((t) => t.length > 0);
  if (expected.length === 0) return { ok: true, missing: [] };

  const haystack = normalizeForMatch(caption ?? '');
  if (!haystack) return { ok: false, missing: expected };

  const missing = expected.filter((t) => !haystack.includes(normalizeForMatch(t)));
  return { ok: missing.length === 0, missing };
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

  const composed = `${body}\n\n${tail}`;
  if (!maxChars || composed.length <= maxChars) return composed;

  // Clamp the body, never the disclaimer. `\n\n` is the two characters of separator.
  const roomForBody = maxChars - tail.length - 2;
  if (roomForBody <= 0) return tail.slice(0, maxChars);
  return `${body.slice(0, roomForBody).trimEnd()}\n\n${tail}`;
}
