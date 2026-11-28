import { createHash } from 'node:crypto'

import {
  callOpenRouterVisionWithFinishReason,
  GEMINI_FLASH_LATEST_MODEL,
  parseAIResponse,
} from '@/lib/ai/openrouter'
import { readRenderPrep, writeRenderPrep } from '@/lib/ai/render-prep-cache'
import type { CostAttribution } from '@/lib/ai/usage-meter'

/**
 * Say what a STYLE reference looks like, so the model stops having to guess what to take from it.
 *
 * ENG-527, reproduced 2026-09-04. An operator attached a Merdeka collage — a man in a red shirt in
 * front of Kuala Lumpur landmarks — as the style reference for a carousel about Frank Mir, an
 * American UFC fighter. Five of six generations put the Petronas Towers, the KL Tower, a lion dance
 * and batik onto that story. One did not. The face masking ENG-422 applies was reproduced as a
 * literal block mosaic on the rendered slide in the operator's own run.
 *
 * The prompt already forbids exactly this:
 *
 *   "Treat every word and person visible in STYLE as disposable template material. Replace them
 *    with the supplied new copy and CONTENT subject. Do not reuse them even when they visually fit."
 *
 * It is disobeyed. An added instruction did not help either — the arms carrying an explicit
 * redaction notice bled just as badly. That is the ENG-422 finding restated: at this seam an
 * instruction loses to a reference image.
 *
 * So stop relying on the model to partition the reference for us, and do the partition ourselves.
 * A chat attachment reaches the renderer with NOTHING describing it — `referenceLedStyleProfile`
 * strips the brand's look and substitutes the neutral house default precisely so the attachment is
 * the only style signal, and the attachment itself is never analysed (the brand-kit vision pass in
 * `eval/carousel-reference-analysis.ts` only runs over `brand_kit_assets` rows, which an attachment
 * has none of). The image arrives as raw pixels, unaccompanied, and the model infers what is style
 * and what is subject. It infers wrong.
 *
 * This gives it the answer in words: palette, type, composition, treatment — and explicitly no
 * subject. The image still travels alongside, still masked, because a description cannot carry a
 * palette faithfully. What changes is that "which parts of this are the style?" is no longer a
 * question the model has to answer on its own.
 *
 * Same model and helper as the face detector, so no new provider, dependency or key.
 */

export interface StyleReferenceDescription {
  /** Prose the prompt can carry verbatim. Empty when nothing usable came back. */
  summary: string
  palette: string[]
  typography: string
  composition: string
  treatment: string
  /**
   * Subjects the describer SAW and is telling us to exclude. Never fed to the model as content —
   * it exists so the prompt can name what must not be reused, and so a bleed is auditable after
   * the fact against what the reference actually contained.
   */
  excludedSubjects: string[]
  /** Vision was asked and could not answer. The caller carries on with the image alone. */
  descriptionFailed?: true
}

/**
 * ENG-2244 (27 Nov) — the careful read's time. Production, 14 days to 27 Nov: answered reads took 12 s
 * (median) to 18 s (p99), close to the old 20 s cut, and 192 of 501 calls were cut there. Each cut read
 * was asked twice more on the same 20 s, so a slow reference took 60+ s and the slide ran out of time
 * to paint. A read cut at 20 s is usually one that needed a little longer.
 */
const DESCRIPTION_TIMEOUT_MS = 30_000
/**
 * ENG-2244 — a careful read that did not answer (cut off, cut short, or a provider error) is asked ONCE
 * more, thinking less, as the face scan's retry is (ENG-2297): two tries, about 51 s at worst, instead
 * of three 20 s tries (63 s).
 */
const DESCRIPTION_RETRY_TIMEOUT_MS = 20_000
const DESCRIPTION_RETRY_DELAY_MS = 1_000
const BRIEF_REASONING = { effort: 'low', exclude: true } as const
/**
 * Vision's default. 1024 truncated the ENG-527 describer mid-JSON: jsonrepair then turned a
 * palette-only fragment into a "successful" description with an empty exclusion list, and the
 * model still copied the Petronas Towers onto a UFC slide.
 */
const DESCRIPTION_MAX_TOKENS = 4096

