/**
 * ENG-571 — which model runs which text job, and the measurement that chose it.
 *
 * Before this file every job picked its model inline, and most picked nothing at all and inherited
 * `callOpenRouter`'s Sonnet 4.5 default. That made the question "what would change if we moved off
 * Sonnet?" unanswerable without reading thirty call sites, and it makes a rollback a thirty-file
 * diff. One constant per job, each carrying its evidence, so the whole swap is one file to read and
 * one file to revert.
 *
 * ── How these were chosen ──
 * Every figure below was measured on 2026-09-07 by replaying real production inputs through these
 * same production functions: real client articles, real operator briefs, real research pages.
 * `n` is real cases. Costs are OpenRouter's own per-call figures, not price-list estimates. Where
 * the output is prose, two AI judges from rival labs compared it against Sonnet 4.5's output in
 * BOTH orderings and only self-consistent pairs were counted. Detail: Linear ENG-571.
 *
 * ── The rule that cost the most to learn ──
 * Judge the reading wherever the output is prose. A deterministic score reversed twice on this
 * ticket: `enhance-video-prompt` looked like a clear win for the cheapest model until the prose was
 * read, and `caption-fit` scored a model 100% on "fits the limit" when all twelve of its captions
 * were cut off mid-word. A length or format score is not a quality score.
 *
 * ── A caveat the reader is owed ──
 * The operator's own blind review of ten writer pairs did NOT reproduce the judges' preference: he
 * chose the replacement in 5 of 10 and agreed with the judge on 4 of 9. He elected to ship anyway.
 * The writer swap therefore rests on the publish gate and the judges, not on human confirmation.
 * If article quality complaints appear, {@link WRITER_TEXT_MODEL} is the first thing to revert.
 * (Since ENG-848 round 3 an article's PLAN — angles and storyboard — is also not Sonnet:
 * {@link ARTICLE_PLANNING_SETTINGS}, which Andre's own blind review did favour, 3 / 2 / 0.)
 */

import type { OpenRouterReasoning } from './openrouter'
import { VIDEO_ENHANCE_HOLD_CENTS } from '@/lib/usage/prices'

/**
 * Thinking off, for models that bill it as output and spend the `max_tokens` budget on it.
 *
 * Sonnet 4.5 emits no reasoning tokens, so every budget in this repo predating reasoning models was
 * sized for a model that does none. On `gpt-5.6-terra` the switch is the difference between a job
 * that works and one that truncates: on captions, 11 of 12 usable with it against 8 of 12 without,
 * at half the latency and 42% of the cost.
 *
 * ⚠ Not universally available — `google/gemini-3.8-flash` refuses it with HTTP 400. Only attach it
 * to a model where it has been measured.
 */
export const NO_REASONING: OpenRouterReasoning = { effort: 'none' }
/**
 * ENG-1621 — the least thinking {@link SMALL_JOB_MODEL} accepts. It refuses `none` ("Reasoning is
 * mandatory for this endpoint", HTTP 400; measured 24 Oct, when the morning's search phrases and
 * contender screen had failed silently for 10+ days); `minimal` spent 0 reasoning tokens.
 */
export const MINIMAL_REASONING: OpenRouterReasoning = { effort: 'minimal' }

/**
 * Writing an article. `src/lib/automation/pipeline.ts`, the `isTextFormat` branches only.
 *
 * The slowest model call in the platform, and it sits inside `generate_full_pipeline`, which is what
 * a chat reply spends its time waiting on. Measured against Sonnet 4.5, n = 19–20 per arm:
 *
 * | | Sonnet 4.5 | this |
 * |---|---|---|
 * | typical | 36.0s | **13.5s** |
 * | slow one in ten | 101.6s | **30.1s** |
 * | cost per draft | $0.0639 | $0.0417 |
 * | completed | 100% | 100% |
 * | passes `checkClaims`, the publish gate | **14 of 19** | **20 of 20** |
 * | preferred by two independent judges | 9 | **52** |
 *
 * ⚠ The publish-gate row was first published as "2 of 5 against 13 of 13". That was wrong, and the
 * error was in the harness, not the models: the gate ran four drafts at once against a spend meter
 * that could not tell them apart, quadruple-counted the cost, hit its ceiling at a quarter of the
 * real spend and stopped — leaving 54 of 115 drafts unjudged, including every draft of the arm being
 * recommended. Re-run sequentially it is 14 of 19 against 20 of 20. Terra still wins, and wins
 * cleanly, but Sonnet 4.5 is a 74% pass rate rather than the 40% first reported.
 *
 * The publish-gate row is the one that matters and it is not a matter of taste: both judge families
 * name the same defect in Sonnet's drafts, which is that it **invents figures** — specific,
 * checkable, wrong numbers in a regulated finance client's article, and attributions to reports the
 * sources never mention. `claude-opus-5`, judging against its own family, still preferred this model
 * 20–6.
 *
 * Audio scripts are NOT this model: they were measured separately (ENG-848) and have their own
 * {@link AUDIO_WRITER_SETTINGS}, set by the audio branch itself at the shared call site.
 */
