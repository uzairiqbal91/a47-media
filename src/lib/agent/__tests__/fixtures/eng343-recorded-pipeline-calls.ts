/**
 * ENG-343 / ENG-346 — the `generate_full_pipeline` calls production actually rejected.
 *
 * PROVENANCE. Every key set below is transcribed from the incident tickets, which are the only
 * record: `agent_messages` holds 0 rows containing `AI_InvalidToolInputError` and
 * `agent_task_events` 0 containing `InvalidToolInput`, because a schema-rejected call never reaches
 * a tool and `buildStepResult` filters it out of step telemetry. That blind spot is what the
 * `tool_input_rejected` event closes; until it ships, these tickets ARE the recorded data.
 *
 * THE PROSE IS SYNTHETIC, THE SHAPES ARE NOT. Both incidents happened in a live client workspace,
 * so the free-text values here are stand-ins of comparable length and character. What replays is
 * what validation actually sees: the key set, the value types, and the string/number distinction on
 * `target_words`. Raw production payloads stay out of the repo.
 *
 * `craftKeyRenamed` marks a fixture whose only defect was the NAME of the craft-direction field —
 * the model reached for `instructions`, then `angle_instructions`, then `angle` across the two
 * incidents. R1's claim is that once that key is `instructions`, the call validates first time.
 */

export type RecordedRejection = {
  /** Where this call is recorded. */
  readonly source: string
  /** What the model sent, with the craft-direction key renamed to `instructions` where noted. */
  readonly input: Record<string, unknown>
  /** True when renaming the invented craft key is the whole repair. */
  readonly craftKeyRenamed: boolean
  /**
   * The declared field a still-failing call must be told about by name, or null when the call is
   * expected to validate outright. An INVENTED key can never be named at the SDK boundary — ajv's
   * `errorsText()` strips `params.additionalProperty` — which is exactly why R5 records it instead.
   */
  readonly namesField: string | null
}

const COMMENTARY_DIRECTION =
  'Write this as a commentary piece that follows the money and examines the incentive structures at '
  + 'play. Open on a relatable hook about the psychology of investing other people\'s money. Break '
  + 'down how the vehicle is supposed to work versus what happened here. Use the conversational '
  + 'coffee-shop voice with personal asides and parenthetical commentary. Make the financial concepts '
  + 'accessible to a fifteen-year-old reader while keeping the analysis sophisticated. Close on the '
  + 'broader implications for accountability.'

const LESSONS_DIRECTION =
  'Conversational tone, accessible to non-technical readers. Build it around four lessons: timing a '
  + 'market shift, focusing on enterprise buyers, founder credibility, and technical differentiation.'

/** ENG-343, 2026-08-18 — two rejected calls, then a third that validated with the direction gone. */
export const ENG343_RECORDED_REJECTIONS: readonly RecordedRejection[] = Object.freeze([
  {
    source: 'ENG-343 call 1 — invented `instructions`',
    input: {
      modality: 'text',
      text_kind: 'article',
      format_description: 'Commentary article analysing the state investment story',
      target_words: '1200',
      instructions: COMMENTARY_DIRECTION,
    },
    craftKeyRenamed: false,
    namesField: null,
  },
  {
    source: 'ENG-343 call 2 — dropped `instructions` AND `text_kind` with it',
    input: {
      modality: 'text',
      format_description: 'Commentary article analysing the state investment story',
      target_words: '1200',
    },
    craftKeyRenamed: false,
    namesField: 'text_kind',
  },
])

/**
 * ENG-346, 2026-08-19, task `f2f036b4` — 11 rejected calls in one run, in five recorded shapes.
 * The run's stored `format_intent` held one line of description; the tone, the 800-word target and
 * all four named lesson angles above never reached the writer.
 */
export const ENG346_RECORDED_REJECTIONS: readonly RecordedRejection[] = Object.freeze([
  {
    source: 'ENG-346 — invented `angle_instructions`, renamed to `instructions`',
    input: {
      modality: 'text',
      text_kind: 'article',
      format_description: 'Short article on the revenue-growth story',
      target_words: '800',
      instructions: LESSONS_DIRECTION,
    },
    craftKeyRenamed: true,
    namesField: null,
  },
  {
    source: 'ENG-346 — invented `angle`, renamed to `instructions`',
    input: {
      modality: 'text',
      text_kind: 'article',
      format_description: 'Short article on the revenue-growth story',
      instructions: 'Lessons that startups can learn from the growth curve.',
    },
    craftKeyRenamed: true,
    namesField: null,
  },
  {
    source: 'ENG-346 — omitted `text_kind` (first of two)',
    input: {
      modality: 'text',
      format_description: 'Short article on the revenue-growth story',
      target_words: '800',
    },
    craftKeyRenamed: false,
    namesField: 'text_kind',
  },
  {
    source: 'ENG-346 — omitted `text_kind` (second of two)',
    input: {
      modality: 'text',
      format_description: 'Short article on the revenue-growth story',
    },
    craftKeyRenamed: false,
    namesField: 'text_kind',
  },
  {
    source: 'ENG-346 — sent `modality: "article"`, the text_kind value one field away',
    input: {
      modality: 'article',
      text_kind: 'article',
      format_description: 'Short article on the revenue-growth story',
    },
    craftKeyRenamed: false,
    namesField: 'modality',
  },
])