const DESCRIPTION_PROMPT = `You describe the VISUAL STYLE of a reference image for a designer who will never see it.

Return ONLY JSON:
{"palette":["#RRGGBB"],"typography":"","composition":"","treatment":"","excluded_subjects":[""]}

Describe ONLY these, and describe them concretely enough to reproduce:
- palette: up to 6 dominant colours as hex. Include the background and the accent.
- typography: weight, width, case, scale relationship, and where text sits. Name the category (e.g. "heavy condensed sans, all caps, headline occupying the upper third") — never the actual words.
- composition: GEOMETRY ONLY. Where mass sits, how the frame divides, margins, depth, layering, scale relationships.
- treatment: grain, halftone, cutout collage, gradient, duotone, flat vector, photographic, light leaks, texture.

excluded_subjects: name every SUBJECT the image contains — people, named places, landmarks, buildings, monuments, animals, logos, products, cultural motifs, vehicles. These are what the designer must NOT reproduce. Be specific: "Petronas Towers", "lion dance mask", "man in red shirt", "Hindu statue". If the image contains any recognisable object or person at all, this list MUST NOT be empty.

THE ONE RULE THAT MATTERS:
palette, typography, composition and treatment must contain NO OBJECT NOUNS. Not one. A designer reading them must be unable to tell what the image is OF.

Rewrite every object into pure geometry:
- "densely packed architectural and cultural cutouts along the lower third" → "a band of small dense shapes occupying the lower third"
- "a large figure of a man in front of skyscrapers" → "a full-height mass at centre, overlapping a row of tall vertical forms behind it"
- "a lion dance mask beside a clock tower" → "two mid-size irregular shapes at the lower left"

Every object you name goes in excluded_subjects INSTEAD. That list is where objects belong; the four style axes are where they must never appear.

- Do not transcribe any words visible in the image.
- Describe what is there. Do not evaluate, praise, or suggest.`

/**
 * ENG-848 (A4) — the version a STORED description is filed under: the model and a hash of exactly
 * what it was asked (prompt and token budget). Changing either is a clean miss, never a stale hit.
 */
const DESCRIPTION_CACHE_VERSION = `${GEMINI_FLASH_LATEST_MODEL}#${createHash('sha256')
  .update(`${DESCRIPTION_PROMPT}\n${DESCRIPTION_MAX_TOKENS}`)
  .digest('hex')
  .slice(0, 16)}`
/** A stored description older than this is described again (the `latest` model alias moves). */
const DESCRIPTION_CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60_000

/**
 * Descriptions are memoized by content hash, and in-flight lookups are shared.
 *
 * A carousel renders its slides concurrently and every slide carries the SAME style reference, so
 * without this a nine-slide render pays for nine identical vision calls that all start before any
 * of them finishes. Process-local and unbounded by design: it lives for one render, not one deploy.
 */
const descriptionCache = new Map<string, Promise<StyleReferenceDescription>>()

/** Test seam. Production never clears this — the process is the lifetime. */
export function __resetStyleDescriptionCache(): void {
  descriptionCache.clear()
}

function textOf(value: unknown, max = 400): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function listOf(value: unknown, max: number, itemMax: number): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => textOf(entry, itemMax))
    .filter((entry) => entry.length > 0)
    .slice(0, max)
}

const EMPTY: StyleReferenceDescription = {
  summary: '',
  palette: [],
  typography: '',
  composition: '',
  treatment: '',
  excludedSubjects: [],
}

/** Assemble the prose the prompt carries. Kept here so the shape is tested, not improvised at the
 *  call site, and so an empty read yields an empty string rather than a heading with nothing under it. */
export function formatStyleReferenceDescription(d: StyleReferenceDescription): string {
  const lines: string[] = []
  if (d.palette.length) lines.push(`- Palette: ${d.palette.join(', ')}`)
  if (d.typography) lines.push(`- Typography: ${d.typography}`)
  if (d.composition) lines.push(`- Composition: ${d.composition}`)
  if (d.treatment) lines.push(`- Treatment: ${d.treatment}`)
  if (!lines.length) return ''
  const excluded = d.excludedSubjects.length
    ? `\nThe STYLE reference also contains: ${d.excludedSubjects.join(', ')}. `
      + 'These are the reference\'s own subject matter, not this slide\'s. '
      + 'Do not draw any of them. Take only the palette, typography, composition and treatment above.'
    : ''
  return `STYLE, DESCRIBED — this is what to take from the STYLE reference:\n${lines.join('\n')}${excluded}`
}

/**
 * The describer's reply (or a stored one, in the same field names) as a description — or a THROW
 * when it is not one this code accepts. One function for both, so a stored answer can never pass a
 * check a fresh one would fail.
 */
function acceptDescription(parsed: Record<string, unknown>): StyleReferenceDescription {
  const description: StyleReferenceDescription = {
    summary: '',
    palette: listOf(parsed.palette, 6, 32),
    typography: textOf(parsed.typography),
    composition: textOf(parsed.composition),
    treatment: textOf(parsed.treatment),
    excludedSubjects: listOf(parsed.excluded_subjects, 12, 80),
  }
  // A read that named none of the four style axes is not a reference with no style — it is a read
  // that did not work. Treat it as a failure so it is retried and reported, not silently accepted
  // as "this image has nothing to say", which would look identical downstream.
  const hasStyleProse = Boolean(
    description.typography || description.composition || description.treatment,
  )
  const described = description.palette.length > 0 || hasStyleProse
  if (!described) throw new Error('style description returned no usable axis')
  // Palette-only with nothing to exclude is the truncated-JSON shape from the live ENG-527
  // review, not a reference with no subjects. An abstract field still has composition/treatment.
  if (!hasStyleProse && description.excludedSubjects.length === 0) {
    throw new Error('style description returned palette only with no excluded subjects')
  }
  return { ...description, summary: formatStyleReferenceDescription(description) }
}

