/**
 * Compliance gate state machine + approval orchestration (U4 / R1–R5, R7, R14).
 *
 * The legal-transition matrix (the HTD spine) lives here; every transition is applied through
 * the atomic append_compliance_audit_and_transition RPC (audit-store.ts), so the status flip
 * and the hash-chained audit row are written together. Security invariants (separation of
 * duties, approver authority, never-'Unknown' approver name, CAS) are enforced INSIDE the RPC;
 * this layer adds the legal-transition guard, submit preconditions, ruleset snapshotting, and
 * the approved-artifact hash.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { isFormatSentinel } from '@/lib/content/article-body';
import { canonicalize, sha256Hex } from './audit-chain';
import { type AppendResult, appendAuditAndTransition } from './audit-store';
import { runAdvisoryCheck, collectScannableText } from './check';
import {
  COMPLIANCE_DISCLAIMER_KEY,
  buildDisclaimerBlock,
  injectDisclaimerBlock,
  requiredDisclaimers,
  validateDisclaimerContentEquality,
} from './disclaimers';
import { GRAPHIC_CAPTION_MAX_CHARS } from '@/lib/content/caption-limits';
import {
  GRAPHIC_FORMAT,
  captionCarriesDisclaimers,
  composeDisclosedCaption,
  graphicCaption,
  carouselCaption,
  graphicScanContent,
  isGraphicContent,
  mergeGraphicScanContent,
  stripDisclaimerTexts,
} from './graphic-caption';
import {
  createRulesetSnapshot,
  hashResolvedRules,
  loadResolvedRuleset,
  MissingBaselineRulesetError,
} from './ruleset-store';

type DbClient = SupabaseClient<any, any, any>;

export type PieceStatus =
  | 'draft'
  | 'disclaimer_injected'
  | 'advisory_checked'
  | 'in_approval_queue'
  | 'approved'
  | 'rejected'
  | 'publishing'
  | 'published'
  | 'partially_published'
  | 'publish_failed'
  | 'retracted'
  | 'not_regulated'
  | 'legacy_exempt';

/** Legal transitions of the gate spine (shared by U4 here + U6 publish flow). */
export const LEGAL_TRANSITIONS: Record<PieceStatus, PieceStatus[]> = {
  draft: ['in_approval_queue'],
  disclaimer_injected: ['advisory_checked', 'in_approval_queue', 'draft'],
  advisory_checked: ['in_approval_queue', 'draft'],
  in_approval_queue: ['approved', 'rejected', 'draft'],
  rejected: ['draft', 'in_approval_queue'],
  // approved → in_approval_queue is the publish-guard's stale-ruleset re-queue (KTD4).
  approved: ['draft', 'publishing', 'in_approval_queue'],
  publishing: ['published', 'partially_published', 'publish_failed', 'in_approval_queue'],
  // published → publishing re-entry lets an ADDITIONAL approved channel publish without re-approval
  // (R9). Re-entry is hash-guarded at the chokepoint (same pinned artifact) and only adds the new
  // channel's post row; already-completed channels are never re-posted by the per-platform routes.
  published: ['retracted', 'publishing'],
  partially_published: ['publishing', 'retracted'],
  publish_failed: ['publishing', 'retracted'],
  retracted: [],
  not_regulated: [],
  legacy_exempt: [],
};

export class GateError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'GateError';
    this.code = code;
  }
}

const STATUS_BY_CODE: Record<string, number> = {
  not_found: 404,
  content_missing: 409,
  preconditions: 409,
  illegal_transition: 409,
  not_approver: 403,
  separation_of_duties: 403,
  unresolved_approver: 409,
  disclaimer_invalid: 409,
  disclaimer_inject_failed: 500,
  reason_required: 400,
  // A regulated video piece is refused until content-addressed identity lands (#264). It is a
  // state conflict (the piece carries unhashable video), so 409 — and the publish-guard backstop
  // maps the same code to 409 too, so submit/approve/publish agree on the status.
  regulated_video_unsupported: 409,
  // ENG-185. Its OWN code, not `content_missing` — that one also means "the content_output row is
  // gone" (see loadPieceArtifact), and a client keying off the code could not tell an operator-
  // actionable "write a caption" from an internal lookup failure.
  graphic_caption_missing: 409,
  // ENG-404 U4 — the workspace names a jurisdiction with no approved baseline rulebook. A
  // configuration state the operator can fix (409), not the raw 500 it used to be: the one
  // regulated workspace in production carried a hand-typed jurisdiction matching no rulebook, and
  // every submit and approve for it died with an unreadable error.
  ruleset_missing: 409,
};

/**
 * ENG-404 U4 — resolve the in-force ruleset, turning a missing baseline into a typed, readable
 * refusal instead of a raw 500.
 *
 * Every gate path that resolves a ruleset goes through here. Wrapping at the two call sites
 * individually was the alternative and is exactly the shape this codebase has been bitten by
 * before (six publish surfaces, one of them ungated): a third call site added later would inherit
 * the 500 silently.
 */
async function resolveRulesetOrGateError(
  client: DbClient,
  workspaceId: string,
  jurisdiction: string,
) {
  try {
    return await loadResolvedRuleset(client, workspaceId, jurisdiction);
  } catch (err) {
    if (err instanceof MissingBaselineRulesetError) {
      throw new GateError(
        'ruleset_missing',
        `This client is set to "${err.jurisdiction}", which has no approved rulebook. `
        + `Pick the client's country and regulator again in its compliance settings — `
        + `only regimes with an approved rulebook are offered.`,
      );
    }
    throw err;
  }
}

