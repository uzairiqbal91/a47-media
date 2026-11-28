import { z } from 'zod'
import { chatReelsEnabled } from '@/lib/agent/chat-reels-flag'
import { videoStillsEnabled } from '@/lib/agent/video-stills-flag'
import { styledVideoEnabled } from '@/lib/agent/styled-video-flag'
import { STYLED_MAKE_REEL_DESCRIPTION, STYLED_MAX_STORIES } from '@/lib/agent/styled-video-copy'
import { NO_PHOTO_SLIDE_CHOICES } from '@/lib/content/carousel-no-photo-slides'
import { CAROUSEL_SLIDE_CHANGE_ACTIONS, MAX_CHANGED_SLIDES } from '@/lib/content/carousel-slide-change'
import { CONTENT_LANGUAGES } from '@/lib/i18n/content-languages'
import { ARTICLE_LENGTHS, ARTICLE_LENGTH_BANDS } from '@/lib/content/article-length'

import { WIDEN_TOKENS } from '@/lib/ai/recency-window'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { MAX_SCENES, MAX_SCENE_SECONDS } from '@/lib/agent/video/constants'
import {
  ACCOUNT_POSTS_MAX,
  ACCOUNT_POSTS_WINDOW_HOURS,
  READ_ATTACHMENT_CREDIT_COST,
  READ_IMAGE_URL_CREDIT_COST,
  READ_SOCIAL_ACCOUNT_CREDIT_COST,
  SCAN_TRENDING_CREDIT_COST,
  MAX_VIDEO_SOURCES_PER_RESEARCH,
  RESEARCH_TOPIC_CREDIT_COST,
  WATCH_VIDEO_CREDIT_COST,
  WATCH_VIDEO_MAX_CREDIT_COST,
  FIND_VIDEO_STILLS_TOPIC_CREDIT_COST,
  MAX_CHAT_VIDEO_STILLS,
} from '@/lib/agent/tool-costs'
import { WATCH_VIDEO_TOOL_TIMEOUT_MS } from '@/lib/agent/watch-video-limits'
// ENG-1142: every `maxCredits` below is a quote in US cents of usage. `prices.ts` has no imports,
// so the workflow-safe registry can reach it.
import { CHAT_REEL_MAX_CENTS, STYLED_VIDEO_MAX_CENTS, PIECE_MAX_QUOTE_CENTS, SEEDREAM_EDIT_CENTS, SEEDREAM_LAYER_RESERVE_CENTS, imageUsageCents } from '@/lib/usage/prices'
import { WATCH_VIDEO_BASE_SECONDS, WATCH_VIDEO_CENTS, WATCH_VIDEO_EXTRA_MINUTE_CENTS, WATCH_VIDEO_NOT_WATCHED_CENTS, watchVideoCents } from '@/lib/usage/prices'

// ENG-1953 — the watch price as the model reads it, built from `prices.ts` so the words cannot drift
// from the charge. "94 cents" under a dollar, "$2.32" from a dollar up.
function centsWords(cents: number): string {
  return cents < 100 ? `${cents} cents` : `$${(cents / 100).toFixed(2)}`
}
const WATCH_BASE_MINUTES = WATCH_VIDEO_BASE_SECONDS / 60
const WATCH_PRICE_RULE = `${centsWords(WATCH_VIDEO_CENTS)} for the first ${WATCH_BASE_MINUTES} minutes, then `
  + `${centsWords(WATCH_VIDEO_EXTRA_MINUTE_CENTS)} for each extra minute`

/**
 * The most one agent video can hold: every scene at the dearest routed 720p model (Seedance 2.0)
 * plus one keyframe each, held at the Flare medium ceiling (story-studio `generateStoryImage`).
 */
const AGENT_VIDEO_MAX_CREDITS = calculateVideoCreditCost('seedance-2-0', MAX_SCENES * MAX_SCENE_SECONDS, '720p')
  + MAX_SCENES * imageUsageCents('gpt-image-2.5-flare', 'medium')
import { MAX_BACKGROUND_TOPICS, RESEARCH_SOURCE_URL_LIMIT } from '@/lib/agent/research-source-limits'
import { CHAT_DOCUMENT_MAX_PAGES, CHAT_DOCUMENT_TEXT_LIMIT_LABEL } from '@/lib/agent/chat-document-limits'
import { SCAN_PLATFORMS } from '@/lib/agent/scan-trending'
import { PIECE_CAPTION_MAX_CHARS } from '@/lib/agent/piece-caption-sources'
import {
  MAX_CLARIFYING_OPTION_CHARS,
  MAX_CLARIFYING_QUESTION_CHARS,
  clarifyingQuestionSetSchema,
} from '@/lib/agent/clarifying-questions'
import type {
  AgentToolRegistration,
  RegistrationInput,
} from './tool-registry-types'

const id = (description: string) => z.string().trim().min(1).max(500).describe(description)
// @ai-sdk/workflow's AJV instance rejects unregistered JSON Schema formats.
// Keep equivalent validation while emitting only portable `pattern` rules.
const UUID_PATTERN = /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i
const workflowUuid = (description?: string) => {
  const schema = z.string().regex(UUID_PATTERN)
  return description ? schema.describe(description) : schema
}
const workflowHttpUrl = (description?: string) => {
  const schema = z.string().regex(/^https?:\/\/[^\s]+$/i)
  return description ? schema.describe(description) : schema
}

/**
 * A count the model may write as a number OR as a JSON string.
 *
 * The agent emits `target_words: "500"` often enough to matter — it did it on the very first
 * production run investigated, and again tonight. AJV rejected the call before `execute` ran, the
 * model retried the identical arguments, and it eventually dropped the field rather than unquote it,
 * so the operator's length was lost and four `AI_InvalidToolInputError` blocks appeared in a
 * client-facing chat.
 *
 * The strictness bought nothing: `clampIntentInt`, the first thing the executor does with this
 * value, is `typeof v === 'number' ? v : Number(v)`. The room already accepted `"500"`; only the
 * front door did not.
 *
 * WHY HERE AND NOT A REPAIR HOOK. The first attempt used `WorkflowAgent`'s `repairToolCall`, which
 * is a function — and the durable runtime serialises a step's arguments, so it died with
 * `Cannot stringify a function` and took production chat down. A tool's `inputSchema` already makes
 * that trip intact, because the SDK knows how to rehydrate `tools`. Widening the schema is the
 * route that survives the boundary.
 *
 * The pattern rejects `"5e2"`, `"about 500"` and `""` — only a plain decimal string is honoured, so
 * a genuinely malformed argument still fails loudly instead of being silently reinterpreted.
 */
const numericCount = (description: string) =>
  z.union([z.number(), z.string().regex(/^\s*\d+(?:\.\d+)?\s*$/)]).describe(description)

const pipelineTextKind = z.enum(['article', 'non_article']).describe(
  'Required for every new text request: article for reader-facing reported/editorial articles; non_article for scripts, captions, poems, social posts, newsletters, threads, and every other written form. Omit for non-text modalities.',
)

function normalizePipelineSlideCountAlias(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const input = value as Record<string, unknown>
  if (!Object.hasOwn(input, 'carousel_slide_count')) return value
  const { carousel_slide_count: legacyCount, ...canonical } = input
  if (!Object.hasOwn(canonical, 'target_slides')) canonical.target_slides = legacyCount
  return canonical
}

const pipelineInputShape = {
  article_id: id('The news_id of the article to use'),
  format_description: z.string().describe(
    'The operator\'s desired format, in your words, as specifically as they expressed it.',
  ),
  /**
   * ENG-548 — the wording here is the fix for 185 silent overrides.
   *
   * This field used to read "Optional approximate length in words for text." Nothing told the model
   * that a publication may already have agreed a length with us, so it supplied a plausible-looking
   * number nearly every time — and a number here SHORT-CIRCUITS the client's confirmed band in
   * `buildPrompt` (`operatorWords ? … : lensBand`). Measured on Daman Markets: an operator target
   * on 185 of 187 runs, 82 of them BELOW the client's confirmed 600-word minimum, 81 at exactly 400.
   * Their confirmed 600-800 band reached the writer twice.
   *
   * Not one of those was a decision. The model was filling in an optional field it had no reason to
   * leave empty, so the instruction is to leave it empty — a static string, deliberately, because
   * this module ships in the Workflow bundle and cannot import a client to look the band up.
   */
  target_words: numericCount(
    'Length in words for text. OMIT THIS unless the operator asked for a specific length in their '
    + 'own words. Leaving it out is the normal case: the publication\'s own confirmed article '
    + 'length is then used. Do NOT estimate, default, or infer a number here — a value you supply '
    + 'silently replaces a length the client agreed to, and nothing will tell them. "Short" or '
    + '"in-depth" with no number is article_length, not a number here.',
  ).optional(),
  target_slides: numericCount('Optional slide count for a carousel.').optional(),
  target_seconds: numericCount('Optional duration in seconds for audio.').optional(),
  reference_images: z.array(z.string().trim().min(1).max(4_000)).max(6).optional().describe(
    'Optional workspace-owned attachment or brand-asset paths to guide generated visuals.',
  ),
}
/**
 * ENG-404 U3 — the language argument shared by `generate_full_pipeline` and `generate_video`.
 *
 * A closed enum built from the offered content languages, so the model is told the valid values
 * instead of guessing at a nameless rejection (ajv never surfaces enum values in its errors — the
 * lesson `format_description` and `text_kind` were both re-learned through). The workspace's own
 * MENU is narrower than this list and is enforced SERVER-side by `resolveGenerationLanguage`, which
 * answers with a message naming the client's allowed languages.
 */
const contentLanguageArg = z
  .enum(CONTENT_LANGUAGES.map((l) => l.value) as [string, ...string[]])
  .describe(
    'Optional. The single language to write this piece in, as a code: '
    + CONTENT_LANGUAGES.map((l) => `"${l.value}" (${l.label})`).join(', ')
    + '. OMIT unless the operator named a language — omitted means English. The language must be in '
    + 'this client\'s configured menu; one that is not is refused with the allowed list. Never write '
    + 'the language into the prompt text instead of passing it here.',
  )

