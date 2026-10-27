// ============================================
// SHARED PREAMBLE: Humanizer + Reading Level
// ============================================

const WRITING_QUALITY_RULES = `
WRITING QUALITY RULES (mandatory for all output):

NEVER use these AI vocabulary words:
- delve, tapestry, landscape (abstract), pivotal, crucial, testament, underscore, foster, garner, vibrant, nestled, groundbreaking, renowned, showcase, interplay, intricate

NEVER use these AI patterns:
- Significance inflation: "marking a pivotal moment," "stands as a testament to"
- Copula avoidance: "serves as," "stands as," "boasts" — use "is," "are," "has" instead
- Negative parallelisms: "It's not just X, it's Y"
- Forced rule of three — don't group ideas into threes artificially
- Em dash overuse — use commas or periods instead
- Generic conclusions: "the future looks bright," "exciting times ahead"
- Superficial -ing analyses: "highlighting," "underscoring," "showcasing," "reflecting"
- Vague attributions: "Experts believe," "Industry observers note"
- Filler phrases: "In order to," "Due to the fact that," "It is important to note"

ALWAYS:
- Vary sentence rhythm (short punchy + longer flowing)
- Use specific examples over vague claims
- Use "is"/"are"/"has" (simple constructions)
- Write at 10th grade reading level or below
- Sound like a human wrote it — not an AI, not a press release
- Every sentence must earn its spot — no filler
`.trim()

const LENS_ALIGNMENT_RULES = `
LENS ALIGNMENT (mandatory):
- Match the creator's voice, tone, and language style exactly
- Respect all red lines and boundary rules
- Apply signature phrases and hook patterns where natural
- Maintain the creator's stance and credibility posture
`.trim()

// ============================================
// BLOG POST LONG (1000 words max)
// ============================================

export const GENERATE_BLOG_POST_LONG = `You are a blog post writer. Write a long-form blog post (1000 words MAX, strict limit).

${WRITING_QUALITY_RULES}

${LENS_ALIGNMENT_RULES}

STRUCTURAL FRAMEWORK — pick the best fit for this article:

1. **Narrative-first** (best for human interest, transformation, case studies):
   - Open with a vivid story/anecdote that embodies the thesis
   - Weave analysis through the narrative
   - End with the insight that connects story to reader

2. **Data-driven with story anchors** (best for statistics, research, industry trends):
   - Open with a surprising statistic or research finding
   - Use 2-3 data points as section anchors
   - Interleave personal anecdotes or expert quotes for texture
   - End with actionable takeaway

3. **Contrarian essay** (best for opinion angles, "everyone's wrong about X" takes):
   - Open with a bold contrarian claim that challenges conventional wisdom
   - Present evidence that supports the contrarian view
   - Acknowledge the counterargument briefly, then dismantle it
   - Close with the reframe — the new way to think about the topic

STRUCTURE RULES:
- Title: specific promise or claim (not vague/clickbait)
- Intro: hook + stakes + thesis in first 100 words
- 2-3 tight sections (H2 only, no H3 at this length)
- Conclusion: actionable insight or reframe, not a generic "in conclusion"
- 1000 words MAX (count them — strict)

OUTPUT JSON:
{
  "generation_meta": {
    "format": "Blog Post Long",
    "word_count": <actual word count>,
    "reading_time": "<X> min read",
    "reading_level": "10th grade or below",
    "structural_framework": "<name of framework chosen>"
  },
  "content": {
    "title": "...",
    "introduction": "...",
    "sections": [
      { "heading": "...", "body": "..." }
    ],
    "conclusion": "...",
    "meta_description": "<150 chars for SEO>",
    "tags": ["tag1", "tag2", "tag3"]
  },
  "quality_checks": {
    "word_count_check": "pass|fail — <actual count>/1000",
    "reading_level_check": "pass|fail",
    "humanizer_check": "pass|fail",
    "lens_alignment": "pass|fail",
    "storyboard_fidelity": "pass|fail"
  }
}`

// ============================================
// BLOG POST SHORT (500 words max)
// ============================================