/**
 * Fails OPEN and says so.
 *
 * A vision outage must not stop a render: the image still travels, still masked, and the prompt
 * simply carries no description — which is exactly today's behaviour. Returning `descriptionFailed`
 * rather than an empty read keeps "we did not ask" distinguishable from "there was nothing to say",
 * the same distinction `faceScanFailed` draws in the masker.
 */
export async function describeStyleReference(
  bytes: Buffer,
  mimeType: string,
  /** ENG-1141 — the run and workspace the description is spent on (the first caller's, when cached). */
  attribution?: CostAttribution,
): Promise<StyleReferenceDescription> {
  const key = createHash('sha256').update(bytes).digest('hex')
  const cached = descriptionCache.get(key)
  if (cached) return cached

  // THROWS on failure rather than returning the fallback, so the eviction below actually fires.
  // Returning `{descriptionFailed}` from in here would resolve the promise, leave it in the cache,
  // and let one transient vision outage disable description for the rest of the process.
  const pending = (async (): Promise<StyleReferenceDescription> => {
    // ENG-848 (A4) — the same bytes were described on an earlier render: take that answer. It passes
    // the same acceptance checks a fresh answer does; anything else is described afresh.
    const stored = await readRenderPrep('style_description', key, DESCRIPTION_CACHE_VERSION, {
      maxAgeMs: DESCRIPTION_CACHE_MAX_AGE_MS,
    })
    if (stored && typeof stored === 'object') {
      try {
        return acceptDescription(stored as Record<string, unknown>)
      } catch {
        // A stored row this code would not accept is ignored, not trusted.
      }
    }
    const ask = async (extra: { timeout: number; reasoning?: typeof BRIEF_REASONING }) => {
      const completion = await callOpenRouterVisionWithFinishReason(
        DESCRIPTION_PROMPT,
        [{ base64: bytes.toString('base64'), mimeType }],
        'Describe this image\'s visual style.',
        {
          model: GEMINI_FLASH_LATEST_MODEL,
          temperature: 0,
          maxTokens: DESCRIPTION_MAX_TOKENS,
          tag: 'graphic.reference-style',
          attribution,
          maxRetries: 1,
          ...extra,
        },
      )
      // ENG-250: refuse a length stop BEFORE parsing. jsonrepair would otherwise close a truncated
      // object into a palette-only "success" and the prompt would never name the excluded subjects.
      if (completion.finishReason === 'length') {
        throw new Error('style description truncated (finish_reason=length)')
      }
      return completion
    }
    // An answer that came back but is not usable is not asked again: thinking less will not fix it.
    // Nor is a request the provider refused as such (a 4xx other than 408 / 429): it can never succeed.
    const completion = await ask({ timeout: DESCRIPTION_TIMEOUT_MS }).catch(async (error: unknown) => {
      if (/error: 4(?!08|29)\d\d/.test(error instanceof Error ? error.message : '')) throw error
      // A moment first, as the client's own retries wait: a rate limit is not asked again at once.
      await new Promise((resolve) => setTimeout(resolve, DESCRIPTION_RETRY_DELAY_MS))
      return ask({ timeout: DESCRIPTION_RETRY_TIMEOUT_MS, reasoning: BRIEF_REASONING })
    })
    const parsed = parseAIResponse(completion.content) as Record<string, unknown> | null
    const accepted = acceptDescription(parsed ?? {})
    // ENG-848 (A4) — only an ACCEPTED answer is stored, in the reply's own field names, so the
    // next render reads it back through the same checks.
    writeRenderPrep('style_description', key, DESCRIPTION_CACHE_VERSION, {
      palette: accepted.palette,
      typography: accepted.typography,
      composition: accepted.composition,
      treatment: accepted.treatment,
      excluded_subjects: accepted.excludedSubjects,
    })
    return accepted
  })()

  // Cache the PROMISE so concurrent slides share one call, but do not cache a failure — a transient
  // vision outage must not disable description for the rest of the process.
  descriptionCache.set(key, pending)
  pending.catch(() => descriptionCache.delete(key))
  try {
    return await pending
  } catch {
    return { ...EMPTY, descriptionFailed: true }
  }
}