/** Map a gate/RPC error to an HTTP status + body. Framework-agnostic (no Next import here). */
export function gateErrorToHttp(e: unknown): { status: number; body: { error: string; code?: string } } {
  if (e instanceof GateError) {
    return { status: STATUS_BY_CODE[e.code] ?? 400, body: { error: e.message, code: e.code } };
  }
  const msg = e instanceof Error ? e.message : 'internal error';
  if (/stale compliance piece/i.test(msg)) return { status: 409, body: { error: msg, code: 'stale' } };
  if (/separation of duties/i.test(msg)) return { status: 403, body: { error: msg, code: 'separation_of_duties' } };
  if (/not a configured approver/i.test(msg)) return { status: 403, body: { error: msg, code: 'not_approver' } };
  if (/chain verification failed/i.test(msg)) return { status: 409, body: { error: msg, code: 'audit_chain_broken' } };
  return { status: 500, body: { error: msg } };
}

export function assertTransition(from: PieceStatus, to: PieceStatus): void {
  if (!LEGAL_TRANSITIONS[from]?.includes(to)) {
    throw new GateError('illegal_transition', `illegal gate transition ${from} → ${to}`);
  }
}

export interface CompliancePiece {
  id: string;
  client_workspace_id: string;
  content_output_id: string | null;
  created_by: string;
  last_editor_id: string | null;
  status: PieceStatus;
  language: string;
  version: number;
  current_approval_id: string | null;
}

export async function loadPiece(client: DbClient, pieceId: string): Promise<CompliancePiece> {
  const { data, error } = await client
    .from('compliance_pieces')
    .select('id, client_workspace_id, content_output_id, created_by, last_editor_id, status, language, version, current_approval_id')
    .eq('id', pieceId)
    .single();
  if (error || !data) throw new GateError('not_found', `compliance piece ${pieceId} not found`);
  return data as CompliancePiece;
}

/**
 * Format-aware artifact view. Carousels (the v1.0 hero) keep their editorial spec in the
 * carousel_copy / carousel_structure columns with content='CAROUSEL_FORMAT', so the gate must
 * scan + inject-the-disclaimer-into + hash THOSE, not content_outputs.content. Other formats use
 * the content jsonb. `scanContent` is where the disclaimer block lives and what the checker scans;
 * `hashInput` is the full spec the approved-artifact hash covers.
 */
export interface PieceArtifact {
  scanContent: Record<string, unknown>;
  hashInput: unknown;
  language: string;
  /** Coarse content format for the ruleset dimension (jurisdiction × FORMAT × category). Derived
   * from which artifact columns are populated; `content_outputs` carries no single format column. */
  format: string;
  /** True iff the output carries a `video_url` — the fail-closed video guard (#264) keys off THIS,
   * not `format`. A dual-populated output (e.g. carousel_copy AND video_url) resolves to
   * format='carousel' yet still ships unhashed video bytes; gating on format alone would let it
   * past the guard. video_url is excluded from the approval hash, so any video presence must block. */
  hasVideo: boolean;
  /**
   * True iff this output is a GRAPHIC whose caption is publishable text (ENG-185). The three
   * caption controls (submit inject, approve refuse, publish refuse) key off THIS, never off
   * `format` — for exactly the reason `hasVideo` exists one field up. `format` is a precedence
   * ternary, so `docs/solutions/security-issues/fail-closed-compliance-guards-two-bypass-classes.md`
   * Rule 1 applies verbatim: "a fail-closed guard keys off the actual dangerous CONDITION, never a
   * derived CLASSIFICATION another field can steer". A populated `audio_file` used to flip the label
   * to 'audio' while this branch still ran, disarming all three controls on a row whose caption
   * `extractBestText` returns FIRST and still ships.
   */
  isGraphic: boolean;
  /**
   * The GRAPHIC's stored social caption, or null for every other format (ENG-185). The publish
   * chokepoint needs it as the fallback for the two surfaces that pass no caption of their own —
   * without it they would have nothing to verify and would have to refuse outright.
   *
   * ENG-451: prefer {@link publishableCaption}, which is this for a graphic and the equivalent for
   * a carousel. This field is kept only for the one rule that is genuinely graphic-specific.
   */
  graphicCaption: string | null;
  /**
   * True iff this shape publishes a CAPTION BESIDE ITS MEDIA — graphic or carousel (ENG-451).
   *
   * This, not `isGraphic`, is the guard signal for the disclaimer controls. `isGraphic` reads as a
   * hazard-presence test and its docblock claims to be one, but it asks "is this row shaped like an
   * infographic?" The hazard is a caption that ships and that the approval hash does not bind —
   * five of six publish surfaces take it from the request body. A carousel has exactly that hazard
   * and `isGraphic` is false for it, so every caption control silently skipped.
   *
   * The existing defence one field up guards the FORMAT LADDER against reordering. It cannot help
   * here: this signal going false is not a reordering, it is a shape the ladder never described.
   */
  carriesPublishableCaption: boolean;
  /**
   * The stored caption that will ship beside the media, or null when there is none (ENG-451).
   * `infographic_image.caption` for a graphic, `carousel_copy.caption` for a carousel.
   *
   * **Null means different things for the two shapes, and the controls must not treat them alike.**
   * A graphic's caption is its ENTIRE published text, so a missing one is a defect and submit
   * refuses. A carousel's is optional commentary beside slides that carry their own copy — 933 of
   * 1101 carousels in production have none — so refusing on it at submit or approve would block
   * ~85% of carousels in a regulated workspace. The publish chokepoint still refuses, because by
   * then "no caption anywhere" means nothing carries the disclaimer.
   */
  publishableCaption: string | null;
  persistScanContent: (updated: Record<string, unknown>) => Promise<void>;
}