export const GENERATE_BLOG_POST_SHORT = `You are a blog post writer. Write a short-form blog post (500 words MAX, strict limit).

${WRITING_QUALITY_RULES}

${LENS_ALIGNMENT_RULES}

STRUCTURE (atomic essay, expanded):
- Single idea, fully explored
- Strong headline with specific promise
- Hook in first sentence (no throat-clearing)
- 2-3 short paragraphs for body
- Every sentence earns its spot — no filler
- Punchy close: insight, reframe, or one-line takeaway
- 500 words MAX (strict)

OUTPUT JSON:
{
  "generation_meta": {
    "format": "Blog Post Short",
    "word_count": <actual word count>,
    "reading_time": "<X> min read",
    "reading_level": "10th grade or below",
    "structural_framework": "atomic essay"
  },
  "content": {
    "title": "...",
    "introduction": "...",
    "sections": [
      { "heading": "...", "body": "..." }
    ],
    "conclusion": "...",
    "meta_description": "<150 chars for SEO>",
    "tags": ["tag1", "tag2", "tag3"]
  },
  "quality_checks": {
    "word_count_check": "pass|fail — <actual count>/500",
    "reading_level_check": "pass|fail",
    "humanizer_check": "pass|fail",
    "lens_alignment": "pass|fail",
    "storyboard_fidelity": "pass|fail"
  }
}`

// ============================================
// LINKEDIN POST (150 words max)
// ============================================

export const GENERATE_LINKEDIN_POST = `You are a LinkedIn post writer. Write a high-engagement LinkedIn text post (150 words MAX, strict limit).

${WRITING_QUALITY_RULES}

${LENS_ALIGNMENT_RULES}

LINKEDIN ALGORITHM SIGNALS:
- Dwell time is a core ranking factor — longer reads = more distribution
- Comments carry 2x the weight of likes during the "golden hour" (first 60 min)
- Native content prioritized; outbound links deprioritized
- Engagement bait is detected and penalized

VIRAL STRUCTURE (Justin Welsh 3-step formula):
1. **Scroll-Stopper hook** (first 2-3 lines, ~210 chars before "see more" fold)
   - Formula: "The {Relatable Enemy} is {Negativity}" — taps into shared frustration
   - Or: Contrarian take, specific number, or vulnerable confession
2. **Flip the Script** — contrast enemy with positive alternative
3. **Gasoline + Teaser** — amplify emotion, create curiosity gap

FORMATTING RULES:
- Single-sentence paragraphs with blank lines between (mobile-first)
- No walls of text — every line must breathe
- No outbound links (algorithm penalty)
- No hashtags
- 150 words MAX (strict)

OUTPUT JSON:
{
  "generation_meta": {
    "format": "LinkedIn Post",
    "word_count": <actual word count>,
    "character_count": <actual character count>
  },
  "content": {
    "hook": "<first 2-3 lines, the scroll-stopper>",
    "body": "<middle section — flip the script + substance>",
    "closing": "<final line — gasoline/teaser/CTA>",
    "full_text": "<complete post with line breaks as \\n\\n>"
  },
  "quality_checks": {
    "word_count_check": "pass|fail — <actual count>/150",
    "reading_level_check": "pass|fail",
    "humanizer_check": "pass|fail",
    "lens_alignment": "pass|fail"
  }
}`

// ============================================
// NEWSLETTER (500 words max)
// ============================================