export const WRITER_TEXT_MODEL = 'openai/gpt-5.6-terra'

/**
 * ENG-848 — the model behind the three CAROUSEL writer calls, and nothing else: `writer.angles`,
 * `writer.storyboard` and `writer.carousel` in `src/lib/automation/pipeline.ts` (their in-step
 * retries, `writer.*.retry-*`, go with them). Angles and storyboard also serve articles, audio and
 * video: articles plan on {@link ARTICLE_PLANNING_SETTINGS} (round 3); audio and video keep
 * inheriting `callOpenRouter`'s Sonnet 4.5 default. Graphics already plan on
 * {@link WRITER_TEXT_MODEL}. Each call keeps its own
 * `max_tokens` (4,096 / 6,144 / 8,192): the bake-off ran at those caps and none truncated.
 *
 * Measured 26 Sept 2026 on three real production carousels (a numbers-heavy finance story, a
 * named-person story, a 7-slide morning deck), two runs each, through production's own pipeline
 * functions with only the writer model swapped:
 *
 * | | Sonnet 4.5 | this |
 * |---|---|---|
 * | angles + storyboard + slide copy, typical | 134 s | **54 s** |
 * | valid through production's own gates | 6 of 6 | 6 of 6 |
 * | passes the claim check | 6 of 6 | 6 of 6 |
 * | cost per carousel | $0.19 | $0.10 |
 * | AI judges' preference | 0 | **6** |
 * | Andre's blind review (won / tied / lost) | | **3 / 2 / 0** |
 *
 * Reasoning OFF is part of the choice, not a detail: with default reasoning the same model took
 * 86 s. Not the `gpt-5.6-sol` the "not moved" notes below reject as a judge — a different model.
 *
 * To revert, set this to `{ model: DEFAULT_TEXT_MODEL }` (Sonnet 4.5, no reasoning field) — one line.
 */
export const CAROUSEL_WRITER_SETTINGS: TextModelSettings = {
  model: 'openai/gpt-6-sol',
  reasoning: NO_REASONING,
}

/** A job's model plus its thinking switch — the shape every ENG-848 setting below shares. */
export interface TextModelSettings {
  model: string
  reasoning?: OpenRouterReasoning
}

/*
 * ── ENG-848 round 2 — four more jobs moved to GPT-6 Sol, thinking off ──
 *
 * Measured 26–27 Sept 2026 by replaying real production inputs through production's own functions
 * (staging code), with only the model changed, then read blind by Andre. Each setting is its own
 * constant so each can be reverted alone: set it to `{ model: DEFAULT_TEXT_MODEL }` (Sonnet 4.5, no
 * reasoning field) — one line. Samples are small (3–8 real cases, two runs each); the speed and
 * grounding gaps are large enough to survive that, the taste calls are not, which is why Andre's
 * blind review is quoted beside them.
 */

/**
 * Research write-up — `research.synthesis` in `src/lib/ai/research-topic.ts`: turning the verified
 * sources into the reference article every piece is then written from. 6 real stories, two runs:
 *
 * | | Sonnet 4.5 | this |
 * |---|---|---|
 * | typical | 15.2 s | **8.1 s** |
 * | passes `checkClaims`, the publish gate | 6 of 12 | **12 of 12** |
 * | claims the sources do not support | 29 of 287 | **5 of 205** |
 * | cost per write-up | $0.024 | $0.011 |
 *
 * The write-ups are ~25% shorter (3.9k → 2.9k characters): fewer claims, and far fewer invented
 * ones. That is the trade being made — this is the evidence base for everything downstream.
 */
export const RESEARCH_SYNTHESIS_SETTINGS: TextModelSettings = {
  model: 'openai/gpt-6-sol',
  reasoning: NO_REASONING,
}