export const RECORDED_PIPELINE_REJECTIONS: readonly RecordedRejection[] = Object.freeze([
  ...ENG343_RECORDED_REJECTIONS,
  ...ENG346_RECORDED_REJECTIONS,
])

/**
 * Calls the v2 schema accepted BEFORE this change. R7's replay guarantee: the flat object must
 * still accept every one of them, or the widening was not a widening.
 */
export const RECORDED_PIPELINE_ACCEPTED: readonly Record<string, unknown>[] = Object.freeze([
  // The call that finally validated in the ENG-343 run — craft direction already destroyed.
  { modality: 'text', text_kind: 'article', format_description: 'Commentary article', target_words: '1200' },
  // The ENG-346 run's surviving call: article_id omitted, rescued server-side by ENG-334.
  { modality: 'text', text_kind: 'article', format_description: 'Short article with startup lessons' },
  { article_id: '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21', modality: 'text', text_kind: 'non_article', format_description: 'A launch caption' },
  { modality: 'text', text_kind: 'article', format_description: 'An explainer', target_words: 900 },
  { modality: 'carousel', format_description: 'A five-slide explainer', target_slides: 5 },
  { modality: 'carousel', format_description: 'A brand-adapted deck', target_slides: '7', carousel_fidelity_mode: 'brand_adapted', acknowledge_style_count_mismatch: true },
  { modality: 'audio', format_description: 'A short podcast segment', target_seconds: 180 },
  { modality: 'image', format_description: 'An infographic on the numbers' },
  { modality: 'image', format_description: 'A branded graphic', reference_images: ['attachments/ws-1/logo.png'] },
])

/**
 * ENG-398 — calls the v2 schema once accepted and DELIBERATELY no longer does.
 *
 * R7's guarantee is that the schema only ever widens, so a previously accepted call still
 * validates. `c4b01a0f` ("Make brand evidence drive editable carousel delivery", 2026-08-20) broke
 * that on purpose and nobody wrote it down, which is how `main` ended up red with two tests
 * asserting opposite things: this fixture said the call must still validate, while
 * `generate-pipeline-format-intent.test.ts` asserted the two fields were gone from the schema. Both
 * were sincere; the narrowing between them was unrecorded.
 *
 * `carousel_render_method` and `carousel_image_model` lived on the schema from 2026-08-07
 * (`7583e18f`) to 2026-08-20 — thirteen days — so the entry below was genuinely accepted and is not
 * a fabricated fixture. They were removed because the render method stopped being the model's
 * choice: every carousel now takes `DEFAULT_CAROUSEL_RENDER_METHOD`, injected server-side.
 *
 * Kept rather than deleted so the exception stays visible. A future reader comparing this list
 * against R7 should find the reason here, not an unexplained gap.
 *
 * **Measured before accepting the narrowing** (2026-08-23): exactly ONE production run ever carried
 * these fields — `45fae784-7b0c-4a4b-95ce-392cbea8e936`, 2026-08-13, workspace `xyz-2`, its
 * `runs.metadata.format_intent` holding `carouselRenderMethod: 'ai_reference'` and
 * `carouselImageModel: 'seedream-pro'`. It is `completed`. No run created in the whole 08-07 → 08-21
 * window is in a non-terminal state (219 completed, 17 failed, 4 draft), so there is nothing left to
 * replay against the narrowed schema and the removal strands no in-flight work.
 *
 * If a call shape is ever narrowed again, add it here with the same three things: when it was
 * accepted, why it stopped being, and what the production count was.
 */
export const RECORDED_PIPELINE_NARROWED: readonly Record<string, unknown>[] = Object.freeze([
  { modality: 'carousel', format_description: 'A Seedream deck', carousel_render_method: 'ai_reference', carousel_image_model: 'seedream-pro' },
])
