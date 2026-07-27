/**
 * Research-source provenance formatting.
 *
 * Content produced via the Mission Control agent that was DERIVED FROM RESEARCH must carry its
 * research sources when it is published — a `Sources` footnote at the end of a text body, or a
 * `Sources:` block appended to the caption/description that ships alongside a video/graphic/audio
 * asset. This module is the single formatter for both, so every publish route renders provenance
 * identically.
 *
 * Sources originate on `news.sources` (written by researchTopicToArticle) and are persisted onto
 * `content_outputs.sources` at generation time. See
 * docs/plans/2026-07-21-001-feat-research-source-provenance-plan.md.
 */

import { MAX_CITED_SET_SIZE } from '@/lib/content/source-budget'

export interface Source {
  url: string
  title?: string
  source_name?: string
  published_date?: string
  /**
   * Verification carriage (source-verification U2/U3). Written onto `news.sources` by
   * researchTopicToArticle for each VERIFIED survivor and preserved through this normalizer so the
   * publish-time claim check (U8) can read what was verified WITHOUT re-fetching. `normalizeSources`
   * runs on the exact `news.sources → content_outputs.sources` copy hop, and a whitelist that dropped
   * these would make R23 inert (and U8, being fail-closed, would then block every factual publish).
   * Free-form jsonb — no migration. Absent on legacy/citation-only entries.
   */
  excerpt?: string
  excerpt_hash?: string
  /**
   * Evidence-contract version of `excerpt` (ENG-135 U3; written as `EXCERPT_VERSION` by the verifier).
   * `>= 2` means the excerpt is the topic-relevant 4,000-char window of the ARTICLE BODY; absent means
   * a pre-fix head-500 slice that on a real news template is page chrome, which U8 was never
   * calibrated for. `checkClaims` skips the claim check when NO source carries the marker, so a
   * pre-fix piece is not permanently unpublishable. Dropping this field from the whitelist below
   * would route every NEW row down that skip and disable U8 entirely — see R-D in the plan.
   */
  excerpt_v?: number
  final_url?: string
}

/**
 * Re-cap on the `news.sources → content_outputs.sources` copy hop, so any consumer path is bounded.
 *
 * DERIVED, never a literal (ENG-176 KTD18). While this was a flat 5 it silently truncated a cited set
 * that legitimately held more — an operator pastes six URLs, `selectCitedSurvivors` pins all six, the
 * writer drafts from six excerpts, and this hop persists five. The writer would then have read
 * evidence the publish-time claim check never sees: the exact writer/gate SET divergence ENG-170 R2
 * closed one call earlier. It must track {@link MAX_CITED_SET_SIZE}, which tracks the evidence budget.
 */
const MAX_SOURCES = MAX_CITED_SET_SIZE

/**
 * Per-platform caption character budgets. Used to decide the full-vs-domains compact fallback for
 * the appended sources block. Conservative values (the real limits are these or higher), so we
 * never over-fill. Unknown platforms get a generous default.
 */
export const PLATFORM_CAPTION_LIMIT: Record<string, number> = {
  x: 280,
  twitter: 280,
  instagram: 2200,
  tiktok: 2200,
  linkedin: 3000,
  facebook: 63206,
  youtube: 5000,
  threads: 500,
}

export function platformCaptionLimit(platform: string | null | undefined): number {
  if (!platform) return 3000
  return PLATFORM_CAPTION_LIMIT[platform.toLowerCase()] ?? 3000
}