/**
 * Audio / podcast scripts — the `writer.audio` branch of `generateContentForRun` in
 * `src/lib/automation/pipeline.ts` (both its single- and multi-article shapes), and nothing else in
 * that call: the article writer stays on {@link WRITER_TEXT_MODEL}, and an audio run's angles and
 * storyboard still plan on Sonnet 4.5 — the bake-off fed both arms production's own stored angles
 * and storyboard, so only the script step was measured. 4 real Audio Short runs, two runs each:
 *
 * | | Sonnet 4.5 | this |
 * |---|---|---|
 * | typical | 40.7 s | **16.7 s** |
 * | valid through production's own gates | 8 of 8 | 8 of 8 |
 * | cost per script | $0.061 | $0.023 |
 * | AI judges' preference (Opus / Gemini) | 0 / 2 | **8 / 4** |
 * | Andre's blind review (won / tied / lost) | | 1 / 1 / 0 |
 *
 * Scripts come out ~20% shorter (456 → 368 words median).
 */
export const AUDIO_WRITER_SETTINGS: TextModelSettings = {
  model: 'openai/gpt-6-sol',
  reasoning: NO_REASONING,
}

/**
 * Video planning — `video.storyboard` in `src/lib/agent/video/build-storyboard.ts`, the scene plan
 * `generate_video` posts for approval. 3 real chat video requests, two runs each:
 *
 * | | Sonnet 4.5 | this |
 * |---|---|---|
 * | typical | 17.8 s | **9.4 s** |
 * | valid storyboard JSON | 6 of 6 (one needed a re-roll) | 6 of 6 (none) |
 * | cost per plan | $0.015 | $0.006 |
 * | AI judges' preference | 0 | **6 / 5** |
 * | Andre's blind review | | 1 win, 1 loss |
 */
export const VIDEO_STORYBOARD_SETTINGS: TextModelSettings = {
  model: 'openai/gpt-6-sol',
  reasoning: NO_REASONING,
}

/** A planning job's settings: its model, plus an optional block appended to the END of its system prompt. */
export interface PlanningModelSettings extends TextModelSettings {
  systemAddendum?: string
}

/**
 * ENG-848 round 3 — the block {@link ARTICLE_PLANNING_SETTINGS} appends to the end of the angles and
 * storyboard system prompts on an article run. Verbatim the text the bake-off tested
 * (`eng848-bakeoff-3/out/c3-instruction.txt`): edit it and the evidence below no longer applies.
 */
export const ARTICLE_PLANNING_INSTRUCTION = `EXTRA GUIDANCE FOR THIS PLAN (plan for a reader, not an auditor):
- Hook: open on something concrete and human the reader can picture or already feels (the scare in the headlines, the price they pay, the moment that changed things) and set up a question they want answered. Never open on a pile of figures or on "according to". Straight news may lead with its one headline number, said plainly.
- Analogies: wherever the story turns on a big number, a mechanism or jargon, plan one everyday analogy for it and write it out in full (e.g. "like your landlord making you list 20 years of rent as money you owe today"). Familiar, local comparisons beat abstract ones. Skip this for schedules, results and fixture lists.
- Numbers: don't stack statistics. Keep the few numbers that carry the point and plan a plain sentence on what each one means for the reader. Leave out side-comparisons and measurement footnotes unless the story is about them.
- Keep a "why it matters / what happens next" beat.
- The accuracy rules above still apply, but state them once: at most one short caution per section, not a "do not / avoid" note in every bullet. Spend the plan on what the piece should say.
- In an angle menu, every suggested_hook follows the hook rule above, and emotional_arc is a real reader journey (what they assume or feel -> what they find out -> why it matters to them).`

/**
 * Article planning — `writer.angles` and `writer.storyboard` in `src/lib/automation/pipeline.ts` on
 * ARTICLE runs only (`isArticleRun`), in-step retries (`writer.*.retry-*`) included. The article
 * itself stays on {@link WRITER_TEXT_MODEL}. Carousels have their own {@link CAROUSEL_WRITER_SETTINGS}
 * (no instruction — untested there); audio and video runs still plan on Sonnet 4.5, and Graphics
 * keep what they had (angles on Sonnet 4.5, the picture brief on {@link WRITER_TEXT_MODEL}).
 *
 * Model and instruction are ONE setting because they were measured together: Sol without the
 * instruction lost Andre's blind review (1 won / 2 tied / 2 lost); with it, it won. Measured 27 Sept
 * 2026 on 6 real article runs (news, explainers, a long-form analysis, a 250-word brief, an
 * evergreen blog post), two runs each, through production's own pipeline functions:
 *
 * | | Sonnet 4.5 | this |
 * |---|---|---|
 * | whole article run (angles → storyboard → article), typical | 157 s | **101 s** |
 * | angles / storyboard, typical | 45 s / 61 s | **19 s / 32 s** |
 * | passes `checkClaims`, the publish gate | 18 of 18 | 12 of 12 |
 * | cost per article | $0.25 | $0.16 |
 * | Andre's blind review (won / tied / lost) | | **3 / 2 / 0** |
 *
 * To revert model AND instruction, set this to `{ model: DEFAULT_TEXT_MODEL }` (Sonnet 4.5, no
 * reasoning field, nothing appended) — one line.
 */