const currentPipelineInputShape = {
  ...pipelineInputShape,
  /**
   * ENG-1547 — the style set the operator named. Optional: omit it and the server matches the
   * story's topic. The name is checked against this brand's sets; a made-up name is not used.
   */
  style_set: z.string().trim().max(120).optional().describe(
    'The name of one style set from the Style sets section, when the operator asked to use that set ("use the Red Signal style" → "Red Signal"). Omit to let the server match the story\'s topic. Never invent a name that is not listed.',
  ),
  /**
   * ENG-1893 — the one-off look `read_image_url` saved from an Instagram carousel the operator pasted
   * as a style. Optional and v2-only (a pure widening). The server checks it is one of this
   * workspace's sets; the piece paints in it like any set, with real photos and the brand's colours.
   */
  style_example_set_id: z.string().trim().max(64).optional().describe(
    'Carousels only. The style_set_id read_image_url returned for a link the operator gave as the LOOK to copy ("in the style of <Instagram post or carousel>"), copied exactly. Pass it INSTEAD of reference_images for that link. Pictures the operator UPLOADED as a style still go in reference_images. Never invent one.',
  ),
  /**
   * ENG-992 — the operator's length CHOICE for an article. The bands are stated with their numbers,
   * built from the constants the pipeline applies, so the prose cannot quote a stale band
   * (memory: a limit the schema enforces and the description never states).
   */
  article_length: z.enum(ARTICLE_LENGTHS).optional().describe(
    'text_kind "article" only. The operator\'s length choice, in their words: "short" when they ask '
    + `for a short / brief / quick article (${ARTICLE_LENGTH_BANDS.short.min}-${ARTICLE_LENGTH_BANDS.short.max} words); `
    + '"in_depth" when they ask for an in-depth / long / detailed / deep-dive article '
    + `(${ARTICLE_LENGTH_BANDS.in_depth.min}-${ARTICLE_LENGTH_BANDS.in_depth.max} words); `
    + '"standard" when they ask for the usual / normal / standard length (the publication\'s own '
    + 'article length). OMIT when they said nothing about length — the publication\'s own length is '
    + 'then used. When they state a word NUMBER, pass target_words instead; a number always wins over this.',
  ),
  /**
   * ENG-334 — OPTIONAL on the current (v2) shape, and a widening only.
   *
   * The model used to have to retype the 36-character `news_id` `research_topic` had just returned
   * it. On 2026-08-17 it got one character wrong; the value was still a well-formed UUID, so nothing
   * rejected it, the article lookup found no row, and the run died before anything was saved. Making
   * the field optional lets the server use the identity it recorded itself — the one value it never
   * had to be told.
   *
   * Widening, not a repair hook: every previously recorded v2 call carries `article_id`, so they all
   * keep validating, and `legacyPipelineInputSchema` replays v1 calls untouched. (A `repairToolCall`
   * hook is a function, and the durable runtime serialises a step's arguments — that route took
   * production chat down; see `numericCount` above.) Wording copied from `generate_video`'s own
   * optional id.
   */
  /**
   * ENG-389 — the third sentence used to read "Pass it only to generate from a DIFFERENT existing
   * article", which left the commonest correction with no affordance at all. When the operator says
   * "now make that one simpler" in a later message, the piece they mean is not a different article,
   * so the wording read as "do not pass it here" — while the server's own rescue was per-TURN and
   * had nothing recorded, because turn 2 ran no research. The agent then re-researched the topic
   * from scratch (a new news_id, new sources, a piece that is not the one they asked to change) or
   * declined. The server now falls back to the last article this conversation produced, so omitting
   * the id is the RIGHT move in that case too — and the ENG-334 rule is unchanged either way: the
   * model never retypes an id it was shown.
   */
  article_id: id(
    'The news_id of the article to use. OMIT this when research_topic ran in this same message, and '
    + 'also when the operator is asking you to change a piece from earlier in this conversation ("make '
    + 'that one simpler") — in both cases the server resolves the article itself, and retyping the id '
    + 'from memory is how runs die. Pass it only to generate from a DIFFERENT article than the one '
    + 'this conversation last produced, copied verbatim from a tool result.',
  ).optional(),
  format_description: z.string().trim().min(1).describe(
    'WHAT to produce — the deliverable itself, in your words, as specifically as the operator expressed it ("a short commentary article", "a 5-slide explainer carousel"). Craft direction does NOT go here; it goes in instructions.',
  ),
  /**
   * ENG-343 — the field the model kept inventing, now declared. OPTIONAL, no default: a pure
   * widening, so every recorded v2 call still validates (the `article_id` / `widen_search`
   * precedent above).
   *
   * Across two incidents the model reached for `instructions`, then `angle_instructions`, then
   * `angle` — three names for one missing affordance. `additionalProperties: false` rejected each
   * one namelessly, so the retry was a blind guess; by the call that finally validated, the tone,
   * the length, the hook and four named lesson angles had all been dropped, and `format_intent`
   * held a single line of description. Naming the box is the fix; a repair hook is not (a function
   * cannot cross the durable step boundary — see `numericCount` above).
   */
  instructions: z.string().trim().max(2_000).optional().describe(
    'HOW to write it — the operator\'s craft direction, verbatim: the angle to take, tone and voice, structure and hook, reading level, what to open and close on, length guidance in prose. This is the ONLY home for angle direction; there is no separate angle parameter. Omit when the operator gave none — never invent direction they did not ask for.',
  ),
  /**
   * ENG-404 U3 (R3, R28) — the ONE language this piece is written in.
   *
   * OPTIONAL, no default: a pure widening, so every recorded v2 call still validates (the
   * `article_id` / `instructions` precedent above). Omitted means English for a chat-origin piece
   * (KD2) — the SERVER resolves and records the final value; the model's prose never decides it.
   *
   * A flat `z.enum` on purpose. Anthropic refuses `oneOf`/`allOf`/`anyOf` at the TOP level of a
   * tool's input_schema and the tool set ships as ONE payload, so anything fancier here risks
   * taking every workspace's chat down — it did once already (PR #609).
   */
  language: contentLanguageArg.optional(),

  // ENG-197's carousel controls live on the CURRENT (v2) shape only. `legacyPipelineInputSchema`
  // replays v1 inputs, which predate these fields and must keep validating exactly as they did.
  // MERGED on rebase 2026-08-17: upstream's numericCount helper (#579 — accepts a quoted numeric
  // string, models quote numbers) + this branch's ALWAYS-set instruction (QA-022 — the count must
  // arrive as data, not prose). clampIntentInt already coerces the string form downstream.
  target_slides: numericCount(
    'The ONLY current slide-count field. ALWAYS set target_slides whenever the operator names a count ("5-slide carousel" → 5) — stating it only in format_description is not sufficient. Never emit carousel_slide_count. Omit only when no count was stated. With a selected style, exact_reference uses the reference count even when this differs.',
  ).optional(),
  carousel_slide_count: numericCount(
    'Deprecated compatibility alias. Never emit this field; use target_slides. Accepted only so an old model call can be canonicalized before execution.',
  ).optional(),
  carousel_fidelity_mode: z.enum(['exact_reference', 'brand_adapted']).optional().describe(
    'Selected-style count policy for carousels. exact_reference (default) preserves the selected carousel count and position mapping. brand_adapted honors target_slides by extrapolating the brand design language and is not an exact structural match.',
  ),
  acknowledge_style_count_mismatch: z.boolean().optional().describe(
    'Set true only after the operator explicitly chooses brand_adapted despite being told that a different target_slides count cannot match the selected reference position-for-position.',
  ),
  /**
   * ENG-609 — the brand end card. Optional and v2-only, like `language` above: a pure widening,
   * so every recorded v2 call still validates. A plain `z.boolean()` on purpose — this file ships
   * in the Workflow bundle and the tool set is one provider payload (no composition, PR #609).
   *
   * The executors ALSO read "single card" out of `format_description`
   * (`descriptionAsksForSingleCard`), so a model that says the words and forgets the flag still
   * delivers the shape — the QA-022 lesson, applied before it repeats.
   */
  end_card: z.boolean().optional().describe(
    'Carousels only. true when the LAST slide must be the brand end card: the logo, a one-line follow / call-to-action question, and NO facts. Set it when the operator asked for a "single card" in those words: target_slides 2 + end_card true — slide 1 is the card (headline + the complete fact), slide 2 the end card. ENG-995 — set it too when they ask in words for an end slide, end card or follow slide on a carousel of any length: the end card is the last slide (with their own copy, it comes after their slides; target_slides, when given, counts it). A "one image" / "single image" / "picture" request is modality "image" (a Graphic), never a carousel. Omit for an ordinary carousel.',
  ),
  photo_policy: z.enum(['real_photos', 'real_photos_with_people', 'illustrations_only', 'illustrations_with_people']).optional().describe(
    'modality "carousel" only. Set "real_photos" when the operator asks for real / actual photos instead of illustrations: the slides then carry the sources\' own photos (and the web photo search\'s), placed as-is, and a matcher failure uses them in source order instead of dropping them. Set "real_photos_with_people" when they ALSO ask to show the real people; a photo is still only used when it verifiably shows that person or event. Set "illustrations_only" when the operator asks for illustrations, drawings, sketches, hand-drawn, cartoon or other artwork pictures, or says NO real photos / no photographs: no photo is placed, every slide gets a generated picture. Set "illustrations_with_people" instead when they ALSO ask for the real people in the story to be drawn (a sketch / drawing / illustration OF a named person): the same drawn deck, where those people may appear as clearly hand-drawn sketches, flagged for review. An explicit ask wins over the default. OMIT otherwise.',
  ),
  no_illustrations: z.boolean().optional().describe(
    'modality "carousel" only. true when the operator says "no illustrations", "no AI images / pictures / art", "no drawings" or "real photos only". Then a slide with no real photo that passes the checks becomes a TEXT-ONLY slide instead of a generated picture, and the result names those slides. Goes with photo_policy "real_photos" (or "real_photos_with_people"); if they named neither, "real_photos" is used. Never with "illustrations_only" or "illustrations_with_people". OMIT otherwise.',
  ),
  no_pictures: z.boolean().optional().describe(
    'modality "text" only. true when the operator says "no photos", "no pictures", "no images", "without visual content" or "text only" for an ARTICLE: then there is no cover and no in-body pictures. Never use this for a carousel — that is photo_policy / no_illustrations. OMIT otherwise.',
  ),
  slide_photos: z.array(z.string().trim().min(1).max(4_000)).max(10).optional().describe(
    'modality "carousel" only. Own-storage paths (from the attachment manifest, or a brand-kit asset path) of photos the operator supplied TO BE PLACED ON THE SLIDES as the picture — "use this photo on the slide", "here is the picture for slide 2". NOT reference_images, which only steer the look. The matcher picks which slide each photo suits; the operator vouches for who and what is in them, so the identity check does not refuse them and each slide that takes one is marked for review. The deck renders on the layered path (real pixels placed as-is). OMIT unless the operator attached or linked a photo meant to appear on a slide.',
  ),
  /**
   * ENG-979 — the operator's own logo for THIS piece. OPTIONAL and v2-only: a pure widening, so every
   * recorded v2 call still validates. Before it existed the model's only channel for an attached logo
   * was `reference_images`, which styled the deck from the logo and placed it nowhere (prod dd25afc0).
   */
  logo_image: z.string().trim().min(1).max(4_000).optional().describe(
    'modality "carousel" only. The own-storage path (from the attachment manifest, or a brand-kit asset path) of an image the operator SAID is the logo to show on this piece — "use this logo", "put our logo on the slides", "this is the logo". It replaces the brand kit\'s logo on this piece only (never saved to the brand kit): the exact file is stamped wherever the deck shows a logo. Never also pass it in slide_photos or reference_images. Only when the operator\'s own words call that image a logo — never decide from what the image looks like; when several images are attached and they did not say which is the logo, ask. OMIT otherwise.',
  ),
  /**
   * ENG-979 follow-up (Andre, 3 Oct) — the operator asked for the logo on EVERY slide. OPTIONAL and
   * v2-only: a pure widening. The server also reads the words in description / instructions
   * (`resolveLogoEverySlide`), so a forgotten flag still lands.
   */
  logo_every_slide: z.boolean().optional().describe(
    'modality "carousel" only. true ONLY when the operator explicitly asked for the logo on every / all / each slide ("put the logo on every slide", "logo on all slides"). Slides whose design has no logo spot then get a small corner logo (their attached logo_image, else the brand kit\'s). Without it a logo shows only where the design has a logo spot. OMIT otherwise.',
  ),
  /**
   * ENG-890 (RC2) — the operator's OWN draft, verbatim. OPTIONAL and v2-only: a pure widening, so
   * every recorded v2 call still validates (the `instructions` precedent above). Before it existed
   * the model could only write "use the operator's supplied copy" into `instructions`, and the copy
   * itself never reached the writer (Aurum n=27, Asad n=7).
   */
  operator_copy: z.string().trim().max(6_000).optional().describe(
    'modality "carousel" only. Paste the operator\'s own draft verbatim — every line of copy they wrote or pasted for this piece (slide lines, hook, caption lines), exactly as they wrote it, line breaks included. Never summarise, shorten or reword it; never write copy of your own here. The slides are then built from this copy and the research only checks its facts. OMIT when the operator supplied no copy.',
  ),
  /**
   * ENG-1528 — "turn this idea into a script": the id of an idea on the client's knowledge shelf. The
   * server reads the idea itself (never text the model passes) and writes the piece from it with no news
   * search; every figure in the result is flagged for a person. OPTIONAL and v2-only, a pure widening.
   */
  idea_id: id(
    'modality "text" only (a script, a post or an article). The id of an idea on this client\'s knowledge '
    + 'shelf, copied from the ideas listed in your context, when the operator asks to turn that idea into '
    + 'a piece. The server writes it from the idea, the knowledge brief and your instructions, with NO news '
    + 'search: do not call research_topic for it. Put what search_knowledge found in instructions. Every '
    + 'figure in the result is flagged for a person to check. OMIT for any other piece.',
  ).optional(),
  aspect_ratio: z.enum(['4:5', '1:1', '9:16']).optional().describe(
    'modality "image" only — the picture\'s shape. OMIT unless the operator named one: "1:1" only when they said square, "9:16" only when they said story or vertical. A diagram, an infographic or a cover with no shape stated is the default 4:5 — do not infer a shape from the kind of picture. Ignored for every other modality.',
  ),
}
const legacyPipelineInputSchema = z.object({
  ...pipelineInputShape,
  modality: z.enum(['text', 'carousel', 'audio', 'image']).describe(
    'Which kind of content to produce — this selects the generation machinery, not the exact format.',
  ),
  text_kind: pipelineTextKind.optional(),
})
/**
 * ENG-343/ENG-346 — FLAT OBJECT, and the text-requires-text_kind rule enforced in the SERIALIZED
 * schema rather than by the shape.
 *
 * The discriminated union (0c44db13) bought the article safeguard at the cost of the model's
 * ability to read the form: it serialized as a bare `{oneOf: […]}` with no top-level `type` and no
 * top-level `required` list, and a failure came back as "data must match exactly one schema in
 * oneOf" — branch noise naming nothing. One run burned 11 straight rejected calls against it.
 *
 * WHY `.meta()` AND NOT `superRefine` ALONE. The zod schema is never executed where the model sees
 * errors. The SDK serializes it once (`asSchema(inputSchema).jsonSchema`) and validates on the far
 * side of the durable step with a bare `new Ajv()` — refinements are dropped from the serialized
 * output, so a `superRefine`-only rule would enforce nothing at that boundary. zod spreads
 * `.meta()` keys verbatim into the serialized schema, so a draft-07 if/then compiles under that
 * exact ajv instance and yields `data must have required property 'text_kind'` — the field named,
 * no oneOf noise.
 *
 * `if` and `then` are SIBLINGS (ajv strict mode throws on an `if` with no sibling `then`), and the
 * `if` carries `required: ['modality']` so a call that omits modality entirely is told about
 * `modality` rather than about `text_kind`.
 *
 * The `superRefine` below is defense-in-depth for the executor path, which DOES run zod
 * (`safeParse` in `src/lib/agent/effects/executor.ts`). Both arms state the same rule; neither is
 * load-bearing alone.
 *
 * Pure widening (ENG-343 KTD3): the flat object accepts every input the union accepted — the
 * if/then adds no rejection the union did not already make — so no version bump, and
 * `legacyPipelineInputSchema` replays v1 calls untouched.
 */
const currentPipelineInputSchema = z.preprocess(
  normalizePipelineSlideCountAlias,
  z.object({
    ...currentPipelineInputShape,
    modality: z.enum(['text', 'carousel', 'audio', 'image']).describe(
      'Which generation machinery runs. Exactly one of: "text" (ANY written form — article, script, caption, poem, newsletter, thread), "image" (ONE picture of any kind — a graphic, infographic, diagram, cover image, illustration, poster, or when the operator says "one image" / "single image" / "a picture"; never with target_slides or end_card), "carousel" (a multi-slide social post — only when the operator says carousel or slides, asks for an explicit "1-slide carousel", or asks for a "single card", which is "carousel" with target_slides 2 and end_card true), "audio" (podcast/voice piece). "article" is NOT a modality — it is a text_kind. This tool never produces a video file.',
    ),
    text_kind: pipelineTextKind.optional(),
  })
    .meta({
      if: { properties: { modality: { const: 'text' } }, required: ['modality'] },
      then: { required: ['text_kind'] },
    })
    .superRefine((value, ctx) => {
      if (value.modality === 'text' && !value.text_kind) {
        ctx.addIssue({
          code: 'custom',
          path: ['text_kind'],
          message: "text_kind is required when modality is 'text'; allowed values: 'article', 'non_article'.",
        })
      }
    }),
)