/** Extract a bare hostname (`www.` stripped) from a URL, or '' if it isn't a valid http(s) URL. */
export function hostnameOf(url: string): string {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    return u.hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * Coerce arbitrary jsonb (news.sources / content_outputs.sources) into a clean Source[]:
 * keep only entries with a valid http(s) URL, dedupe by URL, cap at MAX_SOURCES. Order preserved.
 */
export function normalizeSources(raw: unknown): Source[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: Source[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const url = typeof e.url === 'string' ? e.url.trim() : ''
    if (!url || !hostnameOf(url)) continue
    if (seen.has(url)) continue
    seen.add(url)
    out.push({
      url,
      title: typeof e.title === 'string' ? e.title : undefined,
      source_name: typeof e.source_name === 'string' ? e.source_name : undefined,
      published_date: typeof e.published_date === 'string' ? e.published_date : undefined,
      // Preserve the verification carriage (U2/U3 → U8). This normalizer is the one hop that copies
      // news.sources into content_outputs.sources; a whitelist that dropped these would make R23 inert.
      excerpt: typeof e.excerpt === 'string' ? e.excerpt : undefined,
      excerpt_hash: typeof e.excerpt_hash === 'string' ? e.excerpt_hash : undefined,
      // ENG-135 U3: the evidence-contract marker rides the SAME hop. A non-numeric value is treated as
      // absent (legacy), which is the fail-safe direction — it skips U8 rather than judging chrome.
      excerpt_v: typeof e.excerpt_v === 'number' ? e.excerpt_v : undefined,
      final_url: typeof e.final_url === 'string' ? e.final_url : undefined,
    })
    if (out.length >= MAX_SOURCES) break
  }
  return out
}

/** Display label for a source: publication name if we have one, else the hostname. */
function sourceLabel(s: Source): string {
  const name = (s.source_name || s.title || '').trim()
  return name || hostnameOf(s.url)
}

/** The marker every rendered block starts with — used to detect/avoid double-appending. */
export const SOURCES_MARKER = 'Sources:'

/**
 * STRUCTURAL marker that only OUR text-body footnote emits (`formatSourceFootnote` /
 * `appendFootnoteToTextContent`): the `---` rule line immediately above `Sources:`. Unlike the bare
 * `SOURCES_MARKER` substring, a caption/body a user or model authored with a fabricated "Sources:"
 * line does NOT contain this, so deduping on it prevents a fabricated line from suppressing the real
 * verified footnote. The WordPress route pioneered this; it is centralised here so every caller
 * dedupes identically.
 */
export const STRUCTURAL_SOURCES_MARKER = `---\n${SOURCES_MARKER}`

/**
 * True if a caption/body already carries a rendered sources block (avoid double-append).
 *
 * DELIBERATELY a bare-substring test — retained for callers that only need a cheap "does this text
 * mention sources at all" check. It is NOT safe as an idempotency guard against fabricated input:
 * a client/model caption containing the literal "Sources:" trips it. Publish gating that must not
 * let a fabricated line suppress the real verified sources uses {@link hasStructuredSourcesBlock}
 * (or dedupes against the exact emitted block) instead.
 */
export function hasSourcesBlock(text: string | null | undefined): boolean {
  return !!text && text.includes(SOURCES_MARKER)
}

/**
 * True if a body already carries OUR structural footnote (the `---\nSources:` rule). Safe as an
 * idempotency guard against attacker/model-authored text: a fabricated bare "Sources:" line does
 * NOT satisfy it, so the real verified footnote is still appended rather than silently dropped.
 */
export function hasStructuredSourcesBlock(text: string | null | undefined): boolean {
  return !!text && text.includes(STRUCTURAL_SOURCES_MARKER)
}

/**
 * Text-body footnote (generous, no char budget): a `Sources` list under a rule.
 *
 *   \n\n---\nSources:\n1. Reuters — https://…\n2. Bloomberg — https://…
 *
 * Returns '' for no sources.
 */
export function formatSourceFootnote(sources: Source[]): string {
  const list = normalizeSources(sources)
  if (list.length === 0) return ''
  const lines = list.map((s, i) => `${i + 1}. ${sourceLabel(s)} — ${s.url}`)
  return `\n\n---\n${SOURCES_MARKER}\n${lines.join('\n')}`
}

/**
 * Bake the `Sources` footnote INTO a generated text-content object's body so the sources are part of
 * the story itself — visible in the workspace/history story view, copied, downloaded, and carried to
 * the published caption. Mutates in place. Targets the same field `FormatContentDisplay` renders:
 * the `content.content` wrapper's (or top-level) `body` / `full_text` / `conclusion` string. No-op
 * when there are no sources, no body-like field, or a footnote is already present. TEXT ONLY — audio
 * narration and video scripts stay clean (their provenance rides the caption at publish).
 */
export function appendFootnoteToTextContent(parsed: unknown, sources: Source[]): void {
  const footnote = formatSourceFootnote(sources)
  if (!footnote || !parsed || typeof parsed !== 'object') return
  const root = parsed as Record<string, unknown>
  const inner =
    root.content && typeof root.content === 'object'
      ? (root.content as Record<string, unknown>)
      : root
  for (const field of ['body', 'full_text', 'conclusion'] as const) {
    const val = inner[field]
    if (typeof val === 'string') {
      if (!hasSourcesBlock(val)) inner[field] = val + footnote
      return
    }
  }
}

/**
 * Caption sources block with the compact/domains fallback, fitted to `maxChars` (the space LEFT in
 * the caption after the existing text). Strategy:
 *   1. Full form `\n\nSources:\n1. Reuters — https://…` if it fits.
 *   2. Else domains-only `\n\nSources: reuters.com, bloomberg.com`, dropping sources from the end
 *      until it fits.
 *   3. If not even one domain fits, return '' (caller/gate decides whether that blocks publish).
 *
 * maxChars <= 0 → '' (no room at all).
 */
export function formatSourceCaption(sources: Source[], opts: { maxChars: number }): string {
  const list = normalizeSources(sources)
  if (list.length === 0 || opts.maxChars <= 0) return ''

  // 1. Full form.
  const full = `\n\n${SOURCES_MARKER}\n${list.map((s, i) => `${i + 1}. ${sourceLabel(s)} — ${s.url}`).join('\n')}`
  if (full.length <= opts.maxChars) return full

  // 2. Domains-only, truncating the count from the end until it fits.
  const domains = list.map((s) => hostnameOf(s.url)).filter(Boolean)
  for (let n = domains.length; n >= 1; n--) {
    const block = `\n\n${SOURCES_MARKER} ${domains.slice(0, n).join(', ')}`
    if (block.length <= opts.maxChars) return block
  }

  // 3. Nothing fits.
  return ''
}