export const ARTICLE_PLANNING_SETTINGS: PlanningModelSettings = {
  model: 'openai/gpt-6-sol',
  reasoning: NO_REASONING,
  systemAddendum: ARTICLE_PLANNING_INSTRUCTION,
}

/**
 * The chat assistant — `agent.chat` turns only, chosen in `src/lib/agent/execution-profile.ts`.
 * The morning routine (`agent.automation`) and scheduled runs (`agent.cron`) run through the SAME
 * loop and never read this: they keep the policy's model (Sonnet 4.5), because on the routine Sol
 * widened a search its brief forbade on 12 of 12 steps.
 *
 * Replayed on the first step of 8 real chat turns, two runs each, through production's own model
 * object and system prompt:
 *
 * | | Sonnet 4.5 | this |
 * |---|---|---|
 * | first word or tool call | 2.8 s | **1.4 s** |
 * | tool arguments that pass the tool's schema | 16 of 16 | 16 of 16 |
 * | cold step (prompt not yet cached) | $0.155 | $0.054 |
 * | Andre's blind review | | 1 win, 1 loss |
 *
 * Switched only after two server-side fixes, because Sol fills optional research fields it has no
 * value for on EVERY call (a prompt rule and `effort: 'low'` changed nothing):
 *   - a placeholder `from_library_article_id` ("none", ".", "unused") — ignored unless uuid-shaped
 *     (`research-topic.ts`);
 *   - an unrequested `widen_search` on a first search — ignored unless the operator asked for older
 *     coverage or an earlier search this turn came back thin (`widen-guard.ts`), and recorded as a
 *     `research_widen_ignored` task event, so how often it fires can be counted.
 * The ask rule was rewritten for it too (Sol obeyed "always ask first" on 16 of 16 turns).
 *
 * Replayed again with both fixes in (same 8 turns × 2): questions asked 0 of 16; 10 research calls,
 * every one with a placeholder library id — 0 reached research; every one with an unrequested
 * `widen_search` — the guard ignored 10 of 10.
 *
 * ⚠ The first switch (#1195) broke research on staging and was reverted (#1196): Sol sometimes
 * sends a BLANK optional field (`from_library_article_id: " "`), which the SDK's gate passes and the
 * effect executor refused. That replay only ran the first step, so no call reached the executor.
 * Fixed for every tool in `model-tool-args.ts` (#1199), then replayed through TWO+ steps and the
 * real effect-command path: 50 research calls (4 blank ids, all now accepted) and 8 of 8
 * `generate_full_pipeline` calls accepted. A switch gate must run a tool call through
 * `executeAgentEffectCommand`, not only the model's first step.
 *
 * Caching: OpenAI caches the repeated prompt automatically through OpenRouter (21k of 21.6k tokens
 * cached on warm steps); `prompt-cache.ts` adds its Anthropic-only breakpoint for `anthropic/*` only.
 *
 * To revert: `{ model: 'anthropic/claude-sonnet-4.5' }` — one line.
 */
export const CHAT_AGENT_SETTINGS: TextModelSettings = {
  model: 'openai/gpt-6-sol',
  reasoning: NO_REASONING,
}

/**
 * Shortening a caption to a hard character limit. `src/lib/social/rewrite-caption.ts`.
 *
 * Measured on 12 real captions, where "usable" means under the limit AND the model stopped on its
 * own rather than being cut off:
 *
 * | | Sonnet 4.5 | this |
 * |---|---|---|
 * | usable | **2 of 12** | **11 of 12** |
 * | typical | 3.3s | 2.3s |
 * | cost | 1.00× | 0.55× |
 * | preferred by two independent judges | 0 | **17** |
 *
 * Faster, cheaper and 5.5× more likely to return something postable, with no judge verdict the
 * other way. The gap in practice is wider still: `rewrite-caption.ts` DISCARDS a rewrite that is
 * still over the limit and blunt-clips the original instead, so five of every six Sonnet rewrites
 * are billed and thrown away. Per caption actually posted this is roughly nine times cheaper.
 */
