/**
 * Compact brand descriptors for prompt slots with a SMALL character budget.
 *
 * ─── Why this exists ───
 *
 * Two generation seams have a short brand slot and both were filling it wrong:
 *
 *   1. The agent video storyboard's `<BRAND_VOICE>` block (800 chars) was fed
 *      `brand_kits.guidelines` — a legacy free-text column that is empty in every
 *      production workspace. The block was therefore omitted on every run and multi-scene
 *      video was directed with no knowledge of the client at all.
 *   2. The hero/in-body illustration prompt's `Brand mood:` hint (160 chars) was fed
 *      `lensDataToMarkdown(...)`, so it received the first 160 characters of a ~8,000-char
 *      markdown document: the `# Brand Voice & Personality` heading plus a fragment of the
 *      first sentence, cut mid-word.
 *
 * Neither failed loudly. A missing brand voice produces generic output, not an error, which
 * is why both survived so long.
 *
 * ─── The values these return already existed ───
 *
 * Nothing here is newly derived. `card_summary` is written by the Master Lens synthesiser as
 * a deliberately compact `{tone, topics, summary, audience}` object — built for exactly this
 * job and, until now, read by nothing. `visual_identity` is the vision pass over the client's
 * own posts and is already what the carousel renderer conditions on. The bug in both cases was
 * reaching for the wrong field, not a missing one.
 *
 * ─── Truncation is at a boundary, never mid-word ───
 *
 * A budget-limited slot has to cut somewhere. `clampToBoundary` cuts at the last line, sentence
 * or word break inside the budget, because a fragment like "The publication prese" is worse than
 * a shorter complete phrase — it reads to the model as a corrupted instruction rather than a
 * short one.
 */

/** The lens payload fields these builders read. All optional — every workspace differs. */
export interface BrandBriefLens {
  card_summary?: unknown
  tone_style?: unknown
  brand_voice?: unknown
  target_audience?: unknown
}

/** The visual-identity fields the image hint reads. */
export interface BrandBriefVisualIdentity {
  palette?: unknown
  mood?: unknown
  photography_style?: unknown
  composition?: unknown
}

/** Trim to `max` chars at the last line / sentence / word boundary inside the budget. */
export function clampToBoundary(text: string, max: number): string {
  const s = text.trim()
  if (s.length <= max) return s
  const window = s.slice(0, max)
  for (const re of [/\n(?=[^\n]*$)/, /[.!?](?=[^.!?]*$)/, /\s(?=\S*$)/]) {
    const m = window.search(re)
    if (m > max * 0.5) {
      // `search` returns the index of the break itself; keep the sentence-ending punctuation.
      return window.slice(0, re.source.startsWith('[.!?]') ? m + 1 : m).trim()
    }
  }
  return window.trim()
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

/**
 * Render `card_summary` as readable lines rather than raw JSON.
 *
 * ─── IT IS STORED IN TWO DIFFERENT SHAPES AND BOTH ARE LIVE ───
 *
 * Production carries `card_summary` as a jsonb OBJECT on some lens versions and as a JSON
 * *string* on others (`jsonb_typeof` returns `object` for xyz-2's definitive version and
 * `string` for South Era Network's). Handling only one shape is not a hypothetical: a
 * string-only reader returns empty for every object row, falls silently through to the prose
 * fallback, and the only symptom is a slightly worse prompt — the exact silent-degradation
 * class this whole change exists to remove. A live smoke run caught it; the unit test, written
 * against the string shape, did not.
 *
 * A value that is neither shape (or malformed JSON) falls back to its raw string form — a lens
 * whose summary the parser could not structure still carries usable prose.
 */
function renderCardSummary(raw: unknown): string {
  let o: Record<string, unknown>
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    o = raw as Record<string, unknown>
  } else {
    const s = str(raw)
    if (!s) return ''
    let parsed: unknown
    try {
      parsed = JSON.parse(s)
    } catch {
      return s
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return s
    o = parsed as Record<string, unknown>
  }
  const line = (label: string, v: unknown): string => {
    if (Array.isArray(v)) {
      const items = v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean)
      return items.length ? `${label}: ${items.join(', ')}` : ''
    }
    const t = str(v)
    return t ? `${label}: ${t}` : ''
  }
  const lines = [
    line('Tone', o.tone),
    line('Audience', o.audience),
    line('Topics', o.topics),
    line('In short', o.summary),
  ].filter(Boolean)
  return lines.length ? lines.join('\n') : ''
}

/**
 * A short brand-VOICE brief for a text-generation slot with a tight budget (the video
 * storyboard's `<BRAND_VOICE>` block).
 *
 * Preference order — most compact and purpose-built first:
 *   1. `card_summary` — the synthesiser's own one-screen summary of the masthead.
 *   2. `tone_style` + `brand_voice` prose, clamped — thinner, but it is the voice itself.
 *   3. `brand_kits.guidelines` — the legacy free-text field, kept as the last resort so a
 *      workspace that actually filled it in is not regressed by this change.
 *
 * Returns `null` when the workspace has none of them, which callers already handle by omitting
 * the block entirely. An empty string is never returned — a caller testing truthiness must not
 * be able to emit an empty `<BRAND_VOICE>` wrapper.
 */
export function buildBrandVoiceBrief(
  input: { lens?: BrandBriefLens | null; legacyGuidelines?: unknown },
  maxChars = 800,
): string | null {
  const lens = input.lens ?? {}

  const card = renderCardSummary(lens.card_summary)
  if (card) return clampToBoundary(card, maxChars)

  const prose = [
    str(lens.tone_style) ? `Tone & style: ${str(lens.tone_style)}` : '',
    str(lens.brand_voice) ? `Voice: ${str(lens.brand_voice)}` : '',
    str(lens.target_audience) ? `Audience: ${str(lens.target_audience)}` : '',
  ]
    .filter(Boolean)
    .join('\n')
  if (prose) return clampToBoundary(prose, maxChars)

  const legacy = str(input.legacyGuidelines)
  return legacy ? clampToBoundary(legacy, maxChars) : null
}

/**
 * A short VISUAL brief for a diffusion-model prompt (the article hero and in-body images).
 *
 * Editorial voice was never the right input here — a diffusion model cannot act on "the
 * publication presents itself as an institutional voice", and spending a 160-char budget on the
 * opening of a markdown document wastes it entirely. `visual_identity` holds palette, mood,
 * photography style and composition in exactly the register an image model can use, and the
 * carousel renderer already conditions on the same four fields via `paletteDirective`.
 *
 * Returns `''` (not null) — the caller concatenates it into a prompt string.
 */
export function buildVisualBrief(
  visualIdentity: BrandBriefVisualIdentity | null | undefined,
  maxChars = 220,
): string {
  if (!visualIdentity) return ''
  const parts: string[] = []

  const palette = Array.isArray(visualIdentity.palette)
    ? visualIdentity.palette
        .filter((c): c is string => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c))
        .slice(0, 4)
    : []
  if (palette.length) parts.push(`palette ${palette.join(' ')}`)
  if (str(visualIdentity.mood)) parts.push(str(visualIdentity.mood))
  if (str(visualIdentity.photography_style)) parts.push(str(visualIdentity.photography_style))
  if (str(visualIdentity.composition)) parts.push(str(visualIdentity.composition))

  if (parts.length === 0) return ''
  return clampToBoundary(parts.join('; '), maxChars)
}