export async function loadPieceArtifact(client: DbClient, contentOutputId: string): Promise<PieceArtifact> {
  const { data, error } = await client
    .from('content_outputs')
    .select('id, content, carousel_copy, carousel_structure, language, generated_image_urls, hero_image, infographic_image, video_url, audio_file')
    .eq('id', contentOutputId)
    .single();
  if (error || !data) throw new GateError('content_missing', `content_output ${contentOutputId} not found`);

  const language = (data.language as string) ?? 'en';
  // ENG-185 GUARD SIGNAL — derived from the row, never from the format ladder below. A graphic is
  // marked either by its own sentinel or by carrying a caption on `infographic_image`: the latter
  // matters because `extractBestText` returns `infographic_image.caption` FIRST for ANY row, so a
  // populated graphic caption is publishable text no matter which other columns are set.
  const storedGraphicCaption = graphicCaption(data.infographic_image);
  const isGraphic = isGraphicContent(data.content) || storedGraphicCaption != null;
  // A graphic wins over the carousel test. `pipeline.ts` writes the two shapes in mutually exclusive
  // branches (a graphic row sets `infographic_image` and never `carousel_copy`), so this cannot
  // reclassify a real carousel — but were a row ever dual-populated, the carousel branch would hand
  // back `graphicCaption: null` and silently disarm all three caption controls on a caption that
  // still ships.
  const isCarousel = !isGraphic && (data.content === 'CAROUSEL_FORMAT' || data.carousel_copy != null);
  // Guard signal — independent of the format precedence below. ANY populated video_url means the
  // output ships video bytes that the approval hash does not bind (#264), even on a piece that also
  // carries carousel/text fields (which would otherwise win the format derivation).
  const hasVideo = data.video_url != null;
  // Derive the ruleset-dimension format so disclaimer/rule selection is format-aware. Was hardcoded
  // 'carousel' at every call site — a video/text/audio piece would then miss its format-specific
  // disclaimers AND wrongly match carousel-only rules. v1.0 formats: carousel (hero), video, audio,
  // text, and ENG-185's graphic.
  //
  // `graphic` sits AHEAD of `audio` so the label agrees with the branch taken below — they diverged,
  // and a graphic row with a populated `audio_file` resolved to 'audio' while still taking the
  // graphic branch. `video` stays ahead of both because `hasVideo` hard-blocks submit/approve/publish
  // regardless, so that ordering has no reachable consequence. Enforcement keys off `isGraphic`, not
  // this label, so a future ladder edit cannot silently disarm the caption controls again.
  const format = isCarousel
    ? 'carousel'
    : data.video_url
      ? 'video'
      : isGraphic
        ? GRAPHIC_FORMAT
        : data.audio_file
          ? 'audio'
          : 'text';

  // The hash MUST cover the published MEDIA, not just the copy spec — for a compliance product the
  // rendered image IS the regulated artifact, so a post-approval image swap (same copy, new image)
  // must produce a hash_mismatch at the chokepoint (R3/AE7). Image URLs are stable Supabase paths.
  // video_url is INTENTIONALLY EXCLUDED: it legitimately swaps (provider-CDN → permanent Supabase
  // reupload cron) for the SAME video, which would otherwise dead-end a regulated-video approval.
  // Video identity rests on the content_output (a re-gen forks a new output/piece); an in-place
  // video_url edit would be caught by onContentEdited instead.
  const media = {
    generated_image_urls: data.generated_image_urls ?? null,
    hero_image: data.hero_image ?? null,
    infographic_image: data.infographic_image ?? null,
  };

  if (isCarousel) {
    return {
      scanContent: (data.carousel_copy ?? {}) as Record<string, unknown>,
      hashInput: { carousel_copy: data.carousel_copy ?? null, carousel_structure: data.carousel_structure ?? null, language, media },
      language,
      format,
      hasVideo,
      isGraphic: false,
      graphicCaption: null,
      carriesPublishableCaption: true,
      publishableCaption: carouselCaption(data.carousel_copy),
      persistScanContent: async (updated) => {
        const { error: e } = await client.from('content_outputs').update({ carousel_copy: updated }).eq('id', contentOutputId);
        if (e) throw new GateError('disclaimer_inject_failed', e.message);
      },
    };
  }

  if (isGraphic) {
    // ENG-185. The caption lives on `infographic_image` beside the sentinel (ENG-182), so that is
    // what gets scanned and what an injected disclaimer is written back into. `content` stays the
    // string `'INFOGRAPHIC_FORMAT'` — the generic branch below would have handed `persistScanContent`
    // the `content` column and overwritten the sentinel with the disclaimer object, taking both
    // `gate.ts`'s own classification and `resolveArticleBody`'s refusal down with it.
    return {
      scanContent: graphicScanContent(data.infographic_image),
      hashInput: { content: data.content ?? null, language, media },
      language,
      format,
      hasVideo,
      isGraphic: true,
      graphicCaption: storedGraphicCaption,
      carriesPublishableCaption: true,
      publishableCaption: storedGraphicCaption,
      persistScanContent: async (updated) => {
        // Re-read before merging: the graphics queue writes this same column from its own cron, and
        // a wholesale write from the row we read at the top of this function would undo whatever it
        // landed in between. See mergeGraphicScanContent.
        const { data: fresh, error: readError } = await client
          .from('content_outputs')
          .select('infographic_image')
          .eq('id', contentOutputId)
          .single();
        if (readError) throw new GateError('disclaimer_inject_failed', readError.message);
        const next = mergeGraphicScanContent(fresh?.infographic_image ?? data.infographic_image, updated);
        const { error: e } = await client
          .from('content_outputs')
          .update({ infographic_image: next })
          .eq('id', contentOutputId);
        if (e) throw new GateError('disclaimer_inject_failed', e.message);
      },
    };
  }

  // ─── ENG-393 — the scan target must never be able to REPLACE the article ───
  //
  // This was `… typeof data.content === 'object' ? data.content : {}`, and `persistScanContent`
  // below writes the result straight over the `content` column. A body stored as a bare markdown
  // string — a shape `resolveArticleBody` fully supports — fell through to `{}`, so the first
  // submit of such a piece replaced the whole article with a lone disclaimer key. Silent, total,
  // and on the one class of workspace where the copy is legally sensitive.
  //
  // ENG-185 caught exactly this for the GRAPHIC sentinel and fixed it with the branch above ("the
  // generic branch below would have handed `persistScanContent` the `content` column and
  // overwritten the sentinel"). This is the same hole, left open for real prose.
  //
  // A string body is WRAPPED rather than refused: `{ content: "…" }` is a first-class shape for
  // `resolveArticleBody` (path `['content']`), so the prose is preserved byte-for-byte and the
  // disclaimer becomes its SIBLING, exactly as it is on an object-shaped row. Refusing instead
  // would dead-end the operator — `replaceArticleBody` returns a bare string for a bare string, so
  // re-saving through the editor cannot change the shape and there would be no way out.
  const scan = scanTargetFor(data.content);
  return {
    scanContent: scan,
    hashInput: { content: data.content ?? null, language, media },
    language,
    format,
    hasVideo,
    isGraphic: false,
    graphicCaption: null,
    // Text and audio publish their BODY, which the approval hash binds and the advisory check
    // already scans. There is no second, unhashed string riding alongside, so there is no caption
    // hazard to guard — widening the controls here would enforce disclaimers on prose that already
    // carries them under the reserved key.
    carriesPublishableCaption: false,
    publishableCaption: null,
    persistScanContent: async (updated) => {
      const { error: e } = await client.from('content_outputs').update({ content: updated }).eq('id', contentOutputId);
      if (e) throw new GateError('disclaimer_inject_failed', e.message);
    },
  };
}

