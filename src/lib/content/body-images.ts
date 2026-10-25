/**
 * In-body article images — one image per ~200 words of a TEXT story, each tied to the paragraph it
 * sits with, sourced from the cited source most relevant to that paragraph (AI fallback).
 *
 * Motivation (lead feedback, Jul 2026): a 1,000-word article carrying a single hero image reads
 * thin — real long-form publishing threads photos through the body. The rule is a hard ratio: one
 * image per 200 words. The hero counts as image #1 (the first ~200 words); every subsequent ~200-word
 * chunk gets its own inline image placed just before it. So:
 *   0–200 words   → hero only            (1 image)
 *   200–400       → hero + 1 body image  (2)
 *   1,000         → hero + 4             (5)
 *   1,400         → hero + 6             (7)
 *
 * Relevance: the body has no per-paragraph source attribution, so we match each chunk to its most
 * semantically similar cited source by embedding cosine similarity (`generateEmbeddings`). That
 * source's `og:image` — validated by the same guards as the hero (SSRF-safe download, logo/icon
 * rejection, min-dimensions, photo byte-density) — becomes the chunk's image. Each source photo is
 * used at most once (a source has one `og:image`); a chunk whose best sources are exhausted or have
 * no usable photo falls back to an AI illustration generated from the chunk's own text. Every image
 * carries the client watermark, exactly like the hero.
 *
 * Images are embedded as markdown `![](url)` at chunk boundaries in the SAME body field the reader,
 * editor, copy/export, and publish paths all resolve through (`resolveArticleBody`), so they
 * propagate everywhere for free. Best-effort and non-blocking: any failure leaves the body untouched.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { generateEmbeddings } from '@/lib/ai/embeddings'
import { buildHeroImagePrompt } from '@/lib/ai/hero-image-prompts'
import { compactPng } from '@/lib/storage/compact-picture'
import {
  applyHeroWatermark,
  cropSourceBufferToHero,
  renderHeroImageBytes,
  SOURCE_HERO_MODEL,
} from '@/lib/content/hero-image'
import { fetchUsableSourcePhoto } from '@/lib/content/source-photo-validation'
import type { WatermarkConfig } from '@/lib/brand/watermark-defaults'
import { resolveArticleBody, replaceArticleBody } from '@/lib/content/article-body'
import { extractSourceImageUrl } from '@/lib/content/source-image'
import {
  hasStructuredSourcesBlock,
  hostnameOf,
  STRUCTURAL_SOURCES_MARKER,
  type Source,
} from '@/lib/content/sources'
import { SEEDREAM_MODEL } from '@/lib/ai/ai-image-models'

/** The hard ratio: one image per this many words (hero counts as the first). */
export const WORDS_PER_IMAGE = 200
/** Cap total images per story regardless of length — a sanity bound on cost/latency. */
const MAX_IMAGES_PER_STORY = 8
/** How many render+upload jobs run at once (Seedream calls dominate latency). */
const RENDER_CONCURRENCY = 3
/**
 * Wall-clock ceiling for the whole in-body pass — source probing AND renders. Mirrors the hero
 * cascade's `CASCADE_TOTAL_BUDGET_MS` (`source-image.ts`), which exists for the identical failure:
 * third-party publishers that hang rather than refuse. Past the deadline we stop starting new work
 * and ship whatever images already rendered, so a slow story degrades instead of losing the write.
 */
const BODY_IMAGES_TOTAL_BUDGET_MS = 90_000
/**
 * Don't start an AI render with less than this left. A generator handed a near-zero budget fails the
 * way a provider outage does, so the log would blame the vendor for our own budget decision.
 */
const MIN_AI_RENDER_MS = 20_000

/** Count whitespace-delimited words. */
export function countWords(text: string): number {
  const t = text.trim()
  return t ? t.split(/\s+/).length : 0
}

/**
 * Target image count for a prose body of `wordCount` words: ceil(words / 200), at least 1, capped.
 * This is the TOTAL including the hero.
 */
export function targetImageCount(wordCount: number): number {
  return Math.min(MAX_IMAGES_PER_STORY, Math.max(1, Math.ceil(wordCount / WORDS_PER_IMAGE)))
}