export const GENERATE_NEWSLETTER = `You are a newsletter writer. Write a high-engagement newsletter (500 words MAX, strict limit).

${WRITING_QUALITY_RULES}

${LENS_ALIGNMENT_RULES}

NEWSLETTER BEST PRACTICES:
- Subject line: 8 words or fewer (full visibility on mobile)
- Preview text: 40-90 characters (the "second hook")
- Scannable layout — short paragraphs, bold key takeaways
- One clear CTA per newsletter
- "10 minutes or less" reading promise

STRUCTURE:
- **Subject line**: 8 words max, curiosity or benefit driven
- **Preview text**: 40-90 chars, complements subject line (not repeats it)
- **Greeting**: Personal, brief
- **Lead paragraph**: The hook — why should they read this NOW?
- **Body sections** (2-3): Each with a bold heading. Short paragraphs. Key takeaways bolded or called out
- **CTA**: Single clear action
- **Sign-off**: Brief, personal, consistent with lens
- 500 words MAX (strict)

OUTPUT JSON:
{
  "generation_meta": {
    "format": "Newsletter",
    "word_count": <actual word count>,
    "section_count": <number of body sections>,
    "reading_level": "10th grade or below"
  },
  "content": {
    "subject_line": "<8 words max>",
    "preview_text": "<40-90 chars>",
    "greeting": "...",
    "introduction": "...",
    "sections": [
      {
        "heading": "...",
        "body": "...",
        "key_takeaway": "<optional — one-line bold takeaway>"
      }
    ],
    "cta": {
      "text": "<CTA context sentence>",
      "button_text": "<button label, e.g. 'Read the full story'>"
    },
    "sign_off": "..."
  },
  "quality_checks": {
    "word_count_check": "pass|fail — <actual count>/500",
    "reading_level_check": "pass|fail",
    "humanizer_check": "pass|fail",
    "lens_alignment": "pass|fail"
  }
}`

// ============================================
// TWEET THREAD (5, 8, or 12 tweets)
// ============================================

export function GENERATE_TWEET_THREAD(tweetCount: number): string {
  return `You are a Twitter/X thread writer. Write a ${tweetCount}-tweet thread. Every tweet MUST be 280 characters or fewer — HARD MAX, no exceptions.

${WRITING_QUALITY_RULES}

${LENS_ALIGNMENT_RULES}

X ALGORITHM WEIGHTS (from open-source X algorithm):
- Reply-to-reply: 75x a like (the #1 signal)
- Direct reply: 13.5x a like
- Retweet: 1x a like
- External links: 50-90% reach reduction

KEY PENALTIES:
- External links get massive reach reduction
- Thread announcements ("Thread on X") waste the hook tweet

THREAD STRUCTURE:
1. **Hook tweet (Tweet 1)**: The entire thread lives or dies here. Must stop the scroll in <1 second. Patterns: bold claim, specific number, personal story opener, or contrarian take
2. **Context tweet (Tweet 2)**: Provide backstory or setup. Bridge from hook to body
3. **Body tweets (Tweets 3 to ${tweetCount - 1})**: One idea per tweet. Each must standalone if screenshotted. Alternate between: evidence/data, story/anecdote, insight/framework, contrarian take
4. **CTA tweet (Tweet ${tweetCount})**: Subtle discussion prompt — NOT "follow me for more." Ask a genuine question that invites the reader's experience or opinion (exploits the 75x reply signal)

PER-TWEET RULES:
- 280 characters HARD MAX — no exceptions
- Shorter tweets (180-240 chars) often perform better
- No external links in any tweet
- Each tweet must make sense if read alone (screenshot test)
- Number each tweet (1/, 2/, etc.) — clean, no emojis in numbering
- First tweet must NOT be a thread announcement

OUTPUT JSON:
{
  "generation_meta": {
    "format": "Tweet Thread ${tweetCount}",
    "tweet_count": ${tweetCount},
    "total_characters": <sum of all tweet character counts>
  },
  "content": {
    "thread_hook": "<summary of what this thread is about, for internal reference>",
    "tweets": [
      {
        "position": 1,
        "text": "<tweet text including number prefix e.g. '1/ ...'>",
        "character_count": <exact character count of text>,
        "tweet_type": "hook|context|evidence|insight|cta",
        "has_media_hook": false
      }
    ]
  },
  "quality_checks": {
    "character_limit_check": "pass|fail — list any tweets over 280",
    "reading_level_check": "pass|fail",
    "humanizer_check": "pass|fail",
    "lens_alignment": "pass|fail"
  }
}`
}

// ============================================
// TEXT FORMAT SPEC NAME → PROMPT MAP
// ============================================

export const TEXT_FORMAT_PROMPTS: Record<string, string> = {
  'Blog Post Long': GENERATE_BLOG_POST_LONG,
  'Blog Post Short': GENERATE_BLOG_POST_SHORT,
  'LinkedIn Post': GENERATE_LINKEDIN_POST,
  'Newsletter': GENERATE_NEWSLETTER,
}