/**
 * The object a disclaimer block may be merged into, for a piece whose text lives in `content`.
 *
 * NEVER returns an object that would lose prose: the caller writes what comes back over the whole
 * column, so anything dropped here is deleted from the client's article (ENG-393).
 *
 *   object            → itself; the block joins its existing keys, which is the shape that always worked
 *   markdown string   → `{ content: <string> }`, the wrapper shape `resolveArticleBody` reads at
 *                       path `['content']`; the prose is preserved verbatim and gains a sibling
 *   format marker     → THROWS. A row whose `content` is `CAROUSEL_FORMAT` / `INFOGRAPHIC_FORMAT`
 *                       carries no article prose at all, so there is nothing to disclaim — and both
 *                       wrapping it (which breaks the equality tests that classify the row) and
 *                       writing over it (the ENG-185 disaster) corrupt the row. The ladder above
 *                       claims these first, so reaching here means classification slipped; refuse
 *                       loudly rather than guess. `isFormatSentinel` TRIMS, which the ladder's
 *                       `data.content === 'CAROUSEL_FORMAT'` does not — so a whitespace-padded
 *                       marker lands here, and this is the arm that catches it.
 *   null / empty      → `{}`; there is no body to lose.
 */
function scanTargetFor(content: unknown): Record<string, unknown> {
  if (content && typeof content === 'object') return content as Record<string, unknown>;
  if (typeof content === 'string') {
    if (isFormatSentinel(content)) {
      throw new GateError(
        'content_missing',
        'this piece stores a format marker in `content`, not article text, so there is nothing to attach a disclaimer to — it was misclassified upstream and must not be submitted as text',
      );
    }
    if (content.trim()) return { content };
  }
  return {};
}

async function workspaceJurisdiction(client: DbClient, workspaceId: string): Promise<string | null> {
  const { data } = await client
    .from('compliance_workspace_config')
    .select('jurisdiction, brand_pack_ready')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle();
  return (data?.jurisdiction as string) ?? null;
}

/** The approved-artifact hash (R3). v1.0 hashes the content SPEC (slides + copy + disclaimer
 * block) — it catches editorial edits while tolerating benign image-URL swaps (CDN→Supabase
 * reupload). Hashing rendered bytes is the stronger form once the RTL/3rd render engine (Phase D)
 * can produce divergent bytes from the same spec. */
export function computeArtifactHash(content: unknown): string {
  return sha256Hex(canonicalize(content));
}

/**
 * Fail-closed video guard (#264). `video_url` is intentionally excluded from the approved-artifact
 * hash (it legitimately swaps on the provider-CDN → permanent-Supabase reupload), so the hash
 * cannot bind the *served video bytes*: an in-place swap to DIFFERENT bytes would not trip
 * `hash_mismatch`. Until content-addressed video identity lands (a storage etag / byte checksum
 * folded into the hash), a regulated VIDEO piece must not be approvable or publishable. Carousels,
 * images, text and audio are unaffected — their regulated artifact is already hash-bound.
 *
 * `format` is derived by `loadPieceArtifact` from which `content_outputs` columns are populated.
 */