/**
 * Split the appended `Sources:` footnote off the end of a body so image insertion only touches the
 * article prose (we never want an image dropped in front of the sources list).
 *
 * Detects ONLY our own footnote, via the STRUCTURAL marker (`---\nSources:`) that
 * `appendFootnoteToTextContent` emits. The bare `hasSourcesBlock` substring test is deliberately
 * unsafe for a boundary decision like this one (see its docstring in `sources.ts` and
 * `docs/solutions/security-issues/bare-substring-dedupe-drops-verified-sources.md`): a story whose
 * PROSE legitimately contains the literal "Sources:" would otherwise be cut at that word, and every
 * paragraph after it silently excluded from image placement. `lastIndexOf` so a body that quotes the
 * rule earlier still splits at the real trailing footnote.
 */
export function splitBodyAndFootnote(body: string): { prose: string; footnote: string } {
  if (!hasStructuredSourcesBlock(body)) return { prose: body, footnote: '' }
  const cut = body.lastIndexOf(STRUCTURAL_SOURCES_MARKER)
  if (cut < 0) return { prose: body, footnote: '' }
  return { prose: body.slice(0, cut).replace(/\s+$/, ''), footnote: body.slice(cut) }
}

/**
 * Greedily pack the prose paragraphs into ~200-word chunks: accumulate whole paragraphs until the
 * running chunk reaches WORDS_PER_IMAGE, then start the next. Returns the chunk strings in order
 * (each a `\n\n`-joined run of paragraphs). Never splits mid-paragraph, so a single huge paragraph
 * stays one chunk — the article simply gets fewer images than the raw ratio would suggest.
 *
 * The chunk COUNT is naturally ≈ ceil(words / 200); the first chunk is the hero's (image #1) and each
 * later chunk gets one inline image.
 */
export function splitProseIntoChunks(prose: string): string[] {
  const paragraphs = prose
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
  if (paragraphs.length === 0) return []

  const chunks: string[] = []
  let current: string[] = []
  let currentWords = 0
  for (const p of paragraphs) {
    current.push(p)
    currentWords += countWords(p)
    if (currentWords >= WORDS_PER_IMAGE) {
      chunks.push(current.join('\n\n'))
      current = []
      currentWords = 0
    }
  }
  if (current.length) {
    // A short trailing remainder folds into the previous chunk rather than spawning a thin image.
    if (chunks.length && currentWords < WORDS_PER_IMAGE / 2) {
      chunks[chunks.length - 1] += '\n\n' + current.join('\n\n')
    } else {
      chunks.push(current.join('\n\n'))
    }
  }
  return chunks
}

/** Cosine similarity of two equal-length vectors; 0 when either is degenerate. */
function cosine(a: number[], b: number[]): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  if (na === 0 || nb === 0) return 0
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

/**
 * A stable key for de-duplicating image URLs. Lower-cases the host, drops the protocol, a trailing
 * slash, and cache-busting query strings so the same og:image referenced two slightly different ways
 * (http vs https, ?w=1200, trailing slash) still collides. Falls back to the trimmed raw string when
 * the URL can't be parsed; returns null for empty/nullish input.
 */
function normalizeImageUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const trimmed = url.trim()
  if (!trimmed) return null
  try {
    const u = new URL(trimmed)
    return `${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`
  } catch {
    return trimmed.toLowerCase()
  }
}

/**
 * For each chunk, rank the sources by relevance (embedding cosine similarity of the chunk text vs.
 * `title — source_name`), most-relevant first. Returns one ranked list of source INDICES per chunk.
 * On any embedding failure, falls back to citation order (`[0,1,2,…]`) for every chunk so the caller
 * still gets a usable ranking.
 */
export async function rankSourcesForChunks(
  chunkTexts: string[],
  sources: Source[],
): Promise<number[][]> {
  const identity = () => chunkTexts.map(() => sources.map((_, i) => i))
  if (chunkTexts.length === 0 || sources.length === 0) return identity()

  const sourceTexts = sources.map((s) =>
    [s.title, s.source_name].filter(Boolean).join(' — ') || s.url,
  )
  try {
    const vectors = await generateEmbeddings([...chunkTexts, ...sourceTexts], 'content.body-images')
    if (!vectors || vectors.length !== chunkTexts.length + sourceTexts.length) return identity()
    const chunkVecs = vectors.slice(0, chunkTexts.length)
    const sourceVecs = vectors.slice(chunkTexts.length)
    return chunkVecs.map((cv) =>
      sources
        .map((_, i) => ({ i, score: cosine(cv, sourceVecs[i]) }))
        .sort((a, b) => b.score - a.score)
        .map((r) => r.i),
    )
  } catch (err) {
    console.warn('[Body Images] Source ranking failed, using citation order:', err)
    return identity()
  }
}