export const CAPTION_FIT_MODEL = 'openai/gpt-5.6-terra'

/**
 * "Is this page actually about the topic?" — `src/lib/ai/source-quality.ts`.
 *
 * Runs on every research source the platform keeps. Measured on 30 real sources: 1.4× faster, 71% of
 * the cost, agrees with Sonnet 4.5 87% of the time, and on the four disagreements it was **never the
 * stricter one**. That last figure is the one that matters, because this check throws a source away
 * when it is unsure, so a slightly harsher model quietly loses research nobody sees.
 *
 * Fast because it barely thinks: 3 tokens of silent reasoning against Grok's 603 on the same
 * question. It is left with reasoning ON — the measurement was taken that way and the job is well
 * inside its 25s budget either way.
 */
export const RELEVANCE_JUDGE_MODEL = 'openai/gpt-5.6-terra'

/**
 * The three small background jobs, all previously on Haiku 4.5.
 *
 * Haiku is $85/month over 69,000 requests and none of these needs a large model. The same model wins
 * all three for the same reason: it does no silent thinking, so it answers immediately and bills
 * almost nothing. Each emits tags or a one-word verdict, so there is no prose here to be worse at —
 * which is why these three are safe on deterministic scores alone.
 *
 * - **source-verify** ("does this page back up the topic?", n=30): 1.16× faster, **0.28× cost**,
 *   agrees 87%, and **+2/−1 on strictness** — the only candidate as strict as Haiku. Worth ≈$60/mo
 *   on its own, the largest of the small-job wins.
 * - **article tagging** (n=25): 1.23× faster, 0.36× cost, 100% valid tag arrays.
 * - **needs-search** (n=25): 1.09× faster, 0.26× cost, 100% well-formed, agrees 80%.
 *
 * ⚠ Deliberately NOT a change to `HAIKU_MODEL`. These three moved off it. Chat-preference
 * distillation later moved on its own constant ({@link PREFERENCE_DISTILL_MODEL}). These still
 * pass `HAIKU_MODEL`: rule proposal (`learning/propose-rule.ts`), lesson check
 * (`learning/lesson-check.ts`), lesson distillation (`learning/lessons.ts`), carousel copy fit
 * (`content/carousel-copy-fit.ts`), span rewriting (`content/slop/rewrite-span.ts`), source-number
 * rewrite (`content/source-numbers.ts`), and reader notes (`content/reader-notes.ts`). Editing
 * the shared constant would move them too.
 */
export const SMALL_JOB_MODEL = 'google/gemini-3.5-flash-lite'

/**
 * Desk habit distillation. `src/lib/chat-preferences/distill.ts` only.
 *
 * This job used to read the shared `HAIKU_MODEL` (`anthropic/claude-haiku-4.5`). That constant
 * still serves the readers named above. ENG-1449 moves this job alone to Haiku 5.5.
 * OpenRouter lists the id as `anthropic/claude-haiku-5.5` (checked 2026-10-20).
 *
 * Reasoning is off so the token budget is the JSON answer. The old 256-token cap cut off about
 * 4% of replies, which were then thrown away. 384 is the replacement cap. The timeout stays
 * short: this is one small JSON object, not a draft.
 */
export const PREFERENCE_DISTILL_MODEL = 'anthropic/claude-haiku-5.5'
export const PREFERENCE_DISTILL_MAX_TOKENS = 384
export const PREFERENCE_DISTILL_TIMEOUT_MS = 20_000

/**
 * ENG-1501 — the carousel's repeated-picture check (`findRepeatedCarouselPictures`): one vision call
 * on every slide of a deck. Measured 21 Oct 2026 on three staging decks, three runs each (two decks
 * with the same painted woman on two or three slides, one with none):
 *  - `anthropic/claude-sonnet-4.5`: the repeat found 6/6, no false repeat 3/3; about 19 s a check.
 *  - `~google/gemini-flash-latest` (the cover check's old model): found 1 of 4 in one wording, 1 of 6
 *    in another; `openai/gpt-5.6-terra` 4/6; `google/gemini-3.6-flash` at medium effort 3/6, and one
 *    reply cut off; `anthropic/claude-sonnet-5.5` 0/6.
 */