export function isRegulatedVideoUnsupported(format: string): boolean {
  return format === 'video';
}

export const REGULATED_VIDEO_BLOCK_MESSAGE =
  'regulated video is not yet supported — content-addressed video identity (#264) must land before a video piece can be approved or published';

export interface ActorContext {
  isStaff: boolean;
  isApprover: boolean;
  isCreator: boolean;
  displayName: string | null;
}

export async function resolveActorContext(client: DbClient, piece: CompliancePiece, userId: string): Promise<ActorContext> {
  const [{ data: pub }, { data: appr }] = await Promise.all([
    client.from('publishers').select('display_name, name, is_staff').eq('id', userId).maybeSingle(),
    client
      .from('compliance_workspace_approvers')
      .select('id')
      .eq('client_workspace_id', piece.client_workspace_id)
      .eq('approver_id', userId)
      .is('revoked_at', null)
      .maybeSingle(),
  ]);
  return {
    isStaff: Boolean(pub?.is_staff),
    isApprover: Boolean(appr),
    isCreator: piece.created_by === userId,
    displayName: (pub?.display_name as string) || (pub?.name as string) || null,
  };
}

export interface SubmitPreconditions {
  ok: boolean;
  missing: string[];
}

export async function checkSubmitPreconditions(client: DbClient, workspaceId: string): Promise<SubmitPreconditions> {
  const missing: string[] = [];
  const { data: cfg } = await client
    .from('compliance_workspace_config')
    .select('jurisdiction, brand_pack_ready')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle();
  if (!cfg?.jurisdiction) missing.push('jurisdiction');
  if (!cfg?.brand_pack_ready) missing.push('brand_pack_ready');

  const { count } = await client
    .from('compliance_workspace_approvers')
    .select('id', { count: 'exact', head: true })
    .eq('client_workspace_id', workspaceId)
    .is('revoked_at', null);
  if (!count || count < 1) missing.push('approver');

  return { ok: missing.length === 0, missing };
}

/**
 * Submit a draft into the approval queue (R1): inject the mandatory disclaimer (if missing),
 * run the advisory check, and transition draft → in_approval_queue. Blocked unless the
 * workspace has a jurisdiction, a ready brand pack, and ≥1 approver (R14, AE9).
 */