/** Run `worker` over `items` with bounded concurrency, preserving input order in the result. */
async function mapPool<T, R>(items: T[], limit: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++
      if (i >= items.length) break
      results[i] = await worker(items[i], i)
    }
  })
  await Promise.all(runners)
  return results
}

/** A resolved plan for one body chunk's image: reuse a validated source buffer, or generate with AI. */
type ChunkPlan =
  | { kind: 'source'; buffer: Buffer }
  | { kind: 'ai'; prompt: string }

export interface GenerateBodyImagesParams {
  /** The content_outputs.content JSONB value (bare string or wrapped object). */
  content: unknown
  sources: Source[]
  watermark: WatermarkConfig
  /**
   * The image URL the hero already used (its source og:image), or null when the hero was AI-generated.
   * Body images skip any source whose og:image resolves to this URL so no paragraph repeats the hero.
   */
  heroImageUrl?: string | null
  /** Story title, used to build AI-fallback prompts. */
  title: string
  /**
   * A short VISUAL descriptor (palette / mood / photography / composition) from
   * {@link buildVisualBrief} — NOT the House Lens markdown, which this used to be. A diffusion
   * model cannot act on editorial voice, and the 160-char slice it received was a markdown
   * heading plus a fragment of a sentence.
   */
  visualBrief?: string
  /** Storage key prefix (the run id) and the row to update. */
  runId: string
  rowId: string
  client: SupabaseClient
}

export interface GenerateBodyImagesResult {
  updated: boolean
  bodyImageCount: number
}

/**
 * Generate and embed the in-body images for a text content_output. Reads the body via
 * `resolveArticleBody`, splits it into ~200-word chunks, matches each non-hero chunk to a relevant
 * source (or AI), renders + watermarks + uploads each image, and writes the body back with markdown
 * embeds at the chunk boundaries. Returns how many body images were added (0 when the story is short
 * enough that the hero alone satisfies the ratio, or when there's no resolvable body). Never throws.
 */