export const PICTURE_REPEATS_MODEL = 'anthropic/claude-sonnet-4.5'

/**
 * Image Enhance, prompt condensing, and the UGC brief. Video Enhance is
 * {@link VIDEO_PROMPT_ENHANCER_MODEL} and is not this constant.
 *
 * These three stay on the cheap model: condensing is a trim, the UGC brief was not in the
 * 2026-09-28 rewrite test, and image Enhance was not either.
 */
export const PROMPT_ENHANCER_MODEL = SMALL_JOB_MODEL

/**
 * The video Enhance button in Studio.
 *
 * Locked to Opus 5.5 on 2026-09-28 after a 20-idea rewrite (same Seedance 2.5 instructions the
 * button uses) and one Seedance 2.5 draft of the same idea from Opus 5.5, GPT-6 Sol, and
 * Gemini 3.8 Flash. Opus was the rewrite that was locked. At the old 600-token cap it was cut
 * off on 15 of 20 ideas, so the video route gives it 2,000 tokens.
 *
 * Each click costs {@link VIDEO_ENHANCE_CREDIT_COST} credit, taken before the rewrite. Opus is a
 * paid call on our side. If the rewrite fails, that credit is refunded. Image Enhance stays free
 * because it still uses {@link PROMPT_ENHANCER_MODEL}.
 */
export const VIDEO_PROMPT_ENHANCER_MODEL = 'anthropic/claude-opus-5.5'

/** ENG-1142: usage cents HELD for one video Enhance click; settled to the exact OpenRouter cost × 2.25. */
export const VIDEO_ENHANCE_CREDIT_COST = VIDEO_ENHANCE_HOLD_CENTS

/*
 * ── Jobs deliberately NOT moved ──
 *
 * Recorded here so the next reader does not re-derive them.
 *
 * - **The morning routine and scheduled agent runs** (`agent.automation`, `agent.cron`) keep
 *   `anthropic/claude-sonnet-4.5`: on the routine GPT-6 Sol widened a search its brief forbade on 12
 *   of 12 steps (ENG-848). Only the chat assistant moved ({@link CHAT_AGENT_SETTINGS}).
 *   (ENG-571 kept chat on Sonnet too, as the fastest first word then measured; GPT-6 Sol, not
 *   available then, halved it.)
 * - **The red-line judge** keeps Sonnet 4.5. Every stronger reader refuses far more clean client
 *   work: on 40 articles `gpt-5.6-sol` raised false alarms on 95% against Sonnet's 40%. ENG-438
 *   found the same thing at n=130. A better judge refuses more work, not less. ENG-848 re-ran it
 *   on GPT-6 Sol: both caught 40 of 40, but Sol raised false alarms on 24 of 40 against Sonnet's 7.
 *   The lens-coherence judges have no labelled set to test on and stay too.
 * - **The claim check** keeps `anthropic/claude-opus-5`. A calibrated gate whose whole line is
 *   $9.64/month; Sol would have blocked 8 of 10 publishable articles.
 * - **Onboarding** (master lens, house rules and the rest of `onboarding.*`) keeps Sonnet 4.5:
 *   GPT-6 Sol was faster but left 19–20 of 21 house rules blank, and the judges preferred Sonnet.
 * - **The writer's repair passes** (`writer.enforce`, `writer.repair`,
 *   `writer.requirements-repair`) and every job not named in this file keep the default.
 * - **Audio and video planning** (`writer.angles` / `writer.storyboard` on audio and video runs)
 *   keeps Sonnet 4.5 — only carousel planning ({@link CAROUSEL_WRITER_SETTINGS}) and article
 *   planning ({@link ARTICLE_PLANNING_SETTINGS}) moved. So does a free-form text run that is not an
 *   article (a script, a caption, a newsletter): only article runs were measured.
 *
 * Rejected outright as general replacements: **Grok 4.6** (77 seconds on a caption against a 20s
 * budget, hand-verified), **GPT-5.6 Sol** (the worst judge tested, and slow), **Qwen 3.8 Flash**
 * (OpenRouter's shared Alibaba pool refused 36–73% of requests), **Gemini 3.8 Flash** (cannot be
 * told to stop thinking, so it truncates and the provider refuses the fix), and **Claude Sonnet 5**,
 * which was worse than Sonnet 4.5 on every job it was tested on.
 */