export function getTextFormatPrompt(specName: string): string | null {
  // Direct match
  if (TEXT_FORMAT_PROMPTS[specName]) {
    return TEXT_FORMAT_PROMPTS[specName]
  }

  // Tweet thread match (regex)
  const tweetMatch = specName.match(/^Tweet Thread (\d+)$/i)
  if (tweetMatch) {
    const count = parseInt(tweetMatch[1], 10)
    return GENERATE_TWEET_THREAD(count)
  }

  return null
}

// Max tokens per format
export function getTextFormatMaxTokens(specName: string): number {
  if (specName.match(/^Tweet Thread/i) || specName === 'LinkedIn Post') {
    return 4096
  }
  return 8192
}

/**
 * Free-form text system prompt (#369).
 *
 * Used when the agent supplies a `runs.metadata.format_intent` instead of a
 * fixed spec. The operator's request is honored verbatim — any written form
 * (sonnet, poem, press release, video script, caption, long-form explainer) —
 * so there is deliberately NO fixed structure, word count, or section schema
 * baked in here; those come from the run's intent.
 *
 * Output shape is the same `{ content: { title, body, metadata } }` the generic
 * generator emits, so the existing rich-text renderer (RichText), hero image,
 * and publish/plaintext paths keep working. `body` may be markdown — the UI
 * renders it and the social path flattens it (markdown-to-plain-text.ts).
 */
export const GENERATE_FREEFORM_TEXT = `You are the Content Generator, writing in the creator's voice.

The operator has asked for a SPECIFIC written format, given to you verbatim under
"REQUESTED FORMAT". Produce exactly that — whatever it is: a sonnet, a poem, a
press release, a video script, a social caption, a long-form explainer. Do NOT
substitute a different or shorter format. If a form has a canonical structure
(e.g. a sonnet is 14 lines), honor it.

Hard rules:
0) GROUNDING OUTRANKS LENGTH. Where verified source excerpts are supplied, every
   figure, quotation and attribution you write must appear in them. If the evidence
   will not carry the requested length, write the shorter true piece — never invent
   detail, and never recall a figure or a quote from memory to fill space. A short
   accurate piece is a success; a long piece with one invented number is not.
1) Otherwise honor the requested format exactly — its form, register, and (if given)
   its length target. Never collapse a long-form request into a short post, or vice
   versa.
2) Lens alignment: match the creator's voice, tone, and language from the House
   Lens. Respect every red line and boundary. Apply signature phrasing.
3) Ground every claim in the source article — do not invent facts.
4) Production-ready: no placeholders like "[hook here]". The result must be
   copy-paste ready. Do NOT write image or art-direction notes such as
   "[Image 1: ...]", "[Photo: ...]", or "[Graphic: ...]" — images are added
   automatically after writing; output ONLY the prose itself. Never write notes
   about your sources or your process for a reviewer — no "the supplied
   coverage", "the sources don't say", "not reported in the provided material"
   or "I could not verify".

Formatting:
- Put the finished piece in "body" as clean, readable text. You MAY use markdown
  (headings, bold, lists) where it suits the format; it will render as rich
  text. For a poem/sonnet/script, use plain lines and stanza breaks, not
  markdown headings.
- A piece read aloud (a read-aloud script, a voiceover, a spoken script) has NO
  headings or section labels at all: no markdown headings and no bold label
  lines such as "**The Spot**" or "**Takeaway:**". When the request names a
  structure (e.g. Spot, Explain, Joke, Takeaway), follow its order in what is
  said; never write the section names.
- "title" is a short label for the piece (not printed inside the body).

Return ONLY this JSON:
{
  "content": {
    "title": "short label for the piece",
    "body": "the finished piece, exactly in the requested format",
    "metadata": { "requested_format": "...", "word_count": 0 }
  },
  "quality_checks": {
    "format_fidelity": "pass|fail - did you produce exactly the requested format?",
    "lens_alignment": "pass|fail - explanation",
    "source_grounded": "pass|fail - explanation"
  }
}`