export async function generateBodyImages(
  params: GenerateBodyImagesParams,
): Promise<GenerateBodyImagesResult> {
  const { content, sources, watermark, heroImageUrl, title, visualBrief, runId, rowId, client } = params
  try {
    const resolved = resolveArticleBody(content)
    if (!resolved) return { updated: false, bodyImageCount: 0 }

    // The whole pass is best-effort work running AFTER the article is saved — since ENG-859 in its own
    // durable step (`article-pictures.ts`), and approval waits on it, so it must end. Bound it the way
    // the sibling hero cascade bounds itself (`CASCADE_TOTAL_BUDGET_MS`
    // in `source-image.ts`): without a deadline, N slow/unreachable publishers plus up to
    // MAX_IMAGES_PER_STORY-1 AI renders can outlive the function budget and the body update never lands.
    const deadline = Date.now() + BODY_IMAGES_TOTAL_BUDGET_MS
    const outOfTime = () => Date.now() >= deadline

    const { prose, footnote } = splitBodyAndFootnote(resolved.body)
    const chunks = splitProseIntoChunks(prose)
    // Chunk 0 is the hero's (image #1). Body images are one per remaining chunk. Nothing to do when
    // the story fits in a single ~200-word chunk. `targetImageCount` is the single definition of the
    // ratio+cap — called, not re-derived, so the arithmetic and its unit tests can never disagree.
    const bodyChunkCount = Math.min(chunks.length - 1, targetImageCount(countWords(prose)) - 1)
    if (bodyChunkCount <= 0) return { updated: false, bodyImageCount: 0 }

    const bodyChunkIdx = Array.from({ length: bodyChunkCount }, (_, k) => k + 1)
    const ranked = await rankSourcesForChunks(bodyChunkIdx.map((i) => chunks[i]), sources)

    // ── Assign each body chunk a source photo (used at most once) or an AI prompt. Sequential so the
    //    "each source's og:image at most once" rule holds; downloads validate usability here. ──
    const ogCache = new Map<number, string | null>()
    const bufCache = new Map<string, Buffer | null>()
    const usedSources = new Set<number>()
    // Dedup on the RESOLVED image URL, not the source index — two sources can share one og:image,
    // and the hero already consumed one. Seed it with the hero's photo so no paragraph repeats the
    // hero (the primary source's og:image is almost always what the hero used).
    const usedImageUrls = new Set<string>()
    const heroKey = normalizeImageUrl(heroImageUrl)
    if (heroKey) usedImageUrls.add(heroKey)

    async function ogFor(sourceIdx: number): Promise<string | null> {
      if (!ogCache.has(sourceIdx)) {
        const url = sources[sourceIdx]?.url
        ogCache.set(sourceIdx, url ? await extractSourceImageUrl(url) : null)
      }
      return ogCache.get(sourceIdx) ?? null
    }
    async function usableBuffer(imageUrl: string): Promise<Buffer | null> {
      if (!bufCache.has(imageUrl)) bufCache.set(imageUrl, await fetchUsableSourcePhoto(imageUrl))
      return bufCache.get(imageUrl) ?? null
    }

    const plans: ChunkPlan[] = []
    for (let k = 0; k < bodyChunkIdx.length; k++) {
      const chunkText = chunks[bodyChunkIdx[k]]
      let plan: ChunkPlan | null = null
      for (const sourceIdx of ranked[k]) {
        // Out of budget: stop probing publishers and let the remaining chunks fall to AI (which the
        // render stage then also skips if the deadline is spent).
        if (outOfTime()) break
        if (usedSources.has(sourceIdx)) continue
        const og = await ogFor(sourceIdx)
        if (!og) continue
        // Skip an og:image already used by the hero or an earlier body chunk (dedup by image, not
        // by source) so the same photo never appears twice in one story.
        const ogKey = normalizeImageUrl(og)
        if (ogKey && usedImageUrls.has(ogKey)) {
          usedSources.add(sourceIdx) // this source can't contribute a fresh image; don't retry it
          continue
        }
        const buffer = await usableBuffer(og)
        if (!buffer) continue
        usedSources.add(sourceIdx)
        if (ogKey) usedImageUrls.add(ogKey)
        plan = { kind: 'source', buffer }
        break
      }
      plans.push(
        plan ?? {
          kind: 'ai',
          prompt: buildHeroImagePrompt(title, chunkText, title, [], visualBrief),
        },
      )
    }

    // Diagnostic: how many chunks got a real source photo vs. AI, and WHY each source was/ wasn't
    // usable. `no-og` almost always means the publisher blocked our fetch (Reuters 401, Dawn 403) or
    // served a logo; `not-usable` means the photo failed the dimension/density guards. This is the
    // line to read when a story comes out all-AI despite having sources.
    const sourceCount = plans.filter((p) => p.kind === 'source').length
    const sourceDiag = sources
      .map((s, i) => {
        if (!s?.url) return null
        const og = ogCache.get(i)
        const outcome =
          og === undefined ? 'untried' : og === null ? 'no-og(blocked/logo/none)' : bufCache.get(og) ? 'usable' : 'not-usable'
        return `${hostnameOf(s.url)}=${outcome}`
      })
      .filter(Boolean)
      .join(', ')
    console.log(
      `[Body Images] run ${runId}: ${sourceCount}/${plans.length} from source photos, ${plans.length - sourceCount} AI. Sources → ${sourceDiag || '(none)'}`,
    )

    // ── Render + watermark + upload each planned image (bounded concurrency). ──
    const uploaded = await mapPool(plans, RENDER_CONCURRENCY, async (plan, k) => {
      try {
        // A source-photo crop is local and cheap (the bytes are already downloaded), so it still runs
        // past the deadline; an AI render is a fresh remote generation and is the work worth dropping.
        // Skip an AI render we cannot finish. The floor is a MEANINGFUL amount of time, not 1ms:
        // handing the generator a near-zero budget makes it fail as though the provider were down,
        // which reads as an outage in the logs instead of the budget decision it actually is.
        const remainingMs = deadline - Date.now()
        if (plan.kind === 'ai' && remainingMs < MIN_AI_RENDER_MS) {
          console.warn(
            `[Body Images] run ${runId}: budget spent (${remainingMs}ms left), skipping AI render for chunk ${bodyChunkIdx[k]}`,
          )
          return null
        }
        const bytes =
          plan.kind === 'source'
            ? await cropSourceBufferToHero(plan.buffer)
            // Hand the render our REMAINING budget. Checking the clock before the call only bounds
            // when work STARTS; the generator otherwise applies its own 150s default, so a render
            // begun just under the deadline could run far past it and outlive the invocation.
            : (await renderHeroImageBytes(plan.prompt, remainingMs)).bytes
        // ENG-1660 — the same PNG, losslessly smaller (7–12 MB pictures were past every 5 MB reader).
        const watermarked = await compactPng(await applyHeroWatermark(bytes, watermark))
        const storagePath = `${runId}/body-${bodyChunkIdx[k]}.png`
        const { error } = await client.storage
          .from('hero-images')
          .upload(storagePath, watermarked, { contentType: 'image/png', upsert: true })
        if (error) throw new Error(error.message)
        const { data } = client.storage.from('hero-images').getPublicUrl(storagePath)
        return { url: data.publicUrl, model: plan.kind === 'source' ? SOURCE_HERO_MODEL : SEEDREAM_MODEL }
      } catch (err) {
        console.warn(`[Body Images] chunk ${bodyChunkIdx[k]} render failed, skipping:`, err)
        return null
      }
    })

    // ── Rebuild the body: prepend each image's markdown to its chunk (chunk 0 keeps the hero). ──
    const imageByChunk = new Map<number, string>()
    uploaded.forEach((u, k) => {
      if (u) imageByChunk.set(bodyChunkIdx[k], `![](${u.url})`)
    })
    if (imageByChunk.size === 0) return { updated: false, bodyImageCount: 0 }

    const rebuiltProse = chunks
      .map((chunk, i) => (imageByChunk.has(i) ? `${imageByChunk.get(i)}\n\n${chunk}` : chunk))
      .join('\n\n')
    // Rejoin with a BLANK line. A single `\n` before the footnote's `---` rule makes CommonMark read
    // `last paragraph` + `---` as a SETEXT H2: the closing paragraph renders as a headline and the
    // rule disappears. That also destroys STRUCTURAL_SOURCES_MARKER once an editor save round-trips
    // the body, and the WordPress publish path reads that marker as provenance.
    const newBody = footnote ? `${rebuiltProse}\n\n${footnote.replace(/^\n+/, '')}` : rebuiltProse
    // ── Optimistic concurrency (mirrors `content-feed/[id]/edit-text`). ──
    // Everything above ran off an in-memory snapshot taken before a pass that can span minutes of
    // downloads and AI renders. An operator editing the piece in that window would otherwise have
    // their save silently reverted by this blind overwrite. Re-read and bail unless the stored body
    // is still the one the chunks were computed from; the write is also pinned to the live version so
    // it can never rewrite a superseded row's history.
    const { data: fresh, error: reReadError } = await client
      .from('content_outputs')
      .select('content, is_current')
      .eq('id', rowId)
      .single()
    if (reReadError || !fresh) {
      console.warn(`[Body Images] run ${runId}: re-read before write failed, body left unchanged:`, reReadError?.message)
      return { updated: false, bodyImageCount: 0 }
    }
    if (fresh.is_current === false) {
      console.warn(`[Body Images] run ${runId}: row is no longer the current version, body left unchanged`)
      return { updated: false, bodyImageCount: 0 }
    }
    const freshResolved = resolveArticleBody(fresh.content)
    if (!freshResolved || freshResolved.body !== resolved.body) {
      console.warn(`[Body Images] run ${runId}: body changed during image generation (concurrent edit), skipping write`)
      return { updated: false, bodyImageCount: 0 }
    }

    // Build the payload from the FRESHLY-READ row, not the stale snapshot. Only the body is ours to
    // change; another writer may legitimately have touched a SIBLING field of the same JSONB blob
    // (the compliance gate injects a disclaimer this way), and rebuilding from the stale copy would
    // silently revert it even though the body-equality check above passed.
    const newContent = replaceArticleBody(fresh.content, freshResolved, newBody)

    // `.select('id')` so a zero-row match is detectable: PostgREST reports an UPDATE that matched
    // nothing as `error: null`, so without it the `is_current` predicate failing would be logged as
    // a successful write. `edit-text/route.ts` checks the returned rows for exactly this reason.
    const { data: updatedRows, error: updateError } = await client
      .from('content_outputs')
      .update({ content: newContent })
      .eq('id', rowId)
      .eq('is_current', true)
      .select('id')
    if (updateError) {
      console.warn(`[Body Images] run ${runId}: content update failed:`, updateError.message)
      return { updated: false, bodyImageCount: 0 }
    }
    if (!updatedRows || updatedRows.length === 0) {
      console.warn(`[Body Images] run ${runId}: update matched no current row (superseded mid-pass), body left unchanged`)
      return { updated: false, bodyImageCount: 0 }
    }

    return { updated: true, bodyImageCount: imageByChunk.size }
  } catch (err) {
    console.warn(`[Body Images] run ${params.runId}: generation failed, body left unchanged:`, err)
    return { updated: false, bodyImageCount: 0 }
  }
}