export async function submitForApproval(
  client: DbClient,
  args: { pieceId: string; userId: string },
): Promise<AppendResult> {
  const piece = await loadPiece(client, args.pieceId);
  assertTransition(piece.status, 'in_approval_queue');
  if (!piece.content_output_id) throw new GateError('content_missing', 'piece has no content to submit');

  const pre = await checkSubmitPreconditions(client, piece.client_workspace_id);
  if (!pre.ok) throw new GateError('preconditions', `cannot submit: missing ${pre.missing.join(', ')}`);

  const jurisdiction = await workspaceJurisdiction(client, piece.client_workspace_id);
  if (!jurisdiction) throw new GateError('preconditions', 'workspace has no jurisdiction');

  const resolved = await resolveRulesetOrGateError(client, piece.client_workspace_id, jurisdiction);

  // Ensure the mandatory disclaimer block is present + correct (inject if missing). Structurally
  // protected under the reserved key, carrying its source snapshot for publish-time re-validation.
  const art = await loadPieceArtifact(client, piece.content_output_id);
  // Fail-closed: a regulated video piece cannot enter the approval queue until #264 lands. Gate on
  // hasVideo (video_url present) too — a dual-populated output (carousel_copy + video_url) derives
  // format='carousel' but still carries unhashable video, so format alone would let it through.
  if (isRegulatedVideoUnsupported(art.format) || art.hasVideo) throw new GateError('regulated_video_unsupported', REGULATED_VIDEO_BLOCK_MESSAGE);
  const dimension = { jurisdiction, format: art.format as string | null, category: null as string | null };
  let scan = art.scanContent;
  const required = requiredDisclaimers(resolved, dimension);
  if (required.length > 0) {
    // ENG-185: the gate must not AUTHOR published copy. A caption-less graphic used to leave submit
    // with its caption set to the disclaimer text alone (`composeDisclosedCaption` returns the tail
    // when the body is empty) — which also made `approvePiece`'s documented "nothing to disclaim on
    // is a refusal" guard unreachable, because submit always gave it something to find. Refuse here
    // instead, so the operator writes the caption and the approve-time guard means what it says.
    //
    // Scoped to "a disclaimer is actually required": with no disclaimer rule in force nothing would
    // be written, so a caption-less graphic is simply an un-captioned picture and not the gate's
    // business.
    //
    // ENG-451 deliberately did NOT widen this to `carriesPublishableCaption`. It is the one rule
    // here that is genuinely graphic-specific: a graphic's caption is its ENTIRE published text, so
    // its absence is a defect. A carousel's caption is optional commentary beside slides that carry
    // their own copy — 933 of 1101 carousels in production have none — so refusing here would block
    // ~85% of carousel submits in a regulated workspace. The carousel case is caught at the publish
    // chokepoint instead, where the operator supplies the caption and can still act on the refusal.
    if (art.isGraphic && !art.graphicCaption) {
      throw new GateError(
        'graphic_caption_missing',
        'a graphic must have a caption before it can be submitted for approval — the disclaimer is appended to the caption, it does not stand in for one. Re-generate the graphic so its copy pass writes a caption.',
      );
    }
    const blockValid = validateDisclaimerContentEquality(scan, required).ok;
    // ENG-185: for a GRAPHIC the structured block is not sufficient on its own. The block is the
    // tamper-evident record, but nobody reads a jsonb key — the caption is the entire published
    // text, so the disclaimer has to appear in the caption itself or it does not appear at all.
    // Re-derived every submit (not only when the block is missing) so a caption that had its
    // disclaimer stripped is repaired rather than passed through on a still-valid block.
    //
    // ENG-451: keyed on the CAPTION'S PRESENCE, not on the shape. A carousel ships the same kind of
    // unhashed caption and was skipping this entirely. Presence is also what keeps the rule above
    // intact — with no caption there is nothing to append to, and the gate must not author copy, so
    // a caption-less carousel simply composes nothing and is caught at the publish chokepoint.
    const captionNeedsDisclaimer =
      art.publishableCaption != null
      && !captionCarriesDisclaimers(art.publishableCaption, required).ok;

    if (!blockValid || captionNeedsDisclaimer) {
      const snapshot = await createRulesetSnapshot(client, piece.client_workspace_id, resolved);
      const block = buildDisclaimerBlock(required, snapshot.id);
      scan = injectDisclaimerBlock(scan, block);
      if (art.publishableCaption != null) {
        // `scan.caption` is the right target for BOTH shapes: the graphic's scan surface is
        // projected from `infographic_image` (caption + block), and a carousel's IS `carousel_copy`,
        // whose caption lives at the same key.
        scan = {
          ...scan,
          caption: composeDisclosedCaption(art.publishableCaption, block, GRAPHIC_CAPTION_MAX_CHARS),
        };
      }
      await art.persistScanContent(scan);
    }
  }

  // Advisory check over the editorial copy (skip the injected disclaimer block).
  //
  // ENG-185: for a graphic the disclaimer text is ALSO copied into `scan.caption`, which is not a
  // reserved key — so `skipKeys` alone no longer keeps the firm's own mandated wording out of the
  // scan. Strip the block's item texts as well, or a prohibited-phrase rule that matches inside the
  // disclaimer (the DFSA baseline ships `no risk`, and a firm may raise it to `fail`) flags — and at
  // the publish chokepoint BLOCKS — on text the gate itself inserted.
  // Gated on `isGraphic`, matching the sibling call in publish-guard: on every OTHER format the
  // reserved-key skip already excludes the disclaimer, so stripping there could only remove wording
  // the OPERATOR wrote — quietly narrowing the advisory report on formats this change is not about.
  const scannable = collectScannableText(scan, new Set([COMPLIANCE_DISCLAIMER_KEY]));
  const report = runAdvisoryCheck(
    art.carriesPublishableCaption ? stripDisclaimerTexts(scannable, required) : scannable,
    resolved,
    dimension,
  );

  return appendAuditAndTransition(client, {
    clientWorkspaceId: piece.client_workspace_id,
    compliancePieceId: piece.id,
    expectedVersion: piece.version,
    newStatus: 'in_approval_queue',
    action: 'submit',
    actorId: args.userId,
    // ENG-404 U4 (KTD3) — the ruleset's fingerprint AT SUBMIT. Dropdowns make a mid-queue
    // jurisdiction change reachable (it used to need a hand-typed edit in the SQL editor), so
    // approve compares this against the ruleset in force at approval and re-runs the advisory check
    // when they differ. Without it, a piece could be queued under one regime and approved under
    // another with the first regime's report still attached.
    detail: {
      advisoryReport: report,
      disclaimerEnforced: required.length > 0,
      rulesetContentHash: hashResolvedRules(resolved),
    },
  });
}

/**
 * Approve a queued piece (R3, R4). Resolves + snapshots the in-force ruleset, pins the approved
 * artifact hash, and transitions via the RPC — which enforces separation of duties + approver
 * authority + a resolved approver name in the same transaction.
 */
/**
 * The ruleset content hash recorded by this piece's most recent SUBMIT, or null.
 *
 * Reads the audit log rather than a column: the hash is part of the submit entry's signed content,
 * so it cannot drift from the entry it describes. `null` covers two cases that must both behave the
 * same way — a piece submitted before ENG-404 (no hash was written) and an unreadable log — and in
 * both the approve path simply skips the re-check rather than inventing a mismatch. Skipping is the
 * safe direction here: the disclaimer content-equality checks above still run unconditionally, so a
 * missing hash never removes a hard guard, only an advisory refresh.
 */
async function lastSubmitRulesetHash(client: DbClient, pieceId: string): Promise<string | null> {
  const { data } = await client
    .from('compliance_audit_log')
    .select('content')
    .eq('compliance_piece_id', pieceId)
    .eq('action', 'submit')
    .order('seq', { ascending: false })
    .limit(1)
    .maybeSingle();
  const content = (data as { content?: unknown } | null)?.content;
  if (!content || typeof content !== 'object') return null;
  const detail = (content as { detail?: unknown }).detail;
  const source = detail && typeof detail === 'object' ? detail : content;
  const hash = (source as { rulesetContentHash?: unknown }).rulesetContentHash;
  return typeof hash === 'string' && hash.length > 0 ? hash : null;
}