/**
 * Canonical chat-agent tool catalog.
 *
 * Add, hide, retire, or customize a tool HERE — not in adapters, labels, prompt lists,
 * or the unattended-run strip list. Those all derive from this file.
 *
 * Catalog switches on each `register({...})`:
 * - `availability` — workspace policy (`default` / `gated` / `always`)
 * - `catalogStatus` — `active` (offered) / `hidden` (not offered, still executable) / `retired` (refused)
 * - `headless` — `forbidden` tools are stripped from unattended (cron) runs
 * - `label` — operator-facing progress phrase
 */
export function createAgentToolRegistry(
  register: (input: RegistrationInput) => AgentToolRegistration<unknown, unknown>,
) {
  return Object.freeze([
    register({
      name: 'research_topic',
      label: 'Researching the topic',
      description:
        'Research a topic with LIVE WEB SEARCH and create a source article for content generation. Live research gathers verified evidence; it does not automatically turn the operator\'s subject into a breaking-news story. This is your PRIMARY way to source content for any topic the operator names, including evergreen, local, niche, or very recent subjects. Returns an article_id to pass to generate_full_pipeline. '
        // ENG-890 follow-up — staging run ffaf47da researched "origin" and "latest results" in two
        // calls; the second replaced the first and the carousel had no origin story at all.
        + 'ONE CALL PER PIECE: each call makes a NEW article, and generation uses only the LAST one — a second call replaces the first, it never adds to it. When the operator asks for the news AND background (an origin story, a history, a profile, how it started), make one call: the timely part in `topic`, each background part in `background_topics`.',
      inputSchema: z.object({
        // ENG-335 R2 — NO YEAR IN THE EXAMPLE. The old example ("Malaysia 2026 budget housing
        // measures") taught the model to bake a year into the query, and the model has never been
        // told what year it is: on 2026-08-17 it guessed, guessed wrong, and the search dutifully
        // returned a 17-month-old story. Time bounds now come from the recency window the server
        // derives from the operator's own message, never from this string.
        topic: z.string().trim().min(3).max(200).describe(
          'The specific topic, event, or question to research (3-200 characters). Be concrete — e.g. "Malaysia budget housing measures", not "trending news". Do NOT put a year or a date in here; the server bounds the search by date on its own.',
        ),
        source_urls: z.array(workflowHttpUrl('A source URL to pin during research'))
          .max(RESEARCH_SOURCE_URL_LIMIT)
          .optional()
          .describe(
            'Source URLs that research must read and preserve as sources. Two callers: a link the '
            + 'operator pasted, and the `source_urls` of a library article returned by '
            + 'search_articles. Either way these exact pages are fetched and cited first, so never put a '
            + 'topic guess in here; a search may add corroborating sources in the slots they leave. '
            // ENG-1218 — the server enforces this from the operator's own words; saying so keeps the
            // model from trying to signal it some other way (it once wrote "…:video-only" into
            // from_library_article_id).
            + 'When the operator said to use only their link ("from this video only", "no web search", '
            + '"no other sources"), the server runs NO search: the piece cites only their link. Then '
            + 'pass only their link, no widen_search and no background_topics; if it reads thin, tell '
            + 'them what it does and does not cover and ask before looking any further. '
            // ENG-577 — ENG-568 made a pasted video citable THROUGH THIS FIELD, and this description
            // never said so. A model holding a reel the operator pasted had no reason to believe the
            // field would take it, so "make a carousel about this video" looked impossible.
            + 'A pasted VIDEO link belongs here too — YouTube, TikTok, or an Instagram reel — and is '
            + 'how a video the operator handed you becomes something content can be generated from: '
            + `it is watched as a source and cited with a receipt, at most ${MAX_VIDEO_SOURCES_PER_RESEARCH} per call. `
            // ENG-1953 — research charges a long YouTube video by its length in this same call; the
            // operator asked for the link to be read, so there is no separate quote here.
            + `Each costs ${centsWords(WATCH_VIDEO_CENTS)}, except a YouTube video over ${WATCH_BASE_MINUTES} minutes: `
            + `${WATCH_PRICE_RULE}, charged in this same call with no separate yes. A YouTube video over `
            + 'the 2½-hour limit is refused and nothing is charged. A result that is only the caption or captions '
            + `(the video itself was not watched) keeps ${centsWords(WATCH_VIDEO_NOT_WATCHED_CENTS)} and refunds the rest. `
            // ENG-777 — the photo/carousel twin of the sentence above, for the same reason it exists.
            + 'An Instagram PHOTO or CAROUSEL post link belongs here too: its caption and every slide\'s '
            + 'on-screen text are read as a citable source (1 credit) — never ask the operator to paste '
            + 'a caption you can read yourself.',
          ),
        from_library_article_id: id(
          'When these `source_urls` came from a search_articles result, the `id` of that library '
          + 'article. Bookkeeping only — it records that this piece started from our own library '
          + 'rather than a pasted link, and changes nothing about how the piece is researched or '
          + 'written. Omit it whenever the operator pasted the links themselves.',
        ).optional(),
        // ENG-890 follow-up — optional with NO default and lenient entries (a pure schema widening, so
        // every recorded call still validates); the engine drops blanks and placeholders like "none".
        background_topics: z.array(z.string().trim().max(160))
          .max(MAX_BACKGROUND_TOPICS)
          .optional()
          .describe(
            `Up to ${MAX_BACKGROUND_TOPICS} BACKGROUND parts the piece must also cover, beside \`topic\` — an origin `
            + 'story, a company\'s or person\'s history, a profile, how something started. Each is searched and '
            + 'checked ON ITS OWN, with no date window, and folded into the SAME article, e.g. topic "Top '
            + 'Glove latest results and business outlook", background_topics ["Top Glove founding history '
            + 'and origin story"]. Name the subject in each part; a part without one borrows the name in '
            + '`topic`, and is refused when `topic` names none. Never put several parts into one long `topic` instead: every page is '
            + 'judged against the whole topic, so a multi-part topic finds almost nothing. If a part finds '
            + 'nothing verifiable the call fails and names it. Only for background the operator asked for: a part '
            + 'their own words do not ask for is dropped. Omit this field when there is no background part.',
          ),
        research_posture: z.enum(['evergreen', 'current_news'])
          .optional()
          .describe('Optional research framing. Omit to use the workspace-approved default, then legacy current news. Does NOT remove a date window: if the operator used time words, the search stays in news mode with their window.'),
        /**
         * ENG-335 R4/KTD2 — the model may WIDEN the server's window, never narrow it.
         *
         * A STABLE-TOKEN ENUM, not a number of days, and that is not a style choice: the durable
         * runtime serialises a step's tool arguments and no repair hook exists or may be added (one
         * took production chat down across the step-serialization boundary), so the schema itself has
         * to accept exactly what the model sends. An enum cannot arrive as the string `"7"` the way a
         * number can. Optional with NO default — a pure schema widening, so every previously recorded
         * `research_topic` call still validates (the same argument that made `article_id` optional).
         *
         * Named deliberately unlike `search_articles`' `recency_days`, which is a different tool's
         * different knob on a different corpus.
         */
        widen_search: z.enum(WIDEN_TOKENS)
          .optional()
          .describe('Widen the date window for this search: week, month, year, or all (no limit). Use it only when the operator asks to look further back, or when a previous result said it found nothing in the window. It can only WIDEN — a value narrower than the operator\'s own request is ignored. '
            // ENG-848 — stated because it is enforced: a bound the model is not told is one it
            // discovers by being silently overruled.
            + 'The server also ignores it unless the operator\'s own message asks for older or background '
            + 'coverage, or an earlier search this turn came back thin. When the operator\'s own words set a '
            + 'date window ("latest", "this week"), a widen after a thin search is capped at week — ask for '
            + 'week, and say how far back you looked. A SCHEDULED (automated) run never widens: its window '
            + 'is fixed, and nothing found in it means nothing new today. Never set it when the operator '
            + 'said no web search or to use only their pasted link.'),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      // ENG-568 — the research leg itself, plus a pasted video in `source_urls` watched through this
      // call at WATCH_VIDEO_CREDIT_COST each (a pasted post costs less), capped at
      // MAX_VIDEO_SOURCES_PER_RESEARCH. `maxCredits` is the QUOTE every spend figure is derived from —
      // the effect-ledger record, the approval quote, the capability view's cost class — so it must
      // cover the most this call can take. ENG-1142: cents of usage.
      maxCredits: RESEARCH_TOPIC_CREDIT_COST + MAX_VIDEO_SOURCES_PER_RESEARCH * WATCH_VIDEO_MAX_CREDIT_COST,
      timeoutMs: 180_000, retry: 'proven_pre_submit_only',
      operationKeys: ['research', 'persist_article'],
    }),
    /**
     * ENG-482 — read what a platform is TALKING ABOUT, then hand a topic to research_topic.
     *
     * `availability: 'default'` (Andre, 2026-09-04) — every workspace, current AND future.
     *
     * ⚠ IT IS DELIBERATELY *NOT* ROLLED OUT VIA `agent_config.enabledTools`. That field REPLACES the
     * default set rather than adding to it, so switching workspaces on one by one hands each a
     * frozen snapshot of today's tools that can never pick up tomorrow's. Fourteen workspaces were
     * given such a list while this was being tested and all of them have been cleared. If this ever
     * needs narrowing again, change THIS word — never write per-workspace allow-lists.
     *
     * Reaching every client is also what made the leads panel non-optional: a ranked list of
     * unverified social chatter beside a "write this" button had to say what it is on its face.
     *
     * `headless: 'forbidden'` — a scan proposes work to a human. An unattended run has nobody to
     * pick from the list.
     *
     * ⚠ ENG-529 REVISITED THIS AND THE BAN STAYS (ENG-532, 2026-09-05). The daily editorial
     * routine's morning run DOES scan, twice a morning, unattended — and it does so WITHOUT this
     * tool and without an agent turn. It calls `scanTrendingForWorkspace` in
     * `src/lib/agent/scan-trending-service.ts` (the charged sequence this executor was extracted
     * into) directly from `/api/cron/editorial-morning`, and writes the leads into a `daily_plans`
     * row that a human then picks from on the Today card.
     *
     * That is the whole reason the flag does not have to move. The ban is about a PAUSED AGENT with
     * nobody to answer it, not about the vendor call: a headless agent holding a list of leads has
     * only `ask_operator`, which is refused three ways for a non-chat trigger. A pipeline that
     * writes a row has a reader. So: do NOT flip this to `allowed`, do NOT touch
     * `HEADLESS_FORBIDDEN_TOOLS`, and do NOT import the service from this file — this module is
     * bundled for a runtime with no Node, and that service reaches `node:crypto` and `undici`.
     */
    register({
      name: 'scan_trending',
      label: 'Reading what people are posting',
      description:
        'DISCOVERY ONLY — find what a social platform is DISCUSSING right now, to pick a story from. '
        + 'Use this when the operator asks what is trending, what is blowing up, or what people are '
        + 'talking about on a platform. Returns ranked TOPIC STRINGS with the chatter behind each. '
        + 'It returns NO article_id and NO sources, and nothing it returns may be cited or published: '
        + 'these are leads. To pursue one, call research_topic with that topic string — that is the '
        + 'only path to verified sources. Never present a scan result as reporting, and never claim a '
        + 'platform is unreadable from your own knowledge: ask this tool and repeat what it says. '
        + 'READ `status` BEFORE YOU ANSWER: `nothing_found` means the platform genuinely had nothing '
        + '(when `nothing_found_reason` is present, say it: it names the words searched and the window), '
        + 'but `uncorroborated` means topics WERE found and had to be dropped because no post could be '
        + 'verified behind them — say that plainly and offer to try again, and never report it as the '
        + 'subject being quiet. '
        + 'The result also says what was searched: `subject_source` is `workspace_beat` when the scan '
        + 'used this brand\'s own beat, and `off_beat` is true when the operator asked about something '
        + 'outside it — when it is true, say so in one short line before the list.',
      inputSchema: z.object({
        platform: z.enum(SCAN_PLATFORMS).describe(
          'Which platform to read. Trending scans run on x, reddit, instagram and tiktok (ENG-1369: '
          + 'instagram and tiktok topics carry real view and like counts). linkedin will tell you it is '
          + 'not scanned and why. Ask for whichever the operator named — the tool answers honestly for all five, '
          + 'and you must never decide from your own knowledge that a platform cannot be read.',
        ),
        // Same scar as research_topic's `topic`: no date, ever. The server derives the window from
        // the clock and passes it to the provider, where it can actually be enforced.
        subject: z.string().trim().min(3).max(200).optional().describe(
          'ONLY the subject the operator actually named, e.g. "UAE banking and fintech regulation" '
          + 'or "celebrity gossip in Malaysia". OMIT IT ENTIRELY for a general ask like "what\'s '
          + 'trending?" or "top trending news today" — the server then scans THIS WORKSPACE\'S OWN '
          + 'BEAT, which is what makes a finance desk get finance and a gossip desk get gossip. '
          + 'Never invent a subject to fill this in, and never put a year, a date, or the word '
          + '"trending" in it; the tool is already time-bounded by the server.',
        ),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      headless: 'forbidden',
      // `proven_pre_submit_only`, not `bounded_read`: the search is metered before the vendor call,
      // so a retry that cannot prove the first request never left would charge the operator twice
      // for one question. Same reasoning as read_image_url and watch_video.
      maxCredits: SCAN_TRENDING_CREDIT_COST, timeoutMs: 120_000, retry: 'proven_pre_submit_only',
      // One durable operation, for the same reason the other paid inspections have one: the charge
      // lands before the vendor call, so a replay that cannot tell whether the search already ran
      // would bill the operator twice for one question.
      operationKeys: ['scan_social'],
    }),
    /**
     * ENG-577 — read ONE named account's recent posts. The gap `scan_trending` was never meant to
     * fill and that its Instagram refusal made look permanent.
     *
     * The reader has been live since ENG-558; only the morning card could reach it. An operator who
     * asked the chat agent to read an account was told, from the model's own knowledge, that
     * Instagram cannot be read programmatically — and asked to go and take screenshots.
     *
     * `headless: 'forbidden'` for the same reason as `scan_trending`: a listing of somebody else's
     * posts is a proposal to a human, and an unattended run has nobody to show it to.
     */
    register({
      name: 'read_social_account',
      label: 'Reading the account',
      description:
        'DISCOVERY ONLY — list what ONE named Instagram account actually POSTED recently, ranked by '
        + 'likes. Use it when the operator names an account or pastes a profile link and asks what '
        + 'they posted, what their top posts are, or what a competitor is putting out. Pass the '
        + 'profile link or the @handle in `account`. Instagram only: any other platform is refused by '
        + 'name, and you must never decide from your own knowledge that an account cannot be read — '
        + 'ask this tool and repeat what it says. It returns captions, permalinks, timestamps, likes '
        + 'and comments; it returns NO article_id and NO sources, and nothing it returns may be cited '
        + 'or published. To write ABOUT one of these posts, the operator must paste that post\'s own '
        + 'link so research can read it as a source. '
        + 'READ `status` BEFORE YOU ANSWER: `ok` has posts; `nothing_in_window` means nothing could be '
        + 'read in the window and is NOT proof the account was quiet (a private or renamed account '
        + 'reads identically) — offer a longer window; `unavailable` and `indeterminate` mean the READ '
        + 'failed or is unresolved, and reporting either as the account being quiet is a false claim '
        + 'about somebody\'s account. Report `window_hours` from the RESULT, never the one you asked '
        + 'for — they differ when the request was clamped. A null `likes` means Instagram did not '
        + 'report the number: say so, and never call it zero.',
      inputSchema: z.object({
        account: z.string().trim().min(1).max(300).describe(
          'The Instagram profile link (e.g. https://www.instagram.com/lovindubai/) or the @handle. '
          + 'A link to a SINGLE post is not an account — that goes to read_image_url (Instagram), read_social_post (X), or watch_video '
          + 'for a video.',
        ),
        // A DURATION, never a date. Same scar as research_topic's `topic` and scan_trending's
        // `subject`: the model has never been told what day it is, so it must not write one. The
        // server turns this into a timestamp from its own clock.
        window_hours: numericCount(
          `How many hours back to look, 1 to ${ACCOUNT_POSTS_WINDOW_HOURS}. Use the operator's own `
          + 'window — 24 for "the last 24 hours". Omit for the default. NEVER put a date here.',
        ).optional(),
        limit: numericCount(
          `How many posts to return, up to ${ACCOUNT_POSTS_MAX}. Ask for a few more than the `
          + 'operator wants ranked, so the ranking has something to choose from.',
        ).optional(),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      headless: 'forbidden',
      // `proven_pre_submit_only`, like every other paid inspection here: the credit is taken before
      // the Apify run, so a retry that cannot prove the first request never left would bill the
      // operator twice for one question.
      maxCredits: READ_SOCIAL_ACCOUNT_CREDIT_COST, timeoutMs: 120_000,
      retry: 'proven_pre_submit_only',
      operationKeys: ['read_account_posts'],
    }),
    register({
      name: 'search_articles',
      label: 'Searching the library',
      description:
        'Search our own pre-indexed article library. FOR A TIMELY / CURRENT-NEWS REQUEST, CALL THIS FIRST — before research_topic. '
        + 'It is a database read: free, and far faster than a live web search. '
        + 'Returns ONLY articles that carry at least one source, each with its `source_urls`. '
        + 'THE RECIPE: pick the article matching what the operator asked for, then call research_topic with that article\'s `source_urls` in `source_urls` — that fetches and cites those exact pages. '
        + 'Never write from `summary`: it is a 200-character cue for choosing a story, and no article text is stored here. '
        + 'The library is strong on broad business, markets, crypto and technology coverage and thin on hyper-local stories — if it has nothing for this request, just call research_topic with a topic and carry on without mentioning the search. '
        + 'Read the `next_step` and `sourcing` blocks on every result; `sourcing` tells you whether the library is genuinely empty on a topic or merely withheld unsourced matches.',
      inputSchema: z.object({
        keywords: z.string().max(500).describe('Search keywords or topic'),
        recency_days: z.number().min(1).max(90).optional().default(7)
          .describe(
            'How recent (in days) articles should be. MATCH THE OPERATOR\'S OWN WINDOW: "today" is 1, '
            + '"this week" is 7. Every result carries the article\'s `date` — a story older than what '
            + 'they asked for is not what they asked for, and must never be called latest or breaking. '
            + 'Default 7.',
          ),
      }),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'generate_full_pipeline',
      label: 'Creating the content',
      version: 2,
      replayInputSchemas: { 1: legacyPipelineInputSchema },
      // ENG-346 — the description IS the contract the model reads. It used to open with
      // "(select angle, storyboard, generate)", which invited exactly the `angle` field that has
      // never existed, and it named neither `text_kind` nor modality's four values. ajv never
      // surfaces enum values or key names in its errors, so anything the model is not told here it
      // has to guess at from a nameless rejection.
      description:
        'Generate content from an article through the full pipeline. THE FORM, IN FULL:\n'
        + '- modality (REQUIRED) — exactly one of "text" | "carousel" | "image" | "audio". "text" is ANY written form (article, script, caption, poem, newsletter, thread); "image" is ONE picture of any kind — graphic, infographic, diagram, cover image, illustration, poster, "one image", "single image", "a picture" (no target_slides, no end_card; optional aspect_ratio); "carousel" is a multi-slide social post — only for the words carousel/slides, an explicit "1-slide carousel", or a "single card" (target_slides 2 and end_card true: the card, then the brand end card); "audio" is a podcast/voice piece — never a trailer, reel, highlight or fast cuts OF a video the operator pasted: that is a video of the real footage, make_reel.\n'
        + '- text_kind — when modality is "text" you MUST also pass text_kind: "article" | "non_article". "article" is a text_kind, NEVER a modality.\n'
        + '- format_description (REQUIRED) — WHAT to produce, in your words, as specifically as the operator expressed it.\n'
        + '- instructions (optional) — HOW to write it: the angle, tone, structure, hook, reading level and length guidance, in the operator\'s own terms. There is NO separate angle parameter; craft direction goes here.\n'
        + '- target_words / target_slides / target_seconds (optional) — numeric targets. For carousel counts use target_slides only; never use carousel_slide_count.\n'
        + `- article_length (optional, text_kind "article" only) — "short" (${ARTICLE_LENGTH_BANDS.short.min}-${ARTICLE_LENGTH_BANDS.short.max} words), "standard" (the publication's usual length) or "in_depth" (${ARTICLE_LENGTH_BANDS.in_depth.min}-${ARTICLE_LENGTH_BANDS.in_depth.max} words) when the operator asks for a short, usual or in-depth article without a number. A stated word number is target_words and wins. The result's articleLength names the length used — tell the operator.\n`
        + '- end_card (optional, carousels only) — true when the last slide is the brand end card (logo, a follow / call-to-action question, no facts). For a "single card" the operator asked for in those words, or when they ask for an end slide / end card / follow slide on a carousel; a "one image" / "single image" ask is modality "image".\n'
        + '- photo_policy (optional, modality "carousel" only) — "real_photos" when the operator asks for real/actual photos rather than illustrations; "real_photos_with_people" when they also want the real people shown; "illustrations_only" when they ask for illustrations/drawings/sketches/hand-drawn/cartoon artwork or say no real photos — then no photo is placed and every slide is illustrated; "illustrations_with_people" when they also want the real people drawn (a sketch of the named person). An explicit operator ask wins: never refuse it or call it impossible. A real-photos deck renders on the layered path, so it edits via the Canva/PPTX export rather than edit_carousel_image — say so if they ask for a targeted edit.\n'
        + '- no_illustrations (optional, modality "carousel" only) — true when the operator says "no illustrations", "no AI images", "no drawings" or "real photos only" (pair it with photo_policy "real_photos" or "real_photos_with_people"). A slide with no real photo that passes the checks is then text-only, never a generated picture; tell the operator which slides those are (the result\'s carouselQa.safeSummary names them) and, when the result carries noPhotoSlides, OFFER the four choices for those slides in your reply as its ask says (even when the operator said not to ask questions: the piece is already made), then call the tool its ask names for their answer (resolve_no_photo_slides for artwork or text-only; change_carousel_slides for their own photo or a search again).\n'
        + '- no_pictures (optional, modality "text" only) — true when the operator says "no photos", "no pictures", "no images" or "without visual content" on an article. The server then writes the article with no cover and no in-body pictures. Never use photo_policy for this. OMIT otherwise — default articles still get a cover.\n'
        + '- slide_photos (optional, modality "carousel" only) — the attachment-manifest paths of photos the operator wants ON the slides (not as a style reference). The matcher places each on the slide it suits; the operator vouches for who is in them, so they are never refused for identity, and each such slide is marked for review. If the tool refuses a path, say which and ask them to attach it again — never retry without it.\n'
        + '- logo_image (optional, modality "carousel" only) — the attachment-manifest path of an image the operator SAID is the logo for this piece ("use this logo on the slides"). The exact file is stamped wherever the deck shows a logo, in place of the brand kit\'s logo, for this piece only (the brand kit is not changed). Never also in slide_photos or reference_images, and never chosen from what an image looks like: only when their words call it a logo. If the tool refuses the path, say so and ask them to attach it again — never retry without it.\n'
        + '- logo_every_slide (optional, modality "carousel" only) — true only when the operator explicitly asked for the logo on EVERY / ALL / EACH slide. Slides whose design has no logo spot then get a small corner logo (the attached logo_image, else the brand kit\'s). Without it the logo shows only where the design has a logo spot; never set it for "the logo on the slides" alone.\n'
        + '- aspect_ratio (optional, modality "image" only) — OMIT unless the operator named a shape: "1:1" only for the word square, "9:16" only for story/vertical. Never infer one from the kind of picture.\n'
        + '- operator_copy (optional, modality "carousel" only) — when the operator wrote or pasted their own copy for the piece, paste it here VERBATIM (every line, line breaks included; never summarised or reworded). The slides are built from it; the research only checks its facts. When they asked for a storytelling / opinion / own-experience carousel from that copy, or to use only their own copy or figures ("no research", "no web search", "only my figures"), or their copy exactly as written ("exact copy", "word for word", "do not change anything", "use only this copy" — the slides are then their lines word for word, nothing added), or chose an opinion reframe, the copy is all the piece needs: research its factual claims first if you can (NEVER search when they said no research / no web search / only their figures — then call this straight away; reading only a link they pasted, via source_urls, is not a search), then call this with operator_copy EVEN WHEN RESEARCH FOUND NOTHING — the server builds it from their draft, cites any sources research found, and flags each claim no source backs for their reviewer. Never stop or call it unsupported. operator_copy is their DRAFT of the post (40+ words or 3+ sentences), never their request; if they gave no draft, ask for it. ENG-980 — one exception: a short statement the operator wrote about THEIR OWN brand or product ("say we make the best coffee in Dubai", "our app cuts reporting time in half") is their copy as it stands: pass that statement VERBATIM as operator_copy straight away, with no research. The server labels it for their team as Opinion or Brand claim (never printed on the post) and fact-checks every other sentence as usual; the result\'s brandClaims field says which lines were labelled and which stay checked.\n'
        + 'Optional fields the schema also accepts: article_id, article_length, language, reference_images, slide_photos, logo_image, logo_every_slide, no_illustrations, no_pictures, operator_copy, idea_id, carousel_fidelity_mode, acknowledge_style_count_mismatch, style_set, style_example_set_id. style_example_set_id is the style_set_id read_image_url returned for an Instagram post or carousel the operator gave as the look to copy ("in the style of <link>"): pass it instead of reference_images for that link, and the carousel copies the example\'s layout in the brand\'s colours with real photos where they fit. style_set is the style set name from the Style sets section when the operator named one ("use the Red Signal style"); omit it otherwise. When the result has styleSetNotice, that set was not found and the piece used another: tell the operator in one sentence. Any key NOT in the schema is rejected outright. This tool does NOT produce videos — there is no AI-generated video (a reel of real footage is make_reel, when offered); a video SCRIPT is modality "text". It does NOT change a carousel already made: adding a slide to it, or redoing one of its slides, is change_carousel_slides (this tool would make a separate piece).\n'
        + `THE RESULT carries caption (the post caption as saved, up to ${PIECE_CAPTION_MAX_CHARS} characters; captionTruncated: true when it was longer; absent for a written piece) and sources (each cited source's name and url, as stored on the piece). Quote them when the operator asks what the caption says or which sources were used.`,
      inputSchema: currentPipelineInputSchema,
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      // ENG-1144 — a quote: the piece is charged at its price list rate at `finalize`.
      maxCredits: PIECE_MAX_QUOTE_CENTS, timeoutMs: 300_000, retry: 'observe_existing',
      operationKeys: [
        'prepare',
        'generate-angles',
        'select-angle',
        'build-storyboard',
        'generate-content',
        'run-compliance',
        'render-carousel',
        'synthesize-audio',
        'finalize',
      ],
    }),
    register({
      name: 'edit_carousel_image',
      label: 'Editing the carousel image',
      description:
        'Queue a targeted edit of one already-generated AI carousel slide with Seedream 5.0 Pro. It edits the PICTURE; it never changes a slide\'s words (new words for a slide are change_carousel_slides, action "redo" with new_copy). It only paints: an ask for a REAL, authentic, archival or actual photo (of a person, a building, an event) is never this tool: it is change_carousel_slides, action "redo", with search_again, real_photo_only true and photo_subject, which searches for a real photo and says so when none passes. This is asynchronous: report the returned queued status truthfully and never say the edited result is ready yet. When complete, the edited slide is put in the carousel on its own: a new version (the earlier one is kept), stacked on the version showing so several slide edits end up together. It is kept aside unselected only if the piece is published, another change to its slides is being painted, or that slide changed meanwhile. THE SELECTION FIELD: selection.type is "point" or "bbox". For "point" pass selection.x and selection.y. For "bbox" pass selection.x1, selection.y1, selection.x2, selection.y2, with x1 < x2 and y1 < y2. Coordinates are normalized integers from 0 to 999, measured from the upper-left of the slide. Use a point for a precise add/replace near one location, a bounding box to replace/remove a bounded region.',
      inputSchema: z.object({
        content_output_id: id('The carousel content output ID'),
        variant_id: workflowUuid('The existing AI + references render variant to edit'),
        slide_number: z.number().int().min(1).max(20).describe('One-based slide number to edit'),
        instruction: z.string().trim().min(3).max(1_000).describe(
          'The exact localized change. State what should change and what nearby content must remain unchanged.',
        ),
        /**
         * ENG-343 — flat, with the per-kind requirement in the SERIALIZED schema.
         *
         * This was a nested `z.discriminatedUnion('type', …)`, which serializes as `{oneOf: […]}`:
         * omit `y` on a point and the model is told "must match exactly one schema in oneOf",
         * naming neither the field nor the kind. Flat + a pair of draft-07 if/thens names the exact
         * missing coordinate instead. `type` keeps its name and its two values — that is the name on
         * the wire and in `seedreamEditSelectionSchema`, which the handler formats against.
         *
         * `allOf` rather than if/then/else on purpose: with `else`, a call that omits `type`
         * entirely would be told about the bbox coordinates instead of about `type`.
         *
         * THAT PREFERENCE IS SAFE ONLY BECAUSE THIS `allOf` IS NESTED, inside the `selection`
         * property. Anthropic refuses `oneOf`/`allOf`/`anyOf` at the TOP level of a tool's
         * input_schema, and the tool set ships as one payload, so the same shape one level up takes
         * every workspace's chat down — it did, in PR #609. `generate_avatar` expresses the same
         * two-branch rule with a nested if/then inside `else` for exactly that reason.
         *
         * The coordinate ordering rule stays a zod refinement — executor-side only, exactly where it
         * ran before. Widening the wire, not the executor.
         */
        selection: z.object({
          type: z.enum(['point', 'bbox']).describe(
            'Which kind of target: "point" (one x,y location) or "bbox" (a rectangle x1,y1 to x2,y2).',
          ),
          x: z.number().int().min(0).max(999).optional().describe('Point selections only: horizontal position, 0-999.'),
          y: z.number().int().min(0).max(999).optional().describe('Point selections only: vertical position, 0-999.'),
          x1: z.number().int().min(0).max(999).optional().describe('Bounding-box selections only: left edge, 0-999.'),
          y1: z.number().int().min(0).max(999).optional().describe('Bounding-box selections only: top edge, 0-999.'),
          x2: z.number().int().min(0).max(999).optional().describe('Bounding-box selections only: right edge, must exceed x1.'),
          y2: z.number().int().min(0).max(999).optional().describe('Bounding-box selections only: bottom edge, must exceed y1.'),
        })
          .meta({
            allOf: [
              {
                if: { properties: { type: { const: 'point' } }, required: ['type'] },
                then: { required: ['x', 'y'] },
              },
              {
                if: { properties: { type: { const: 'bbox' } }, required: ['type'] },
                then: { required: ['x1', 'y1', 'x2', 'y2'] },
              },
            ],
          })
          .superRefine((value, ctx) => {
            if (value.type === 'point') {
              for (const key of ['x', 'y'] as const) {
                if (value[key] === undefined) {
                  ctx.addIssue({ code: 'custom', path: [key], message: `selection.${key} is required when selection.type is 'point'.` })
                }
              }
              return
            }
            for (const key of ['x1', 'y1', 'x2', 'y2'] as const) {
              if (value[key] === undefined) {
                ctx.addIssue({ code: 'custom', path: [key], message: `selection.${key} is required when selection.type is 'bbox'.` })
              }
            }
            if (
              value.x1 !== undefined && value.x2 !== undefined
              && value.y1 !== undefined && value.y2 !== undefined
              && !(value.x1 < value.x2 && value.y1 < value.y2)
            ) {
              ctx.addIssue({ code: 'custom', path: [], message: 'Bounding box must have positive width and height.' })
            }
          })
          .describe('Normalized edit target. The upper-left is 0,0 and the lower-right is 999,999.'),
        protected_areas: z.array(z.object({
          type: z.literal('bbox'),
          x1: z.number().int().min(0).max(999),
          y1: z.number().int().min(0).max(999),
          x2: z.number().int().min(0).max(999),
          y2: z.number().int().min(0).max(999),
        }).strict().refine(
          (value) => value.x1 < value.x2 && value.y1 < value.y2,
          'Protected bounding box must have positive width and height.',
        )).max(5).optional().describe('Optional regions that must not change.'),
      }),
      executionClass: 'async_effect', approval: 'never', availability: 'default',
      // The Seedream edit's hold (pinned in SQL `queue_seedream_image_edit`).
      maxCredits: SEEDREAM_EDIT_CENTS, timeoutMs: 30_000, retry: 'proven_pre_submit_only',
      operationKeys: ['edit_image'],
    }),
    register({
      name: 'resolve_no_photo_slides',
      label: 'Acting on your choice for the text-only slides',
      // ENG-917 (Andre, 30 Sep, Option D) — the description IS the contract: two of the four choices are
      // carried out here; ENG-921 — the other two (their own photo, a search again) by change_carousel_slides.
      description:
        'Act on the OPERATOR\'S answer about the text-only slides of a "no illustrations" carousel — the slides generate_full_pipeline\'s result lists under noPhotoSlides (no usable real photo passed the checks). Call it only after the operator chose; never choose for them. After the piece is made, OFFER the four choices (noPhotoSlides.ask lists them) in your reply even when the operator said not to ask questions (that was about not delaying the piece, which is done): an offer of what can be done next, not a clarifying question. It acts on the named slides only; every other slide keeps its image and copy. '
        + 'choice "artwork": those slides are repainted as artwork in the style set\'s own look (this overrides "no illustrations" for those slides only; the artwork never passes for a photo, and a named person gets no likeness) into a new render that is selected for review. Only the named slides are painted: no new photo search, and every other slide is kept as it is. It takes up to five minutes; say it is being painted, and report the result when it returns. '
        + 'choice "text_only": nothing is re-rendered; their choice is recorded. '
        + 'One answer per carousel is carried out at a time: a call made while an earlier artwork change is still running (or still being checked) is refused with a message saying so; tell the operator, and try again once it has finished. '
        + 'The other two choices are NOT this tool: the operator\'s own photo for one of those slides, and a new search for real photos, are change_carousel_slides with action "redo" on that slide (own_photo_path, or search_again).',
      inputSchema: z.object({
        // ENG-924 — a uuid, checked before the call runs. A free string let the model send
        // "CAROUSEL_FORMAT", which failed as a database error inside the effect and left it claimed.
        content_output_id: workflowUuid('The carousel content output ID: generate_full_pipeline\'s contentOutputId, or the id list_content_feed shows. Never a format name.'),
        // ENG-917 (staging) — optional: the model lost the id between turns and sent the nil UUID.
        variant_id: workflowUuid('The render the answer is for: pass noPhotoSlides.variantId when you have it. Only if it is no longer in context, leave it out and the piece\'s selected render is used. Never invent one.').optional(),
        slides: z.array(z.number().int().min(1).max(20)).min(1).max(20).describe(
          'The one-based slide numbers the operator chose for — only slides listed in noPhotoSlides.slides.',
        ),
        choice: z.enum(NO_PHOTO_SLIDE_CHOICES).describe(
          '"artwork" (paint those slides as artwork in the set\'s look) or "text_only" (keep them text-only) — the operator\'s answer.',
        ),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      // The tool call's limit (five minutes, as the description says); the effect's lease is the
      // carousel render lease (executor), which the repaint's painter window sits well inside.
      maxCredits: 1, timeoutMs: 300_000, retry: 'proven_pre_submit_only',
      operationKeys: ['resolve'],
    }),
    register({
      name: 'change_carousel_slides',
      label: 'Changing the carousel\'s slides',
      // ENG-976 + ENG-453 — the description IS the routing: "add a slide" on an EXISTING carousel made a
      // separate one-slide piece through generate_full_pipeline (1 Oct call), because nothing else could.
      description:
        'Add slides to an EXISTING carousel, or redo some of its slides, as a new version of the SAME piece. Only the added or redone slides are painted, in the deck\'s own style (its style set, with its cover as the anchor); every other slide stays exactly as it was. Use it whenever the operator asks to add, append or insert a slide ("add one more slide at the end saying …", "add a closing slide") or to redo, regenerate or re-render one slide ("redo slide 2", "slide 3 again with a different picture") of a carousel already made — NEVER generate_full_pipeline for that: it would make a separate piece. '
        + 'One change per call: wait for its result before the next (a second call on the same carousel while one is painting is refused). '
        + 'action "add": pass new_slides (each a headline and a body, in the deck\'s language; at most 3) and the operator\'s own message VERBATIM in operator_words. When they dictated the words, use their words (as far as the deck\'s slides hold: a slide that is too long is sent back with the word count to keep to); a figure must come from the piece\'s sources or their message. When the deck was made from their copy "exactly as written", the headline and body must be copied from operator_words unchanged. The slides go at the end (before the brand end card or closing call-to-action slide, if the deck has one) unless they named a place: then pass insert_after (the slide number they go after). '
        + 'action "redo": pass slides (the one-based numbers, at most 3); the slide is painted again with the same words, and by default its earlier photo is not reused (different_picture false only when they want the same picture kept). '
        // ENG-1500 — "change slide 3's headline" came back with the old words (a redo kept them), or went to
        // edit_carousel_image, which asked four times where the headline sits (staging, 20 Oct).
        + 'NEW WORDS FOR A SLIDE ("change slide 3\'s headline to …", "make the body say …", "fix the wording on slide 2") is action "redo" on that ONE slide with new_copy: only the fields that change (headline, body or both), in the operator\'s words where they dictated them, and their message VERBATIM in operator_words. The slide keeps its layout and its picture (unless they also asked for a different picture: different_picture true); every other slide stays exactly as it was. With new_copy pass no photo argument (no own_photo_path, search_again or photo_subject) unless the operator asked for a new photo as well. Never use edit_carousel_image for words, and never ask where the words sit on the slide. '
        + 'For a change to PART of a slide\'s picture (move, remove or recolour one thing in it), use edit_carousel_image instead. '
        // ENG-921 — the operator's own photo, and a search again, for a slide of a carousel already made.
        + 'A PHOTO FOR A SLIDE of a carousel already made is action "redo" on that slide: (a) the operator attached or linked their own photo for it ("use this photo on slide 2"): pass own_photo_path (its attachment-manifest path, exactly as listed; a linked photo goes through read_image_url first) and that ONE slide; it is placed as they gave it (never redrawn), the slide is marked for review, and only its type and size are checked (too small or not a photo is refused with the reason); (b) they want a real photo found for it ("search again for slide 3", "find a real photo for slide 1", "add a portrait of X on slide 1", "add photos to those slides"): pass search_again true, and photo_subject when they named what it should show (in their words, e.g. "MrBeast portrait"). If the deck was made illustrations-only / no real photos, this later ask still wins — call this tool, do not refuse, and do not ask them to confirm twice. A search again looks wider than the first search and leaves out the photos it recorded turning down; a photo must still pass the checks (a person the slide does not name may be refused); when still no photo passes, the result status is no_photo_found, nothing was changed, and its note says why: tell them plainly, and offer to use their own photo instead. When they asked for a REAL photo, also pass real_photo_only true: a search that finds none then paints nothing in its place (even on a deck that allows pictures), and you must not offer artwork instead unless they ask. Never tell them to upload a photo themselves before searching again when they asked for a search. '
        + 'It takes up to five minutes: say it is being painted, then report the result. A refusal says why and nothing was spent; pass its reason on. It works on painted carousels; a real-photos (layered) carousel is refused with a message saying so.',
      inputSchema: z.object({
        content_output_id: workflowUuid('The carousel content output ID: generate_full_pipeline\'s contentOutputId, or the id list_content_feed shows.'),
        action: z.enum(CAROUSEL_SLIDE_CHANGE_ACTIONS).describe('"add" (new slides into the deck) or "redo" (paint named slides again).'),
        variant_id: workflowUuid('The render to change. Leave it out to use the piece\'s selected render. Never invent one.').optional(),
        new_slides: z.array(z.object({
          headline: z.string().max(300).describe('The new slide\'s headline (may be empty when the operator gave only body text).'),
          body: z.string().max(2_000).describe('The new slide\'s body text.'),
        })).min(1).max(MAX_CHANGED_SLIDES).optional().describe('action "add" only: the new slides, in order.'),
        insert_after: z.number().int().min(1).max(20).optional().describe('action "add" only, and ONLY when the operator named the place ("after slide 3"): the slide number the new slides go after. Leave it out for "at the end" or when no place was named; a place their words do not name is ignored.'),
        operator_words: z.string().max(8_000).optional().describe('action "add": the operator\'s message asking for the slide, VERBATIM (never summarised).'),
        slides: z.array(z.number().int().min(1).max(20)).min(1).max(MAX_CHANGED_SLIDES).optional().describe('action "redo" only: the one-based slide numbers to paint again.'),
        different_picture: z.boolean().optional().describe('action "redo" only: false keeps the slide\'s earlier photo available; default true (a different picture).'),
        new_copy: z.object({
          headline: z.string().max(300).optional().describe('The slide\'s new headline. Leave it out to keep the headline as it is.'),
          body: z.string().max(2_000).optional().describe('The slide\'s new body text. Leave it out (or empty) to keep the body as it is.'),
        }).optional().describe('action "redo" on ONE slide only (ENG-1500): the slide\'s new words. Only the fields given change; with it the slide keeps its picture unless different_picture is true.'),
        // ENG-921 — optional widenings: every recorded call still validates.
        // Staging 2 Oct — named `photo`, the model filled it with what the photo should show: it is a PATH.
        own_photo_path: z.string().trim().min(1).max(4_000).optional().describe('action "redo" on ONE slide only, and only when the operator ATTACHED (or linked) their own photo: its attachment-manifest path, exactly as listed. It goes on the slide as they gave it. Never a description of a photo (that is photo_subject), and never with search_again.'),
        search_again: z.boolean().optional().describe('action "redo" only: true when the operator asks to search again for (or find) a real photo for those slides.'),
        real_photo_only: z.boolean().optional().describe('action "redo" only (ENG-2447): true when the operator asked for a REAL, authentic, archival or actual photo (not a picture, not AI). Implies search_again. If no real photo passes, nothing is painted in its place: the result is no_photo_found and nothing changed. Never with own_photo_path or paint_artwork.'),
        photo_subject: z.string().trim().min(1).max(1_000).optional().describe('action "redo" with search_again: what the photo should show, in the operator\'s words ("MrBeast portrait"). Leave it out when they named nothing.'),
        paint_artwork: z.boolean().optional().describe('action "redo" only (ENG-1237): true ONLY after the operator agreed to have those slides painted as artwork in the deck\'s own style, when a search for a real photo found none on a deck of real photos only (the result says so). No photo is searched. Never with own_photo_path, search_again or photo_subject.'),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      // An operator's request in chat: an unattended run has nobody asking for a slide.
      headless: 'forbidden',
      // The tool call's limit (five minutes, as the description says); the effect's lease is the
      // carousel render lease (executor), which the paint sits inside.
      maxCredits: 1, timeoutMs: 300_000, retry: 'proven_pre_submit_only',
      operationKeys: ['change'],
    }),
    register({
      name: 'decompose_carousel_image',
      label: 'Splitting the carousel image into layers',
      description:
        'Queue Seedream 5.0 Pro layer decomposition for one completed carousel slide. The result is a private base image plus up to 16 transparent PNG layers that preserve stacking order and placement. This is asynchronous: report the returned status truthfully and never say the layers are ready when the tool says queued, processing, persisting, or persistence_incomplete. Use prompt only to name the elements that should be separated; omit it to let Seedream identify the main elements.',
      inputSchema: z.object({
        content_output_id: id('The carousel content output ID'),
        variant_id: workflowUuid('The completed carousel render variant containing the source slide'),
        slide_number: z.number().int().min(1).max(20).describe('One-based slide number to decompose'),
        prompt: z.string().trim().max(4_000).optional().describe(
          'Optional decomposition instruction naming the elements to separate. Omit for automatic main-element detection.',
        ),
        size: z.enum(['auto', '1K', '1.5K', '2K']).optional().describe(
          'Output resolution. Omit for auto, which follows the source dimensions within provider limits.',
        ),
      }),
      executionClass: 'async_effect', approval: 'never', availability: 'default',
      // The layer split's hold (pinned in SQL `reserve_image_layer_credits`).
      maxCredits: SEEDREAM_LAYER_RESERVE_CENTS, timeoutMs: 30_000, retry: 'proven_pre_submit_only',
      operationKeys: ['queue_decomposition'],
    }),
    register({
      name: 'get_carousel_layer_decompositions',
      label: 'Checking saved carousel layers',
      description:
        'Read the latest Seedream layer-decomposition attempts for one carousel slide. Use this after decompose_carousel_image when the operator asks whether layers are ready, or to inspect previous attempts. It returns safe status, prompt, size, asset count, and credit status only. A provider_unknown result needs human reconciliation and must never be retried automatically.',
      inputSchema: z.object({
        content_output_id: id('The carousel content output ID'),
        variant_id: workflowUuid('The carousel render variant containing the source slide'),
        slide_number: z.number().int().min(1).max(20).describe('One-based slide number'),
        decomposition_id: workflowUuid('Optional specific decomposition attempt to read').optional(),
      }),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'get_workspace_status',
      label: 'Checking status',
      description: 'Get current production status for this client workspace — counts of content by status, recent activity.',
      inputSchema: z.object({}),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'get_writer_inputs',
      label: 'Checking what I read',
      // ENG-404 U8 (R29) — the agent's half of the writer-inputs panel. It answers the one question
      // operators could not get a straight answer to, and which the agent used to answer from
      // imagination because it had no data at all: "did my edit reach you?"
      //
      // Description written to be USED, not admired: the model needs to know this is the same data
      // the operator is looking at, so its answer and their screen cannot disagree.
      description:
        'What this client\'s writer is actually reading right now: every standing input (House Lens, '
        + 'editorial guideline, language settings, custom instructions, desk habits, learned rules), '
        + 'each with its version, when it was saved, and whether it is LIVE, saved-but-not-reaching-'
        + 'the-writer, or REBUILDING (the rules are mid-rebuild after a voice edit, or were built '
        + 'from an earlier version of the voice — do not tell the operator an edit is live when a '
        + 'rebuild is still catching up). This is the exact data the operator sees in their own "What the writer reads" '
        + 'panel, so your answer and their screen cannot disagree. Call it whenever the operator asks '
        + 'what you are reading, whether an edit reached you, why a piece came out a certain way, or '
        + 'why their change seems to have done nothing. Takes no arguments.',
      inputSchema: z.object({}),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 60_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'search_knowledge',
      label: 'Checking what the client knows',
      description:
        "Search this client's knowledge shelf — their own files, notes, ideas and past posts — by keyword, and get "
        + 'the matching passages word for word with where each came from. Free and fast. Use it when a brainstorm, '
        + 'an explainer or a script needs what the client knows beyond the knowledge brief in your context: how they '
        + 'explain something, their method, a term, what they have already said. Put what you find in the brief '
        + 'you give the writer. It is BACKGROUND, never a source: never cite it, and never state a number, date or '
        + 'name from it as fact unless it is one of the Confirmed facts.',
      inputSchema: z.object({
        query: z.string().min(1).max(300).describe('The words to look for, e.g. "repairs warranty" or "LAMP method".'),
      }),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'review_content',
      label: 'Updating review',
      description:
        'Approve or reject a content output. Use after reviewing content in the feed. action is "approve" or "reject"; when it is "reject" you MUST also pass reason. You can never approve a piece of the client\'s own copy whose claims are flagged (own_copy_unsupported): only a person approves it, in the workspace.',
      // ENG-343 — "(required when rejecting)" lived only in prose, where nothing enforced it. The
      // if/then puts it in the serialized schema, so a reject with no reason is told which field is
      // missing. Wire-side only: no `superRefine`, so the executor decodes in-flight commands
      // exactly as before. All 5 recorded `review_content` calls are rejects carrying a reason, so
      // this tightening rejects nothing the tool has ever been sent.
      inputSchema: z.object({
        content_output_id: id('The content output ID to review'),
        action: z.enum(['approve', 'reject']).describe('Whether to approve or reject. "reject" requires reason.'),
        reason: z.string().trim().max(2_000).optional().describe('Why the piece was rejected. REQUIRED when action is "reject"; omit it when approving.'),
      }).meta({
        if: { properties: { action: { const: 'reject' } }, required: ['action'] },
        then: { required: ['reason'] },
      }),
      executionClass: 'local_cas', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'none', operationKeys: ['review_status'],
    }),
    register({
      name: 'list_content_feed',
      label: 'Reading the content feed',
      description: 'List content items in this workspace with optional filters. Shows titles, formats, scores, and review status. The feed is WORKSPACE-WIDE — it includes items from other chats and from automations. Each row carries fromThisConversation: only a row where it is true was produced by THIS conversation, and only such a row may be described to the operator as something you just made. '
        + `Each row also carries caption (the post caption as saved, up to ${PIECE_CAPTION_MAX_CHARS} characters; captionTruncated: true when it was longer; absent for a written piece) and sources (each cited source's name and url, as stored on the piece). Use them to answer what a piece's caption says or which sources it used — including a piece made in an earlier message. A row with no sources key was left out for size: call again with a smaller limit.`,
      inputSchema: z.object({
        status: z.enum(['all', 'draft', 'pending_review', 'approved', 'rejected', 'published']).optional()
          .describe('Filter by review status. Default: all.'),
        format: z.enum(['all', 'carousel', 'graphic', 'video', 'text', 'audio']).optional()
          .describe('Filter by content format. Default: all.'),
        limit: z.number().int().min(1).max(10).optional().describe('Max items to return (1-10). Default: 10.'),
        this_chat_only: z.boolean().optional()
          .describe('true lists only the pieces made in THIS conversation, newest first, however old. Use it to find a piece the operator names that was made earlier in this chat. Default: false (the whole workspace, newest first).'),
      }),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'publish_content',
      label: 'Publishing',
      description:
        'Publish approved content to social media platforms. platforms is a non-empty array drawn from exactly these values: "youtube", "tiktok", "facebook", "instagram", "linkedin", "x".',
      inputSchema: z.object({
        content_output_id: id('The content output ID to publish'),
        platforms: z.array(z.enum(['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x']))
          .min(1).max(6).describe('Platforms to publish to'),
      }),
      executionClass: 'external_effect', approval: 'publish_exact_action', availability: 'gated',
      headless: 'forbidden',
      maxCredits: 0, timeoutMs: 300_000, retry: 'observe_existing',
      operationKeys: ['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'],
    }),
    register({
      name: 'get_video_assembly',
      label: 'Loading the video breakdown',
      description: 'Get the scene breakdown for a video content output. Returns stable scene IDs and the assembly version required by reorder_video_scenes.',
      inputSchema: z.object({ content_output_id: id('The video content output ID') }),
      executionClass: 'read', approval: 'never', availability: 'default',
      // ENG-1217 — scene videos (agent video, retired Story Studio) are no longer made: not offered.
      catalogStatus: 'hidden',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'reorder_video_scenes',
      label: 'Reordering scenes',
      version: 2,
      description: 'Reorder all scenes in a video using the stable scene IDs and assembly version returned by get_video_assembly.',
      inputSchema: z.object({
        assemblyId: workflowUuid('The assembly/content output ID returned by get_video_assembly'),
        expectedVersion: z.number().int().min(1).describe('The current assembly version returned by get_video_assembly'),
        orderedSceneIds: z.array(workflowUuid()).min(1).max(100)
          .refine((values) => new Set(values).size === values.length, 'orderedSceneIds must contain unique scene IDs')
          .describe('Every scene ID exactly once, in the desired order'),
      }),
      executionClass: 'local_cas', approval: 'never', availability: 'default',
      catalogStatus: 'hidden', // ENG-1217 — see get_video_assembly.
      maxCredits: 0, timeoutMs: 30_000, retry: 'none', operationKeys: ['reorder'],
    }),
    register({
      name: 'render_video',
      label: 'Rendering the video',
      description: 'Trigger a re-render of a video with the current scene order. Returns immediately — rendering happens in the background.',
      inputSchema: z.object({ content_output_id: id('The video content output ID to re-render') }),
      executionClass: 'async_effect', approval: 'never', availability: 'default',
      catalogStatus: 'hidden', // ENG-1217 — see get_video_assembly.
      maxCredits: 0, timeoutMs: 300_000, retry: 'observe_existing',
      operationKeys: ['submit_render', 'observe_render'],
    }),
    register({
      name: 'generate_video',
      label: 'Making the video',
      description:
        'Make a scene-based video for this client from chat. Routes short requests to a single scene and longer requests to a reviewable multi-scene storyboard. Defaults to 9:16 vertical unless overridden. Returns immediately; poll generation status separately.',
      inputSchema: z.object({
        prompt: z.string().trim().min(1).max(8_000).describe('What the video is about — the subject/content. Required.'),
        article_id: id('Optional backing research article ID for source citations').optional(),
        script: z.string().max(20_000).optional().describe('Optional spoken script/narration.'),
        length_seconds: z.number().positive().max(600).optional().describe('Optional desired length in seconds.'),
        format: z.enum(['auto', 'scene']).optional().describe('Optional scene-format override.'),
        aspect_ratio: z.enum(['9:16', '16:9', '1:1']).optional().describe('Optional aspect-ratio override.'),
        // ENG-404 U3 — the same optional language argument generate_full_pipeline takes, and the
        // same rule: a chat-origin video is ENGLISH by default like every other chat piece (KD2 /
        // KTD2), NOT the client's main language. One rule for all piece types.
        language: contentLanguageArg.optional(),
      }),
      executionClass: 'async_effect', approval: 'never', availability: 'default',
      // ENG-1217 — agent AI video was dropped on 10 Oct 2026 (it failed at submit for every request,
      // ENG-1145, and nothing stitched since 7 Aug, ENG-490). RETIRED, not deleted: it stays registered
      // so old conversations, ledger rows and approvals still resolve their tool name, but it is never
      // offered to the model and the executor refuses it (`assertToolEnabled`).
      catalogStatus: 'retired',
      maxCredits: AGENT_VIDEO_MAX_CREDITS,
      timeoutMs: 300_000, retry: 'observe_existing',
      operationKeys: ['route', 'submit_generation', 'observe_generation'],
    }),
    register({
      name: 'resolve_partial_video',
      label: 'Resolving the partial video',
      description:
        'Resolve a partially rendered multi-scene video. retry_failed re-renders only failed scenes. accept_partial irreversibly stitches completed scenes and drops failed scenes. Only call after the human explicitly chooses the action.',
      inputSchema: z.object({
        content_output_id: id('The partial video content output ID'),
        action: z.enum(['retry_failed', 'accept_partial']).describe('The exact partial-video resolution action'),
        confirm: z.literal(true).describe('Must be true only after the human explicitly chose this action.'),
      }),
      executionClass: 'async_effect', approval: 'accept_partial', availability: 'default',
      catalogStatus: 'retired', // ENG-1217 — part of the dropped agent AI video; see generate_video.
      maxCredits: AGENT_VIDEO_MAX_CREDITS,
      timeoutMs: 300_000, retry: 'observe_existing',
      operationKeys: ['retry_failed_scenes', 'accept_partial_stitch'],
    }),
    register({
      name: 'reframe_as_opinion',
      label: 'Reframing as opinion',
      headless: 'forbidden',
      description:
        'After research returned a genuine no-survivors result for a request for REPORTED FACT, ask the attended operator whether to reframe the piece as clearly labelled opinion with no sources. Call only with confirm=true after explicit consent; its result says how to make the piece. Not needed when the operator already asked for a storytelling / opinion / own-experience carousel from their own copy, or to use only their own copy or figures — call generate_full_pipeline with operator_copy directly.',
      inputSchema: z.object({
        confirm: z.literal(true).describe('True only after the operator explicitly chose an opinion reframe.'),
      }),
      executionClass: 'control', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 10_000, retry: 'none', operationKeys: [],
    }),
    register({
      name: 'read_image_url',
      label: 'Reading the image',
      description:
        'Read and describe a public image URL, re-hosting it into this workspace so it can be reused as a visual reference. An Instagram post link is resolved to its image; an Instagram CAROUSEL returns every slide in order (on-screen text verbatim, a description each, the narrative across slides, and the style to copy). When the operator gave that post or carousel as the LOOK to copy ("in the style of <link>"), the result also has style_set_id: pass it as style_example_set_id on generate_full_pipeline instead of reference_images. 1 credit either way. A Threads (threads.com) post link is resolved to its photos the same way (ENG-774), and so is a Facebook post link (facebook.com/<page>/posts/… or /share/p/…): its caption plus every photo, 1 credit (ENG-773).',
      inputSchema: z.object({
        url: workflowHttpUrl('The public http(s) image URL').max(2_048),
        question: z.string().trim().max(500).optional().describe('Optional focus for the visual analysis.'),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      maxCredits: READ_IMAGE_URL_CREDIT_COST, timeoutMs: 180_000,
      retry: 'proven_pre_submit_only', operationKeys: ['analyze_image'],
    }),
    register({
      name: 'read_social_post',
      label: 'Reading the post',
      // ENG-775 — "what does this tweet say?" went to read_image_url ("a web page, not an image"),
      // and the model then told the operator X links could not be read at all, while research had
      // been reading tweets as sources for weeks. This is the free, article-free read for the plain
      // question; the description says where the SOURCE path is, so neither is mistaken for the other.
      description:
        'Read ONE social post back as context: the post\'s text, author, date and the links it points at — and, for an X thread, the author\'s own follow-up tweets in order (numbered 1/, 2/ …; other people\'s replies never). This is BEST-EFFORT: the follow-ups come from a bounded conversation lookup that can fail, so a thread can come back as its first tweet alone — then say so and never claim there was no thread. FREE — no credits, no article. '
        + 'Takes an X (x.com / twitter.com) post link (an x.com/<user>/status/<id> URL) or a Threads post link (threads.com/@user/post/<code>). Use it when the operator wants a post READ, quoted, summarised or explained — "what does this tweet say?" — and for nothing more. '
        + 'What it returns is context for THIS CONVERSATION and is never a citable source. TO MAKE CONTENT *ABOUT* A POST, call research_topic with the same URL in `source_urls`: research reads the post as a source, follows its link, and returns the article_id generation needs. '
        + 'Also takes a Threads (threads.com) post link: text, author and its photo URLs (describe the photos with read_image_url on the same URL). '
        + 'Never send an X link to read_image_url (it is a page, not an image). Instagram and Facebook photo posts go to read_image_url (caption + photos). Instagram and Facebook videos go to watch_video. Accounts go to read_social_account. An X post that HAS A VIDEO the operator wants watched ("watch this", what is said or shown in it) goes to watch_video with the same link; this tool reads only the post\'s words.',
      inputSchema: z.object({
        url: workflowHttpUrl('The public link to ONE post — an x.com or twitter.com status URL').max(2_048),
      }),
      executionClass: 'read', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'read_attachment',
      label: 'Reading the attachment',
      description:
        'Look at an image the operator attached in THIS chat and describe it, including reading any '
        + 'text in it. Pass the exact path from the attachment manifest. Use this when they ask what '
        + 'an image shows, says, or contains. To STYLE a generation on the image instead, do NOT call '
        + 'this — forward the path as reference_images to generate_full_pipeline. What you read here '
        + 'is context for the conversation, NEVER a citable source: it is not a fetched page, so it can '
        + 'never appear in a piece’s sources. '
        // ENG-978 — the limits are stated here as well as enforced, so the model can say them.
        + 'Also READS a PDF or Word (.docx) report the operator attached (an agent-chat-documents path): free, '
        + `returns its text page by page in \`document.sections\` — the first ${CHAT_DOCUMENT_MAX_PAGES} pages at most and up to `
        + `${CHAT_DOCUMENT_TEXT_LIMIT_LABEL}; \`document.truncated\` says when it stopped short. A report is the `
        + 'operator’s own material: to make a CAROUSEL from it, pass the passage VERBATIM as operator_copy to '
        + 'generate_full_pipeline (no research_topic unless they ask); operator_copy is carousel-only, so for any other '
        + 'format ask the operator whether to make a carousel or to research the topic. Never list a report as a source.',
      inputSchema: z.object({
        path: z.string().trim().min(1).max(4_000).describe(
          'The exact own-storage path from the attachment manifest, e.g. '
          + 'agent-chat-attachments/{workspaceId}/{uuid}.png or agent-chat-documents/{workspaceId}/{uuid}.pdf. '
          + 'A brand-kit asset path works too.',
        ),
        question: z.string().trim().max(500).optional()
          .describe('Optional focus for the read, in the operator’s own words.'),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      maxCredits: READ_ATTACHMENT_CREDIT_COST, timeoutMs: 180_000,
      retry: 'proven_pre_submit_only', operationKeys: ['analyze_attachment'],
    }),
    register({
      name: 'watch_video',
      // ENG-83 widened the input from YouTube-only to three platforms; ENG-566 added `path` and made
      // `url` optional; ENG-773 added Facebook; ENG-1932 added `brand_check` (version 5); ENG-1924
      // added X; ENG-1953 added `confirm_cents` (version 7). Bumped each time so an effect recorded
      // under an older shape is never replayed against this one.
      version: 7,
      label: 'Watching the video',
      description:
        'Watch a video and return an ephemeral transcript plus a breakdown — hook, pacing, on-screen text style, composition, SOUND (music, sound effects, voice delivery, silence; a silent video says "(no audio)") and TONE (mood and sentiment, and where it shifts) — with the platform caption and author when known. Pass `url` for a public video — a YouTube link, a TikTok video link, an Instagram reel/video post link, a Facebook reel/video link (facebook.com/reel/…, /<page>/videos/…, /watch?v=…), or an X (x.com / twitter.com) post link whose post has a video — or `path` for a video the operator ATTACHED in this chat (copy it exactly from the attachment manifest). If both are passed, a real attached path wins; a dummy path is ignored and the public url is used. Priced as below; a result that is only the caption or captions (`partial_reason: not_watched`, the video itself was not watched) keeps '
        + `${centsWords(WATCH_VIDEO_NOT_WATCHED_CENTS)} and refunds the rest. `
        + 'Not for profiles, hashtags or photo posts; an X post with no video is refused free (read it with read_social_post); an attached IMAGE goes to read_attachment instead. '
        // ENG-1953 (Andre, 14 Nov) — a long YouTube video is quoted before it is charged.
        + `PRICE: ${centsWords(WATCH_VIDEO_CENTS)}, except YouTube over ${WATCH_BASE_MINUTES} minutes: ${WATCH_PRICE_RULE} `
        + `(30 min = ${centsWords(watchVideoCents(30 * 60))}, 76 min = ${centsWords(watchVideoCents(76 * 60))}). `
        + 'Such a video is NOT watched on the first call: it returns the price and charges nothing. Tell the operator that price and ask; only when they say yes, call again with the same url and `confirm_cents` set to the quoted number. Never pass confirm_cents without the operator\'s yes. '
        // ENG-778 — the ceilings and the cut-off flag, stated where the model reads them. A video the
        // tool cannot take is refused by name before any charge; a result it could only half write
        // says so in `partial`, and the model must repeat that rather than invent the ending.
        + 'LIMITS: YouTube up to about 2½ hours; TikTok, Instagram, Facebook, X and attached videos up to 15 minutes — longer is refused by name, nothing is charged. The transcript is capped at about 1,000 words: for anything over ~8 minutes of speech it comes back as timestamped condensed passages covering the whole video (`transcript_mode: condensed`) rather than verbatim. If `partial_reason` is `not_watched`, nothing was watched: say that, and never describe the video. Any other `partial: true` means the answer was cut off and the transcript covers only the opening of the video: say so to the operator and NEVER describe or guess at what comes after it. '
        // ENG-577 — the dead end this sentence used to be. It said only what a watch is NOT, so a
        // model asked to "watch this reel and make a carousel about it" read the whole job as
        // impossible, called generate_full_pipeline with no article, and retried the refusal three
        // times before telling the operator a backend was down. ENG-568 had already built the route
        // out; nothing the model reads named it. Name it here, at the tool the model reaches first.
        + 'What it returns is context for THIS CONVERSATION and is never a citable source, so a watch '
        + 'alone cannot back generated content. TO MAKE CONTENT *ABOUT* A VIDEO THE OPERATOR PASTED — '
        + 'a carousel, a post, a script describing it — call research_topic with that same video URL in '
        + '`source_urls`: research reads the video as a citable source and returns the article_id that '
        + 'generate_full_pipeline requires. Never call generate_full_pipeline straight off a watch '
        + 'result; it has no article and will refuse. Note that research watches the video again at the '
        + 'same price (a long YouTube video at its length price, charged in that call with no separate yes), so when the operator wants BOTH an analysis and a piece of content, one '
        + 'research_topic call can serve both — you do not have to watch it here first. '
        // ENG-1932 — the brand guide is too long for `focus`; this loads the workspace's own.
        + 'BRAND CHECK: when the operator asks whether a video fits their brand ("check it against our brand", "is this on brand?"), pass brand_check: true. The breakdown then ends in a **Brand fit:** part (what matches, what clashes, what to change) judged against this workspace\'s saved brand guidelines; repeat its points rather than adding your own. If it says no guidelines are set, tell the operator that and do not judge the brand yourself.',
      // Two optional inputs rather than a union: the SDK's AJV rejects top-level composition.
      // Neither is refused. A real attached path wins over a dummy url (ENG-1119).
      // A path that is not an attached video is dropped so the public url is watched.
      inputSchema: z.object({
        url: workflowHttpUrl('The public YouTube, TikTok, Instagram, Facebook or X video URL').max(2_048).optional(),
        path: z.string().trim().min(1).max(4_000).optional()
          .describe('The exact workspace path of a video the operator attached in this chat.'),
        focus: z.string().trim().max(500).optional().describe('Optional analysis focus.'),
        brand_check: z.boolean().optional()
          .describe('true ONLY when the operator asked to check the video against their brand. Adds a Brand fit part judged against this workspace\'s saved brand guidelines. Leave it out otherwise.'),
        confirm_cents: z.number().int().min(0).max(100_000).optional()
          .describe('ENG-1953: the price a previous call quoted for a long YouTube video, in cents, passed back ONLY after the operator said yes to it. Leave it out otherwise.'),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      // ENG-83/565 put an Apify run (up to 100s), a bounded download (up to 90s) and an ffmpeg
      // shrink (up to 120s) IN FRONT of a Gemini call that alone budgets 200s. The old 210s was
      // sized for the YouTube-only path, where the model call was the whole job. Left at 210s a
      // TikTok watch aborts mid-flight AFTER the 3 credits are deducted, and the abort kills the
      // very catch block that refunds them — the stranded-charge shape this repo has been bitten
      // by before. 300s is the executor's own ceiling (`effects/client.ts`).
      // ENG-1927 — the watch's own clock (`WATCH_DEADLINE_MS`) is sized under this and the lease.
      maxCredits: WATCH_VIDEO_MAX_CREDIT_COST, timeoutMs: WATCH_VIDEO_TOOL_TIMEOUT_MS,
      retry: 'proven_pre_submit_only', operationKeys: ['analyze_video'],
    }),
    register({
      name: 'find_video_stills',
      // ENG-1936 — `person` added (2); TikTok, Instagram, Facebook and X links (3). ENG-1941 — an attached
      // video (`path`) and a part by `topic` (4). A recorded effect of an older shape is never replayed.
      version: 4,
      label: 'Finding stills in the video',
      description:
        `Take up to ${MAX_CHAT_VIDEO_STILLS} crisp still frames from a YouTube, TikTok, Instagram, Facebook or X video the operator PASTED in this message, or a video they ATTACHED in this chat, each of a different camera shot where the video has them (a close-up, a wide shot, the other speaker…), and show them to the operator as a gallery under your reply. Use it when the operator asks for stills, frames, screenshots or pictures FROM a video ("give me stills from this video", "6 stills from 12:00 to 15:00", "stills from the part where he talks about his children"). Pass the pasted link as url, or an attached video's exact path from the attachment manifest as path. A range in seconds (start_seconds, end_seconds) when they name one — "12:00–15:00" is 720 to 900. When they name the part by what is said instead of by times, pass topic (their words: "his children and wealth") and no times: the part is found from what is said. No range and no topic means the whole video. `
        + `About 90¢ of the weekly allowance for ${MAX_CHAT_VIDEO_STILLS} (about $1.50 when the part is found by topic); any still that could not be taken is refunded, and everything when the part about the topic is not found. One call per message. It takes up to about four minutes. `
        + 'What it returns is a count: you do NOT see the stills, so never describe what they show — say how many are in the gallery. Not for watching or summarising a video (watch_video), and not for making a carousel or reel from one (research_topic with the link in source_urls, or make_reel).',
      inputSchema: z.object({
        url: workflowHttpUrl('The YouTube, TikTok, Instagram, Facebook or X video link the operator pasted').max(2_048).optional(),
        path: z.string().trim().min(1).max(4_000).optional().describe('The exact workspace path of a video the operator attached in this chat (from the attachment manifest). Omit for a pasted link.'),
        topic: z.string().trim().max(200).optional().describe('When the operator names the part by what is said ("the part where he talks about his children"), those words. Never with start_seconds/end_seconds.'),
        start_seconds: z.number().int().min(0).max(24 * 3600).optional().describe('Where the range starts, in seconds (12:00 = 720). Omit for the start of the video.'),
        end_seconds: z.number().int().min(1).max(24 * 3600).optional().describe('Where the range ends, in seconds. Omit for the end of the video.'),
        count: z.number().int().min(1).max(MAX_CHAT_VIDEO_STILLS).optional().describe(`How many stills, at most ${MAX_CHAT_VIDEO_STILLS} (the default).`),
        person: z.string().trim().max(80).optional().describe('When the operator asks for stills OF someone ("stills of Kenn Ricci"), that person\'s name, as they wrote it: their camera shots come first.'),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      catalogStatus: videoStillsEnabled() ? 'active' : 'hidden',
      // The shot map (≤30 s) and up to 6 sections, four at a time, inside a 240 s deadline; 300 s is
      // the executor's ceiling (`effects/client.ts`), and the lease is 330 s (`executor.ts`).
      maxCredits: FIND_VIDEO_STILLS_TOPIC_CREDIT_COST, timeoutMs: 300_000,
      retry: 'proven_pre_submit_only', operationKeys: ['extract_stills'],
    }),
    register({
      name: 'make_reel',
      label: 'Making the reel',
      description: styledVideoEnabled() ? STYLED_MAKE_REEL_DESCRIPTION :
        'Make a short Instagram REEL from a real social video about a story: "make me a reel about this news", '
        + '"turn this into a reel", or a pasted Instagram/TikTok/X video link. It searches X, YouTube and TikTok for recent '
        + 'videos of the story (or uses the link given), watches the best clips for brand fit and clean footage, '
        + 'and makes the reel in the brand\'s reel style (or a style the operator names), crediting the original '
        + 'creator in the caption. Returns at once — the reel is made in the background (about 3–6 minutes) and '
        + 'appears in this chat as a piece to open, watch and approve. Only a person can approve a video: never '
        + 'call review_content to approve it. Charged once to the client\'s usage (one reel; a roundup per story), refunded if no reel can be made. '
        + 'There is no AI-generated video: use make_reel whenever the operator wants a video or reel of real '
        + 'footage of a news story. Instagram has no topic search: it also looks through the client\'s watched Instagram '
        + 'accounts, and for any other Instagram video ask for its link. '
        + 'If no usable clip is found, use make_slideshow (it says how). If the operator names SEVERAL stories, first ask '
        + 'with ask_operator: "One roundup reel" or "A separate reel for each story" — never guess.',
      inputSchema: z.object({
        story: z.string().trim().max(500).optional().describe('What the reel is about, as a short news headline (e.g. "Dubai launches its 2026-27 sports events calendar"). Never instructions about the footage ("use the operator\'s video", "keep the whole clip"): the pasted link goes in post_url.'),
        post_url: workflowHttpUrl('The video link the OPERATOR pasted in their message (YouTube, Instagram, TikTok or X). The server reads their message too: a link in it is always the source, and no search runs. Never a link you found, remember or guess, and never a placeholder: with find_video, leave post_url out (staging, 15 Oct: a made-up YouTube link was sent beside find_video). A link from an EARLIER message is used only after you asked them about it (make_reel says how) — for a new story with no link, leave it out and the story is searched.').max(2_048).optional(),
        style: z.string().trim().max(80).optional().describe('ONLY a reel style the operator named in this conversation (e.g. "our breaking-news style"). Leave it out otherwise — the brand default is used.'),
        // ENG-1858 — part of a reel in another of its template's layouts, asked for in chat. The layouts and
        // the limit are `reel-layout-parts.ts`'s, written out: the registry never imports the reel library.
        layout_parts: z.array(z.object({
          from: z.number().min(0).describe('Seconds from the start of the reel.'),
          to: z.number().min(0).describe('Seconds from the start of the reel; at least 1 second after from.'),
          layout: z.enum(['full', 'framed', 'boxed', 'headline_card']).describe('full: the clip full screen. framed: framed on the page colour. boxed: boxed full width. headline_card: under a headline card.'),
        })).max(8).optional()
          .describe('ONLY when the operator asked for part of the reel in another layout ("make 0:05 to 0:10 full screen", "put the middle under a headline card"): each part with its seconds and layout. Drawn only when the brand\'s reel follows a reel template. Leave it out otherwise.'),
        stories: z.array(z.string().trim().min(1).max(300)).max(styledVideoEnabled() ? STYLED_MAX_STORIES : 4).optional()
          .describe(styledVideoEnabled()
            ? 'For a video CAROUSEL: the stories, one sentence each (one page each, up to 8). Leave out for a reel (use story) or for a brief (use brief).'
            : 'ONLY after the operator chose "One roundup reel": the 2 to 4 stories, one sentence each. They play back to back, each with its own headline card. For "A separate reel for each story", call make_reel once per story instead.'),
        ...(styledVideoEnabled() ? {
          format: z.enum(['reel', 'carousel']).optional().describe('reel (default): one vertical video about one story. carousel: an Instagram video carousel, one page per story, a clip on each page where one exists.'),
          brief: z.string().trim().max(300).optional().describe('ONLY for a vague ask that names no stories ("the top 5 tech stories this week"): the ask in the operator\'s words. The stories are picked from dated sources in the background. Use with story_count.'),
          story_count: z.number().int().min(1).max(STYLED_MAX_STORIES).optional().describe('With brief: how many stories (pages) the operator asked for.'),
          slides_from_video: z.number().int().min(2).max(8).optional().describe('ONLY for a carousel of several slides cut from ONE video (each slide a different moment of it): how many slides. Put the video link in post_url (from this message, or the link an earlier video in this chat was made from).'),
          subtitles: z.boolean().optional().describe('false ONLY when the operator asked for no subtitles. Subtitles are on by default wherever someone speaks.'),
          find_video: z.string().trim().max(300).optional().describe('ONLY when the operator asks you to FIND a particular existing video (a talk, interview, keynote, episode) with no link: who, where and what it is, in a few words (e.g. "Garry Tan talk at Y Combinator, about 2 hours"). Searched at any date and shown in the plan to confirm. Leave story out.'),
          reference_url: workflowHttpUrl('ONLY when the operator pasted a link to copy the LOOK of ("in the style of <link>", "following this reference <link>", "make it look like <link>"): that link, exactly as they pasted it in THIS message — or, when they ask again for a video that already copied a look in this chat ("try again", "same style as before"), that same earlier link (it is used only if an earlier video of this chat copied it). It is a style, never footage or a source: do not also put it in post_url. A style NAME ("the A47 News style", "my Evolving style") goes in style, never here.').max(2_048).optional(),
        } : {}),
      }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      // ENG-1182 — offered only where switched on: the price awaits Andre's written OK.
      catalogStatus: chatReelsEnabled() ? 'active' : 'hidden',
      maxCredits: styledVideoEnabled() ? Math.max(CHAT_REEL_MAX_CENTS, STYLED_VIDEO_MAX_CENTS) : CHAT_REEL_MAX_CENTS, timeoutMs: 60_000,
      retry: 'proven_pre_submit_only', operationKeys: ['start_reel'],
    }),
    register({
      name: 'make_slideshow',
      label: 'Making the slideshow',
      description:
        'Turn a carousel into a short photo slideshow VIDEO (slow pans and zooms, each slide\'s words in the brand\'s reel style), '
        + 'for a story with no usable video. Use it when make_reel / reel_status says no usable clip was found: first tell the '
        + 'operator in one plain line WHY there is no video (the reason reel_status gives), then make the story\'s carousel with '
        + 'generate_full_pipeline as usual, then call make_slideshow with that carousel\'s content_output_id. Also works on an '
        + 'approved carousel. Returns at once; the video appears in this chat in about a minute, keeps the carousel\'s sources, '
        + 'and only a person can approve it — never call review_content to approve it. No extra charge.',
      inputSchema: z.object({ content_output_id: id('The carousel to make the slideshow from') }),
      executionClass: 'external_effect', approval: 'never', availability: 'default',
      catalogStatus: chatReelsEnabled() ? 'active' : 'hidden',
      maxCredits: 0, timeoutMs: 60_000,
      retry: 'proven_pre_submit_only', operationKeys: ['start_slideshow'],
    }),
    register({
      name: 'reel_status',
      label: 'Checking the reel',
      description: 'How the reels asked for in this conversation are going: finding a clip, making the video, ready (a piece in this chat to open and approve), or failed with the reason (refunded).',
      inputSchema: z.object({}),
      executionClass: 'read', approval: 'never', availability: 'default',
      catalogStatus: chatReelsEnabled() ? 'active' : 'hidden',
      maxCredits: 0, timeoutMs: 30_000, retry: 'bounded_read', operationKeys: [],
    }),
    register({
      name: 'remember_desk_habit',
      label: 'Saving a desk habit',
      headless: 'forbidden',
      description:
        'Save a durable desk working habit for future turns in this workspace (default format, language, reply length, just-draft). Call this when the operator says remember / from now on / always / never about HOW they want to be helped. Pass their request in candidate — the server keeps or drops it; you do not write the stored line. Never use this for House Lens, brand voice, facts, URLs, or personal likes. After the result: if kept, confirm you will follow it; if dropped, say you only keep desk habits. Never claim you cannot remember between conversations. Never offer Brand Voice, Editorial Guidelines, or Topics Covered.',
      inputSchema: z.object({
        candidate: z.string().trim().min(3).max(2_000).describe(
          'The operator\'s working-habit request, in their words.',
        ),
      }),
      executionClass: 'control', approval: 'never', availability: 'default',
      maxCredits: 0, timeoutMs: 30_000, retry: 'none', operationKeys: [],
    }),
    register({
      name: 'ask_operator',
      label: 'Asking you',
      // ENG-478. HALF of the guard, and the weaker half. `forbidden` strips the tool from an
      // unattended run's definitions, but tool-policy.ts's own docblock says a model can emit a
      // call for a name it was never offered — so the executor refuses this tool again,
      // independently, when the task is unattended. Precedent: #733, nine consecutive hourly runs
      // that produced nothing because the agent needed a human and there was none.
      headless: 'forbidden',
      description:
        'Ask the operator up to three short questions and pause until they answer. Each question '
        + 'carries 2-4 distinct clickable answers; the interface always adds its own free-text '
        + 'escape, so never write an "other" or "something else" option yourself. '
        // ENG-577 — the caps were enforced and never stated. Observed TWICE in three production
        // runs: the model wrote a natural 133-character question, ajv rejected it as
        // `data/questions/0/question must NOT have more than 120 characters`, and the operator got
        // a red `AI_InvalidToolInputError` block in chat. This is the ENG-346 lesson on the tool
        // next door — ajv errors name no limit the model can act on, so a bound it is not told
        // here is one it has to discover by failing in front of a human.
        + `HARD LIMITS, enforced: a question is at most ${MAX_CLARIFYING_QUESTION_CHARS} characters `
        + `and an option at most ${MAX_CLARIFYING_OPTION_CHARS}, counting spaces. Keep the question `
        + 'to a single short line — "What angle should this take?", not a sentence explaining why '
        + 'you are asking. Put the context in your message before the call, never inside the '
        + 'question text. A question over the limit is REJECTED outright and the operator sees the '
        + 'error, so count before you send. '
        // ENG-848 — this read "ALWAYS call this once before you start … before any research", and
        // GPT-6 Sol obeyed it on every replayed chat turn, asking about a link it had not read.
        + 'Never call this as your first move on material you have not looked at: read any link or '
        + 'attachment the operator gave first, then ask only if something is still unclear AND the '
        + 'answer would materially change the piece. When the request is clear enough to act on, act '
        + 'instead of asking. At most one ask per piece of work. '
        // ENG-1004 — "act instead of asking" beat the operator's own "ask me questions first" on
        // production (piece 3799dd8d). Their ask is the exception, and the turn guard enforces it.
        + 'EXCEPTION: when the operator asked you to ask them questions first ("ask me questions '
        + 'first", "before you begin, ask me…", "interview me first"), call this before making '
        + 'anything, however clear the request looks; never write those questions in your reply instead. '
        + 'EXCEPTION: when they asked for a piece but did not name the format (article, carousel, '
        + 'LinkedIn post, graphic, or video), or they left a choice open ("I have not decided on photos", '
        + '"go with whichever is stronger", "write about whether" without saying opinion or reported, '
        + '"something short" without a length or shape), call this with that choice before making anything, even '
        + 'if you could infer one. After they answer, put their chosen words into generate_full_pipeline '
        + 'as modality, format_description, photo_policy, and instructions so the piece follows the pick. '
        + 'Ask about choices only the operator can make — angle, length, audience, destination, '
        + 'which of two readings they meant. Never ask what you can look up, and never ask them '
        + 'to confirm something you already know. One question is better than three; ask for what '
        + 'changes the output, not for completeness.',
      inputSchema: z.object({
        questions: clarifyingQuestionSetSchema.describe(
          'One to three questions, asked in order. The operator sees one at a time. '
          + `Each \`question\` is at most ${MAX_CLARIFYING_QUESTION_CHARS} characters and each `
          + `option at most ${MAX_CLARIFYING_OPTION_CHARS}; longer values are rejected, not truncated.`,
        ),
      }),
      executionClass: 'control', approval: 'never', availability: 'default',
      // Not local: a control tool runs inside a `'use step'`, and a step cannot await a durable
      // hook. The adapter routes this one to the turn's own `askOperator`, exactly as it routes an
      // approval to `requestApproval`.
      maxCredits: 0, timeoutMs: 10_000, retry: 'none', operationKeys: [],
    }),
    register({
      name: 'complete_task',
      label: 'Wrapping up',
      description: 'Signal that the current task is complete. Call this when you have finished all requested work and provided a summary.',
      inputSchema: z.object({ summary: z.string().trim().min(1).max(4_000).describe('Brief summary of what was accomplished') }),
      executionClass: 'control', approval: 'never', availability: 'always',
      maxCredits: 0, timeoutMs: 10_000, retry: 'none', operationKeys: [],
    }),
  ] as const)
}