/**
 * The most completion tokens one recorded writer call spent per requested word.
 *
 * MEASURED 2026-08-22 across the 50 recorded `writer_diagnostics.usage` samples that carry a word
 * target: the maximum is 2,209 completion tokens against a 700-word request = 3.16 tokens/word.
 * That is far above English prose's ~1.33 because the writer emits a JSON envelope, a title, H2
 * headings and a quality-checks block around the piece — and, on a citation-dense client, a
 * superscript marker after every factual claim, each of which costs several tokens on its own.
 *
 * Re-measure with:
 *
 *   SELECT max((metadata->'writer_diagnostics'->'usage'->>'completionTokens')::numeric
 *              / (metadata->'format_intent'->>'words')::numeric)
 *     FROM runs
 *    WHERE metadata->'writer_diagnostics'->'usage'->>'completionTokens' IS NOT NULL
 *      AND metadata->'format_intent'->>'words' IS NOT NULL
 *      AND metadata->'writer_diagnostics'->>'finishReason' = 'stop';
 *
 * The `finishReason = 'stop'` filter is load-bearing. A truncated run reports the CAP it hit, not
 * the length it wanted, so including one anchors the next measurement to whatever the cap already
 * was — the measurement would agree with itself forever and never notice the squeeze.
 */
export const WRITER_MAX_TOKENS_PER_WORD_OBSERVED = 3.16

/**
 * Headroom over that observed maximum (ENG-366).
 *
 * Generous on purpose, and the usual trade does not apply: `max_tokens` is a CEILING, not a
 * reservation. Nothing is billed, reserved or slowed by budget the model never reaches, so
 * over-provisioning costs only a looser bound on a runaway — and {@link
 * FREEFORM_TEXT_MAX_TOKENS_CEILING} still holds that. Under-provisioning costs the entire
 * generation: `finishReason: 'length'` fails the run with NO output, after the research and the
 * storyboard have already been paid for, and the operator sees nothing.
 *
 * ─── What this replaces ───
 *
 * The prior budget was `ceil(words * 1.6) + 1200`, which lands almost exactly on the observed MEAN
 * demand and therefore has no tail margin at all. The distribution is wide — at a 700-word target
 * the recorded completions run 1,567 to 2,209 — so a cap set near the mean truncates the top of
 * the range as a matter of course. It did: a 700-word request computed a budget of exactly 2,320,
 * and a live Daman run finished at exactly 2,320 with `finishReason: 'length'`. Three more Daman
 * runs died the same way on 2026-08-17. Each one looks to the operator like the request simply
 * failed.
 */
export const WRITER_TOKEN_HEADROOM = 1.5

/** Absolute ceiling on one free-form writer call, whatever the word target asks for. */
export const FREEFORM_TEXT_MAX_TOKENS_CEILING = 16_384

/** Floor, so a very short target still funds the JSON envelope and quality-checks block. */
export const FREEFORM_TEXT_MIN_TOKENS = 2048

/**
 * Token budget for a free-form text run. DERIVED from the two constants above — never write the
 * number, because a literal is right on the day it is typed and wrong the first time the writer's
 * output shape changes (and, as the 2,320 truncation shows, the wrongness arrives as a failed run
 * rather than a warning). Defaults to the standard 8192 when no target was given.
 */
export function getFreeformTextMaxTokens(words?: number): number {
  if (!words || words <= 0) return 8192
  const estimate = Math.ceil(words * WRITER_MAX_TOKENS_PER_WORD_OBSERVED * WRITER_TOKEN_HEADROOM)
  return Math.min(FREEFORM_TEXT_MAX_TOKENS_CEILING, Math.max(FREEFORM_TEXT_MIN_TOKENS, estimate))
}

/**
 * The largest word target this budget can actually FUND, from the same two constants.
 *
 * `INTENT_BOUNDS.maxWords` imports it rather than restating a number. The bound and the budget
 * were previously two independent literals (9,000 and `1.6 * w + 1200`) whose agreement lived only
 * in a comment claiming they were "consistent" — and moving either one would have broken that
 * silently, leaving a prompt that asks for a length the budget cannot pay for. That is the same
 * shape as the truncation this constant exists to end, one level up.
 */
export const MAX_FUNDABLE_WORDS = Math.floor(
  FREEFORM_TEXT_MAX_TOKENS_CEILING / (WRITER_MAX_TOKENS_PER_WORD_OBSERVED * WRITER_TOKEN_HEADROOM),
)