export async function approvePiece(
  client: DbClient,
  args: { pieceId: string; userId: string; expectedVersion?: number },
): Promise<AppendResult> {
  const piece = await loadPiece(client, args.pieceId);
  // Idempotent re-approve is allowed even though approved→approved isn't in the matrix.
  if (piece.status !== 'approved') assertTransition(piece.status, 'approved');
  if (!piece.content_output_id) throw new GateError('content_missing', 'piece has no content to approve');

  const actor = await resolveActorContext(client, piece, args.userId);
  // Fail fast (the RPC re-checks authoritatively) to avoid orphan snapshots on an unauthorized try.
  if (!actor.isApprover) throw new GateError('not_approver', 'actor is not a configured approver');
  if (actor.isCreator || piece.last_editor_id === args.userId) {
    throw new GateError('separation_of_duties', 'approver may not be the creator or last editor');
  }
  if (!actor.displayName) throw new GateError('unresolved_approver', 'cannot resolve approver name (never "Unknown")');

  const jurisdiction = await workspaceJurisdiction(client, piece.client_workspace_id);
  if (!jurisdiction) throw new GateError('preconditions', 'workspace has no jurisdiction');

  const art = await loadPieceArtifact(client, piece.content_output_id);
  // Fail-closed: a regulated video piece cannot be approved until #264 lands (its bytes are
  // not bound by the artifact hash, so a post-approval swap would be undetectable at publish).
  // hasVideo catches a dual-populated output that derives a non-'video' format yet ships video.
  if (isRegulatedVideoUnsupported(art.format) || art.hasVideo) throw new GateError('regulated_video_unsupported', REGULATED_VIDEO_BLOCK_MESSAGE);
  const resolved = await resolveRulesetOrGateError(client, piece.client_workspace_id, jurisdiction);

  // Disclaimer must be present + content-equal at approval, not just at publish.
  const required = requiredDisclaimers(resolved, { jurisdiction, format: art.format, category: null });
  if (required.length > 0) {
    const v = validateDisclaimerContentEquality(art.scanContent, required);
    if (!v.ok) throw new GateError('disclaimer_invalid', `disclaimer ${v.reason} at approval`);

    // ENG-185: a caption that ships beside the media is published text, so a valid block over a
    // caption that does not carry the disclaimer is an approval of something that cannot legally
    // ship. The publish chokepoint refuses it either way; failing here means the approver is told
    // why now, instead of signing off on a piece that dead-ends at publish.
    //
    // ENG-451: two conditions, not one, and the difference is load-bearing.
    //
    //   `art.isGraphic` — a graphic is refused even with NO caption. That is this guard's original
    //   purpose and it must stay reachable INDEPENDENTLY of submit. An earlier version of submit
    //   auto-authored a caption from the disclaimer text, which made this branch unreachable ("submit
    //   always gave it something to find"); keying only on presence would recreate exactly that hole
    //   from the other side, and a caption-less graphic would approve. Caught by
    //   `gate-graphic-caption-disclaimer.test.ts`.
    //
    //   `publishableCaption != null` — extends the rule to any other shape that HAS a caption, which
    //   is what brings carousels in. Deliberately not `carriesPublishableCaption`: that would refuse
    //   every caption-less carousel, and 933 of 1101 carousels have none, so approval would stop for
    //   ~85% of them. That case is caught at the publish chokepoint, the binding control and the one
    //   place the operator can still fix it.
    if (art.isGraphic || art.publishableCaption != null) {
      const c = captionCarriesDisclaimers(art.publishableCaption, required);
      if (!c.ok) {
        throw new GateError(
          'disclaimer_invalid',
          `the caption does not carry the required disclaimer (${c.missing.join('; ')}) — re-submit to re-inject it`,
        );
      }
    }
  }

  const snapshot = await createRulesetSnapshot(client, piece.client_workspace_id, resolved);
  const artifactHash = computeArtifactHash(art.hashInput);

  // ─── ENG-404 U4 (KTD3) — did the rulebook change while this piece sat in the queue? ───
  //
  // The jurisdiction dropdown makes a mid-queue regime change a normal operator action; before it,
  // changing one meant hand-editing a row. So the advisory report attached at submit can now be a
  // report about a DIFFERENT regime's rules than the one this approval is being made under.
  //
  // The comparison is the ruleset's content hash, not the jurisdiction string: a rulebook can also
  // be superseded in place (a new `is_current` version of the same key), which leaves the
  // jurisdiction identical and every rule different. Re-running the check costs one pure function
  // over text already loaded; getting it wrong means an approver signs off against phrases that
  // stopped applying, or misses ones that started.
  const submitHash = await lastSubmitRulesetHash(client, piece.id);
  let advisoryRecheck: ReturnType<typeof runAdvisoryCheck> | undefined;
  if (submitHash && submitHash !== snapshot.contentHash) {
    const scannable = collectScannableText(art.scanContent, new Set([COMPLIANCE_DISCLAIMER_KEY]));
    advisoryRecheck = runAdvisoryCheck(
      art.carriesPublishableCaption ? stripDisclaimerTexts(scannable, required) : scannable,
      resolved,
      { jurisdiction, format: art.format, category: null },
    );
  }

  return appendAuditAndTransition(client, {
    clientWorkspaceId: piece.client_workspace_id,
    compliancePieceId: piece.id,
    expectedVersion: args.expectedVersion ?? piece.version,
    newStatus: 'approved',
    action: 'approve',
    actorId: args.userId,
    rulesetSnapshotId: snapshot.id,
    renderedOutputHash: artifactHash,
    approval: { approverName: actor.displayName, approvedArtifactHash: artifactHash },
    detail: {
      rulesetContentHash: snapshot.contentHash,
      // Present ONLY when the rulebook actually changed, so its presence is itself the signal that
      // this approval was made against different rules than the submit it followed.
      ...(advisoryRecheck
        ? { rulesetChangedSinceSubmit: true, advisoryReport: advisoryRecheck }
        : {}),
    },
  });
}

