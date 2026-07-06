/**
 * Paper-Explainer cut-sheet — the paper_explainer variant of the reel spec (handoff §10.B).
 *
 * A URL → news explainer in A47's house style is planned as a `PaperCutSheet` (persisted in the
 * existing `ugc_reels.reel_spec` jsonb — schemaless, no new column) instead of a `ReelSpec`. Each
 * `PaperCut` is one gap-free segment on the EDL with a production tier (text card / static +
 * Ken-Burns / Seedance i2v) and an art-direction style (A ink-engraving / B collage / text).
 *
 * Plan: docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md (U1).
 * Creative contract: docs/plans/2026-07-03-001-...-HANDOFF.md (§6, §10.A/B).
 */

/** A measured narration beat (from Whisper word-alignment of the VO). Times are REAL. */
export interface MeasuredBeat {
  n: number
  startS: number
  endS: number
  voText: string
  topic?: string
}

/** Cheapest sufficient production tier for a cut. */
export type CutTier = 'text' | 'static' | 'seedance'
/** Art-direction style: A = ink-engraving, B = vintage collage, text = type card. */
export type CutStyle = 'A' | 'B' | 'text'
/** Stepped Ken-Burns move for static cuts. */
export type KenBurns = 'in' | 'out' | 'drift' | 'none'

export interface PaperCut {
  /** cut-NN, stable ordinal in spoken order. */
  id: string
  /** which measured narration beats this cut covers. */
  beatRefs: number[]
  startS: number
  endS: number
  /** the spoken line(s) under this cut. */
  voText: string
  /** text = kinetic type card (no AI image); static = AI still + stepped Ken-Burns; seedance = AI still + I2V motion. */
  tier: CutTier
  style: CutStyle
  /** overlay/baked word(s); prefer overlaying in post (baked text warps under Seedance). null if none. */
  onScreenText: string | null
  /** subject line only; the style preamble is prepended at gen time. null when tier=text. */
  imagePrompt: string | null
  /** element-action motion for Seedance I2V, <50 words, ends "paper texture stable, no warping". null unless tier=seedance. */
  motionPrompt: string | null
  /** stepped Ken-Burns move for the static tier. */
  kenburns: KenBurns | null
  /** id of another cut whose still to reuse. null if it has its own still. */
  reuseStill: string | null
  notes: string | null
  /** RUNTIME (stamped during generation, not from the LLM): the approved still url for this cut. */
  stillUrl?: string | null
  /** RUNTIME: the ai_video_generations id for this cut's Seedance clip (seedance tier only). */
  clipGenerationId?: string | null
}

export interface PaperCanvas {
  w: number
  h: number
}

export interface PaperCutSheetVideo {
  title: string
  /** kebab-case id, e.g. ibit-bitcoin-etf. */
  slug: string
  /** path/url to the rendered ElevenLabs VO this is timed to. */
  voFile: string
  totalDurationS: number
  /** timeline fps; the stepped cadence is separate. */
  fps: number
  /** stepped stop-motion fps applied to every clip in post. */
  cadenceFps: number
  canvas: PaperCanvas
  archetype: 'paper-explainer'
  accentRules?: string
}

/** Verbatim prompt blocks prepended to each cut's imagePrompt by style. */
export interface PaperStylePreambles {
  A: string
  B: string
  text_card: string
}

export interface PaperCutSheet {
  video: PaperCutSheetVideo
  stylePreambles: PaperStylePreambles
  cuts: PaperCut[]
}

// ============================================================
// Style preambles — the LOOK (ported verbatim from the source pipeline, handoff §6 / §10.A).
// Prepended to each non-text cut's imagePrompt (KTD5); the LLM writes subject lines only.
// ============================================================

export const STYLE_PREAMBLES: PaperStylePreambles = {
  A: '[A47 PAPER STYLE] Hand-drawn editorial illustration, vintage ink pen-and-engraving on textured off-white cream paper, fine cross-hatching/stippling like a Wall Street Journal hedcut / old financial-print. Black ink linework with flat ink-wash accents: deep blue = neutral/winner, green = gains, red = losses. Visible paper grain, deckled edge. Single clear subject, clean composition, generous margins. NOT 3D, NOT neon, NOT glossy. 9:16 vertical.',
  B: '[VINTAGE COLLAGE STYLE] Mid-century surreal paper-collage on aged, slightly torn paper. Desaturated retro halftone photographic cut-outs mixed with cut-paper ink shapes, visible torn edges, bits of tape, grain, sepia tone with a single red accent for losses (green for gains, blue for the winner). Scrapbook / 1960s magazine-cutout aesthetic. NOT 3D, NOT neon, NOT glossy. Avoid clear human faces (hands/objects/cut-outs OK). 9:16 vertical.',
  text_card: 'Charcoal #222 serif (Georgia/Times) headline, centered, generous negative space, on the same cream paper plate used across the video. Red #C0392B only for loss/strike words. Built in post (no AI image).',
}

/** Accent discipline (one accent per cut) — the house rule injected into planning. */
export const PAPER_ACCENT_RULES = 'red=losses/panic ONLY; blue=the winner ONLY; green=gains; one accent per emotion. Never mix.'

/** Canvas + cadence defaults for the paper-explainer archetype. */
export const PAPER_CANVAS: PaperCanvas = { w: 1080, h: 1920 }
export const PAPER_TIMELINE_FPS = 30
export const PAPER_CADENCE_FPS = 10
/** Seedance "hero" clip cap per video (cost/time) — the 3–4 biggest story turns animate. */
export const PAPER_MAX_SEEDANCE_CUTS = 9