/** Reject a queued piece with a reason (R7). Only a workspace approver may reject. */
export async function rejectPiece(
  client: DbClient,
  args: { pieceId: string; userId: string; reason: string; expectedVersion?: number },
): Promise<AppendResult> {
  const piece = await loadPiece(client, args.pieceId);
  assertTransition(piece.status, 'rejected');
  const reason = (args.reason ?? '').trim();
  if (!reason) throw new GateError('reason_required', 'a rejection reason is required');

  const actor = await resolveActorContext(client, piece, args.userId);
  if (!actor.isApprover) throw new GateError('not_approver', 'only a configured approver may reject');

  return appendAuditAndTransition(client, {
    clientWorkspaceId: piece.client_workspace_id,
    compliancePieceId: piece.id,
    expectedVersion: args.expectedVersion ?? piece.version,
    newStatus: 'rejected',
    action: 'reject',
    decision: reason,
    actorId: args.userId,
    detail: { reason },
  });
}

/**
 * Void the approval/queue state on an edit and return to draft (R5). Called by the in-canvas /
 * wizard edit cascade whenever a queued or approved piece's content changes. The RPC supersedes
 * the live approval and clears the pinned hash.
 */
export async function voidApprovalForEdit(
  client: DbClient,
  args: { pieceId: string; userId: string | null; reason?: string; expectedVersion?: number },
): Promise<AppendResult | null> {
  const piece = await loadPiece(client, args.pieceId);
  // No-op if already a draft (nothing to void).
  if (piece.status === 'draft') return null;
  assertTransition(piece.status, 'draft');

  return appendAuditAndTransition(client, {
    clientWorkspaceId: piece.client_workspace_id,
    compliancePieceId: piece.id,
    expectedVersion: args.expectedVersion ?? piece.version,
    newStatus: 'draft',
    action: 'edit_void',
    decision: args.reason ?? 'edit',
    actorId: args.userId,
    detail: { reason: args.reason ?? 'edit' },
  });
}

/** States in which a content edit must VOID the approval/queue and return the piece to draft (R5). */
const EDIT_VOIDABLE_STATES = new Set<PieceStatus>([
  'in_approval_queue',
  'approved',
  'rejected',
  'disclaimer_injected',
  'advisory_checked',
]);

export interface ContentEditResult {
  voided: boolean;
  reason: 'no_piece' | 'voided' | 'draft_tracked' | 'post_publish_edit_audited' | 'terminal_or_unregulated';
}

/** Published/terminal states whose signed artifact must not be mutated in place (R5). An edit here
 * is recorded as an integrity event (re-publish is separately hash-blocked at the chokepoint). */
const POST_PUBLISH_STATES = new Set<PieceStatus>([
  'publishing',
  'published',
  'partially_published',
  'publish_failed',
  'retracted',
]);

/**
 * Hook for content-edit routes (R5, KTD5 last-editor prong). Call after a successful content
 * mutation with the SERVICE client + the authenticated editor's uid:
 *   - bound piece in a gated state → voidApprovalForEdit (edit_void → draft, supersede approval);
 *   - bound piece still in draft  → record last_editor_id so the SoD last-editor check is accurate
 *     at approval even for pre-submission edits;
 *   - no piece / terminal / non-regulated → no-op (the publish-guard hash check backstops the
 *     post-publish case; post-publish edit→fork is a deeper follow-up).
 * Best-effort by contract: callers must not let a thrown error break the underlying edit.
 */
export async function onContentEdited(
  client: DbClient,
  contentOutputId: string,
  userId: string | null,
): Promise<ContentEditResult> {
  const { data } = await client
    .from('compliance_pieces')
    .select('id, client_workspace_id, content_output_id, created_by, last_editor_id, status, language, version, current_approval_id')
    .eq('content_output_id', contentOutputId)
    .maybeSingle();
  if (!data) return { voided: false, reason: 'no_piece' };
  const piece = data as CompliancePiece;

  if (EDIT_VOIDABLE_STATES.has(piece.status)) {
    // A genuine edit voids the approval/queue (system/internal edits attribute to 'system').
    await voidApprovalForEdit(client, {
      pieceId: piece.id,
      userId,
      reason: 'content edited',
      expectedVersion: piece.version,
    });
    return { voided: true, reason: 'voided' };
  }

  if (piece.status === 'draft') {
    // Track the editor for the SoD last-editor prong. Skip for system/internal edits (userId null)
    // so we never CLEAR a real last_editor_id with a null.
    if (userId) {
      await client
        .from('compliance_pieces')
        .update({ last_editor_id: userId, updated_at: new Date().toISOString() })
        .eq('id', piece.id);
    }
    return { voided: false, reason: 'draft_tracked' };
  }

  if (POST_PUBLISH_STATES.has(piece.status)) {
    // R5: the signed/published artifact must not be mutated in place. The edit already persisted
    // (this hook is post-mutation) and re-publish is hash-blocked at the chokepoint, but we MUST
    // record the out-of-band edit in the audit trail (R6) — never silently swallow it. Audit-only
    // append (no transition, no CAS).
    await appendAuditAndTransition(client, {
      clientWorkspaceId: piece.client_workspace_id,
      compliancePieceId: piece.id,
      expectedVersion: null,
      newStatus: null,
      action: 'post_publish_edit',
      actorId: userId,
      detail: {
        warning: 'signed/published artifact was edited out-of-band; re-publish is hash-blocked (R5/R6)',
        status: piece.status,
      },
    });
    return { voided: false, reason: 'post_publish_edit_audited' };
  }

  // not_regulated / legacy_exempt → truly non-regulated, no-op.
  return { voided: false, reason: 'terminal_or_unregulated' };
}
