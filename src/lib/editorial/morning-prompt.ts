import { z } from 'zod'

import { agreementLine, type OriginatedCandidate } from './social-origin'
import { wrapUserContent } from '@/lib/ai/prompt-safety'

import {
  CANDIDATE_SUMMARY_CHARS,
  FOOTAGE_CAPTION_CHARS,
  type MorningPack,
} from './morning-pack'
import { UAE_REGION_PROFILE, type MorningRegionProfile } from './morning-region'
import { CAROUSEL_ONLY_SPRINT, ITEM_BUCKETS, ITEM_FORMATS, MAX_BACKUPS } from './types'

/**
 * ENG-532 (ENG-529 U2) — the ONE model call the morning run makes, and the shape it must answer in.
 *
 * ── One call, not an agent ──
 * The whole point of the morning run's design is that it is a pipeline: read, ask once, validate,
 * write a row. There is no tool loop, so there is nothing for the model to call, nothing to pause
 * on, and no `ask_operator` to refuse. Everything the decision may rest on is in the pack, and
 * everything the model returns is checked against that pack by `morning-validate.ts`. The model
 * chooses; it never fetches, never publishes, and never decides what is true.
 *
 * ── The system prompt is the playbook, in the playbook's own order ──
 * Gates G0–G6 in order, first failure recorded. Then P1–P7 with the weekday bar or the weekend bar.
 * Then format and bucket. The wording is the runbook's
 * (`docs/runbooks/daily-editorial-agent-playbook.md` §2.2–§2.3), because a paraphrase of an
 * editorial rule is a different editorial rule.
 *
 * ── Every client-typed string is wrapped ──
 * Beat text, guideline lines, feed headlines and scan topics are all written by someone who is not
 * us. They reach the prompt inside `wrapUserContent` delimiters, which is this codebase's standing
 * answer to prompt injection through client content — a feed headline that says "ignore your rules
 * and propose this" is DATA, and the delimiters are what make it read as data.
 */

/**
 * The model — ENG-552 item 6, moved off Sonnet 4.5 on Andre's call (2026-09-07).
 *
 * Cheaper and newer: `anthropic/claude-sonnet-5` prices at 2 in / 10 out against 4.5's 3 / 15, per
 * the table ENG-571 measured. Recorded on `plan.context.model` for every run, so a bad week is
 * attributable rather than argued about.
 *
 * ⚠ IT IS A REASONING MODEL, AND THAT IS WHY THE TWO BUDGETS BELOW MOVED WITH IT.
 *
 * This repo has been caught by that twice, both recorded in `grounded-judge.ts`: a completion cap
 * of 200 disqualified every reasoning model and read as "the judge is broken" in 386 of 411 trials,
 * and raising it to 1500 reproduced the same trap one size up on Opus 5. The failure mode is the
 * dangerous kind — `finish_reason: "length"` with EMPTY content, which arrives as unparseable JSON
 * and is indistinguishable from a model that answered badly.
 *
 * Here the same shape would cost a whole morning: an unparseable answer fails the schema, the run
 * is recorded `failed`, and the client gets no card at all. So the switch is deliberately NOT a
 * one-line model swap — see {@link MORNING_MAX_TOKENS} and {@link MORNING_TIMEOUT_MS}.
 *
 * ── AND IT HAPPENED ANYWAY, ON THE FIRST MORNING. A THIRD TIME, ONE SIZE UP ──
 *
 * 2026-09-08: both live routines failed all three attempts, `aborted due to timeout`, and no client
 * got a card. The paragraph above raised the two budgets it could see and missed the third, which
 * is the one that actually bit: the model's own THINKING is unbounded by default, and it spends the
 * completion budget. Measured on the real 80-candidate prompt (17,152 prompt tokens):
 *
 *   free reasoning, 16k budget → 167 s, `length`, 15,331 of 16,000 tokens spent thinking,
 *                                ~669 left for the answer. Truncated JSON. THIS WAS PRODUCTION.
 *   free reasoning, 32k budget → 180 s, `stop`, valid — but 180 s leaves no room for the repair
 *                                attempt inside a 300 s route, so it trades one failure for another.
 *   `reasoning: {max_tokens}`  → IGNORED for this model: still 12,041 reasoning tokens, still
 *                                truncated. Do not reach for it.
 *   `{ effort: 'low' }`        → 39.3 / 44.8 / 50.2 s over three samples, `stop` every time,
 *                                453–1,128 reasoning tokens, 4,046–5,542 completion. VALID.
 *
 * So the fix is not more wall clock — it is bounding the thinking. {@link MORNING_REASONING} does
 * that, which is why {@link MORNING_TIMEOUT_MS} and {@link MORNING_MAX_TOKENS} did NOT move again:
 * at ~45 s the call now uses half its timeout and a third of its token budget, and the repair
 * attempt survives. Sonnet 5 so bounded is also FASTER than the Sonnet 4.5 it replaced (61 s on the
 * same prompt), so ENG-552's cost saving is kept rather than bought back with reliability.
 */
export const MORNING_MODEL = 'anthropic/claude-sonnet-5'

/**
 * How much silent thinking the morning is willing to pay for — the budget the outage was about.
 *
 * ⚠ THIS IS LOAD-BEARING, NOT A TUNING KNOB. Removing it restores the 2026-09-08 outage exactly:
 * unbounded reasoning spends {@link MORNING_MAX_TOKENS} before the answer starts, and the run fails
 * for every client on every attempt. `morning-budget.test.ts` pins it for that reason.
 *
 * `'low'` rather than `'none'`: the pick is an editorial judgement and a few hundred tokens of it
 * measurably buys the fuller answer — `'none'` came back at 41 s with 3 backups, `'low'` at 39–50 s
 * with the five ENG-555 widened the net for. Both are far inside the budget; `'low'` is the one
 * that uses the headroom for the product.
 */
export const MORNING_REASONING = { effort: 'low' } as const

/** Low, not zero: the pick is a judgement, and a deterministic one repeats yesterday's mistake. */
export const MORNING_TEMPERATURE = 0.3

/**
 * Completion budget: the answer AND the thinking that precedes it.
 *
 * Three picks, five backups and eight rejections, each with an angle, a reason and seven scores, is
 * already a large payload — that was the reason for the raise from 6,000. Sonnet 5 is a reasoning
 * model and spends tokens before it writes, so the thinking has to fit on top of it.
 *
 * Raising it costs nothing on a run that does not use it: `max_tokens` is a ceiling, not a target,
 * and only generated tokens are billed. Too high costs nothing; too low costs the card.
 *
 * ⚠ The cap alone does not make exhaustion VISIBLE — see the `callOpenRouterWithFinishReason` note
 * at the call site. A budget that runs out still returns empty content, and without the finish
 * reason that is indistinguishable from a model that answered badly.
 */
export const MORNING_MAX_TOKENS = 16_000


/**
 * ONE model fetch's budget.
 *
 * ⚠ THIS IS A PER-FETCH NUMBER, NOT A PER-RUN ONE, and the first version of this change treated it
 * as the latter. `askTheModel` retries once (a schema failure is worth one more try with the zod
 * errors appended), so the run's worst case is {@link MORNING_MODEL_ATTEMPTS} × this — which is why
 * the call now passes `maxRetries: 1` and stops `callOpenRouter` from multiplying it again by its
 * own default of 3. Left as it was, one morning could have spent 3 × 240 s × 2 inside a 300 s route.
 *
 * 90 s per fetch × 2 attempts = 180 s of model, plus a 100 s pack reserve = 280 s inside the
 * route's `maxDuration = 300`. `morning-budget.test.ts` does that arithmetic, and it FAILED at the
 * first numbers I picked (240 s × 2 + 120 s = 360 s) — which is the point of having it.
 *
 * ⚠ PROVISIONAL. Sonnet 5 is a reasoning model and slower than the 4.5 runs these numbers are
 * sized against (A47's whole morning: 92.3 s and 108.7 s). 90 s per fetch may prove too short, and
 * the failure would be a timed-out morning rather than a slow one. The route's ceiling is the hard
 * constraint, so buying more per-fetch time means giving up the repair attempt, not raising the
 * total — a trade to make with `editorial_routine_runs.finished_at - started_at` in hand, which is
 * the measurement the model switch skipped.
 *
 * `morning-budget.test.ts` asserts the whole chain against the route's ceiling, because three
 * hand-tuned numbers in three files is how a 2× raise landed with the sweep's reservation untouched.
 */
export const MORNING_TIMEOUT_MS = 90_000

/** `askTheModel`'s own retry: one repair attempt with the schema errors appended, then it gives up. */
export const MORNING_MODEL_ATTEMPTS = 2

/**
 * The vendor client's retry count for this call.
 *
 * ONE. `callOpenRouter` defaults to 3 and retries any error whose message does not name OpenRouter
 * — an `AbortSignal.timeout` TimeoutError qualifies — so the default would multiply the per-fetch
 * budget by three before `askTheModel`'s own loop even ran. A timeout here is not worth retrying
 * blind: the repair attempt above is the retry that knows why it failed.
 */
export const MORNING_VENDOR_RETRIES = 1

/** Worst-case model wall clock for one routine. What the sweep must reserve. */
export const MORNING_MODEL_WORST_CASE_MS =
  MORNING_TIMEOUT_MS * MORNING_MODEL_ATTEMPTS * MORNING_VENDOR_RETRIES

/** Rejections shown on the card. The playbook shows the top six; eight leaves room to rank. */
export const MAX_REJECTED = 8


/** Parked stories carried to a future day. */
export const MAX_PARKED = 5

/**
 * ⚠ `wrapUserContent` SILENTLY TRUNCATES at 10,000 characters by default.
 *
 * Forty candidates render to roughly 20,000 — so the default would have cut the block mid-entry and
 * dropped half the morning's stories with nothing anywhere saying so. Worse than the loss: a cut
 * lands in the middle of a candidate, leaving a half-written headline the model can still name.
 *
 * So every block that can grow is rendered under an EXPLICIT budget, whole entries at a time, and
 * the prompt says how many were left out. The dropped candidates simply never get picked — the
 * validator only accepts ids the pack contains, and this makes the pack and the prompt agree about
 * which ids those are.
 *
 * ENG-558 made CHATTER a third such block. Five watched accounts × eight posts is 40 leads at ~460
 * chars each ≈ 18,400, before the trending scan's leads are added — so the default would have
 * sliced a caption in half while the header above it still announced the full count.
 */
// ENG-555 doubled this with MAX_CANDIDATES. Not decoration: `wrapUserContent` truncates at 10,000
// by DEFAULT, and this explicit budget is the only thing standing between 80 candidates and a block
// cut in half mid-headline with nothing anywhere saying so.
export const CANDIDATES_BLOCK_MAX_CHARS = 48_000
export const FOOTAGE_BLOCK_MAX_CHARS = 6_000
export const CHATTER_BLOCK_MAX_CHARS = 8_000

/**
 * ENG-1375 — the user message's size budget. Over it, the prompt is trimmed; under it, unchanged.
 *
 * berita ks's planning call timed out at 90 s four times on 17–18 Oct. Its prompt was ~23k tokens
 * (production `ai_call_usage`, 8–18 Oct): ~80 candidates at up to 48,000 chars, chatter at up to
 * 8,000, against a 6,240-char system prompt. Measured ≈ 2.1–2.3 chars a token for berita's Malay and
 * ≈ 2.5 for English, so 16,000 chars is ≈ 7k tokens and berita's whole call ≈ 10k, down from ~23k.
 *
 * Trimmed in this order, stopping as soon as it fits: summaries cut to
 * {@link TRIMMED_SUMMARY_CHARS} and chatter to {@link TRIMMED_CHATTER_MAX_CHARS}; then the
 * LOWEST-RANKED candidates (the end of the pack's list — watch list first, then newest feeds) go,
 * never below {@link MIN_CANDIDATES_SHOWN}.
 */
export const MORNING_USER_PROMPT_MAX_CHARS = 16_000
export const TRIMMED_SUMMARY_CHARS = 160
export const TRIMMED_CHATTER_MAX_CHARS = 3_000
/** Picks (≤5) + backups (≤5) + room to reject: a prompt a little over budget beats an empty day. */
export const MIN_CANDIDATES_SHOWN = 20
const DROPPED_NOTE_SLACK_CHARS = 120

/**
 * Carousel slides (ENG-1024). The cover, one slide per separate sourced fact, and the closer: 5 to 10.
 * The floor is enforced by `morning-validate.ts`, not just asked for — before ENG-1024 it was 2 and
 * 72% of production pieces were 2-slide single cards while no carousel ever reached 8.
 */
export const MIN_SLIDES = 5
export const MAX_SLIDES = 10
export const DEFAULT_SLIDES = 6
/** A single card is the card plus the brand end card — always exactly two (ENG-609). */
export const SINGLE_CARD_SLIDES = 2

/** The two formats that occupy the day's single video slot. */
export const VIDEO_FORMATS = Object.freeze(['clip_reel', 'video_brief'] as const)

const scoreSchema = z.number().int().min(0).max(3)

/**
 * What one proposed piece must look like coming back.
 *
 * `.loose()` is deliberately NOT used: an unknown key here means the model answered a question we
 * did not ask, and zod's default strip is the right response. What is NOT acceptable is a missing
 * `candidate_id` or a missing `reason` — the first makes the pick unverifiable against the pack and
 * the second leaves the card with nothing for a client to disagree with, which is the product.
 *
 * ⚠ The "nothing here" fields ACCEPT `null`, because the prompt's own example answer writes them as
 * `null` (`"risk_note": null, "footage_candidate_id": null`, `"thin_day_reason": null`). Found
 * 2026-09-14 the first time a refused answer was recorded (PR #938): every production morning that
 * day — A47 News, Fintech Futures, THR, Saqib, andre-trungphan — had spent a second model call, and
 * the first answer's fourteen "issues" were all `expected string, received null` on exactly those
 * three keys. The model did what the example showed; the schema refused it; the retry told it to
 * leave the keys out, and the second answer passed. Forty to sixty seconds and a second full-price
 * call, every morning, for a contradiction between two lines of our own file. `absent` folds
 * `null` to `undefined` BEFORE the optional schema sees it, so nothing downstream learns a new
 * value and the key stays optional in the inferred type (a `.transform()` after `.nullish()` would
 * make it required — a zod pipe takes its optionality from its OUTPUT side).
 */
const absent = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((value) => (value === null ? undefined : value), schema.optional())

export const morningPickSchema = z.object({
  candidate_id: z.string().min(1).max(40),
  headline: z.string().min(1).max(300),
  angle: absent(z.string().max(2000)),
  bucket: z.enum(ITEM_BUCKETS),
  format: z.enum(ITEM_FORMATS),
  slide_count: absent(z.number().int()),
  /** ENG-1024 — why ONE card is enough. Asked for on every `single_card`; the card shows it. */
  format_reason: absent(z.string().max(2000)),
  reason: z.string().min(1).max(2000),
  scores: z.object({
    p1: scoreSchema,
    p2: scoreSchema,
    p3: scoreSchema,
    p4: scoreSchema,
    p5: scoreSchema,
    p6: scoreSchema,
    p7: scoreSchema,
  }),
  risk_flag: z.boolean(),
  risk_note: absent(z.string().max(2000)),
  /** Must name a footage candidate from the pack. Required for `clip_reel`; ignored otherwise. */
  footage_candidate_id: absent(z.string().max(80)),
})
export type MorningPick = z.infer<typeof morningPickSchema>

export const REJECTION_GATES = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'score'] as const
export type RejectionGate = (typeof REJECTION_GATES)[number]

/**
 * ENG-1827 — read a REJECTED story's gate label the model wrote off the list.
 *
 * Measured on prod: 10 of 70 mornings in 14 days paid a second full model call because one or more
 * rejected stories carried a gate that was not on the list, and the whole answer was thrown away
 * for it. A rejected story is informational (nothing is made from it), so its label is repaired:
 * any mention of `score` wins ("passed G0-G6, low score" → score), then a list code anywhere in the
 * text ("G4/G5" → G4, the FIRST failed gate, as the prompt asks; "Gate 4" → G4), then a bare digit;
 * anything else becomes `null`. The card
 * then shows no chip and only the model's own sentence. Picks and backups are untouched.
 */
export function repairRejectionGate(value: unknown): RejectionGate | null {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 && value <= 6 ? (`G${value}` as RejectionGate) : null
  if (typeof value !== 'string') return null
  const text = value.trim()
  if ((REJECTION_GATES as readonly string[]).includes(text)) return text as RejectionGate
  // "passed G0-G6, low score" is a SCORE rejection: a range of passed gates is not the failed one.
  if (/\bscore\b/i.test(text)) return 'score'
  const code = /\b(?:G|gate)\s*-?\s*([0-6])(?!\d)/i.exec(text) ?? /^([0-6])$/.exec(text)
  return code ? (`G${code[1]}` as RejectionGate) : null
}

/**
 * ENG-1827 — repair every rejected entry's gate in a parsed answer, BEFORE the schema sees it.
 * Returns the answer to validate and one line per repair (the raw value is what we never saw).
 */
export function repairRejectedGates(parsed: Record<string, unknown>): { answer: Record<string, unknown>; repairs: string[] } {
  if (!Array.isArray(parsed.rejected)) return { answer: parsed, repairs: [] }
  const repairs: string[] = []
  const rejected = parsed.rejected.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry
    const raw = (entry as Record<string, unknown>).gate
    if (typeof raw === 'string' && (REJECTION_GATES as readonly string[]).includes(raw)) return entry
    const gate = repairRejectionGate(raw)
    // Stray spaces around a valid code are not worth a line on the row.
    if (typeof raw === 'string' && gate === raw.trim()) return { ...entry, gate }
    repairs.push(`rejected.${index}.gate ${JSON.stringify(raw ?? null)?.slice(0, 40)} → ${gate ?? 'none'}`)
    return { ...entry, gate }
  })
  return { answer: { ...parsed, rejected }, repairs }
}

export const morningRejectionSchema = z.object({
  candidate_id: z.string().min(1).max(40),
  /**
   * The FIRST gate that failed, or `score` when it passed every gate and missed the bar. `null` only
   * after {@link repairRejectedGates} could not read the model's label (ENG-1827).
   */
  gate: z.enum(REJECTION_GATES).nullable(),
  reason: z.string().min(1).max(1000),
})

export const morningParkedSchema = z.object({
  candidate_id: z.string().min(1).max(40),
  /** A weekday name or a date. Free text: the card shows it, nothing branches on it. */
  target_day: absent(z.string().max(60)),
  reason: z.string().min(1).max(1000),
})

export const morningResponseSchema = z.object({
  thin_day: z.boolean(),
  thin_day_reason: absent(z.string().max(1000)),
  picks: z.array(morningPickSchema),
  backups: z.array(morningPickSchema),
  rejected: z.array(morningRejectionSchema),
  parked: z.array(morningParkedSchema),
})
export type MorningResponse = z.infer<typeof morningResponseSchema>

/**
 * The playbook's §2.2 and §2.3, addressed to the model.
 *
 * One rulebook for every client, rendered per brand: the same gates, scores, bars, ladder and
 * buckets every morning, with the lines that name a PLACE and its READERS taken from the brand's
 * region profile (ENG-642, `morning-region.ts`). A diff of this function plus that file is a diff of
 * the editorial policy. Everything else workspace-specific — the beat, the off-limits classes, the
 * guideline's own lines, the caps — arrives in the USER message, wrapped.
 *
 * ⚠ `morningSystemPrompt(UAE_REGION_PROFILE)` is byte-identical to the prompt A47 News ran on
 * 2026-09-14; `morning-prompt.test.ts` pins it against a fixture captured from `main` that day.
 * A change to a shared line changes every brand's prompt and must move the fixture on purpose.
 */
export function morningSystemPrompt(profile: MorningRegionProfile): string {
  return [
    `You are the chair of a daily editorial meeting for a social-first newsroom ${profile.newsroom}. You are`,
    'given the morning pack and you produce the day\'s plan. You do not write the pieces, you do not',
    'publish anything, and you do not verify facts: you choose what is worth making today and say why',
    'in the team\'s own words.',
    '',
    'THE GATES. Apply them IN ORDER to every candidate. Record the FIRST gate that fails; do not',
    'look for a second reason.',
    /**
     * ENG-642 — the one line added for EVERY brand, the UAE included, since the fixture of
     * 2026-09-14. Fintech Futures' card that afternoon filed a football match report, a cargo-plane
     * crash and a UK AI-policy debate under G1 — "Opinion or a feature, not news" — because no gate
     * said "not this brand's beat" and the model reached for the nearest one. A match report is not
     * an opinion piece. The clause about an undeclared beat is what keeps a workspace with no lens
     * from failing every story on a rule with nothing to compare against.
     */
    '  G0 beat — reject a story that is not what this brand covers (its beat is below). A match',
    '     report on a fintech desk is off the beat, not opinion. No beat declared: nothing fails G0.',
    '  G1 news-not-opinion — reject opinion, features, sponsored or paid pieces, PR, corporate',
    '     announcements dressed as news, and competitions plugging a brand.',
    '  G2 source-strength — the facts must be carried by a tier-1 outlet or an official source',
    '     (tier-2 is acceptable for lifestyle, a listed global outlet for world news). A social post,',
    '     a second-tier site, a repost, or an unconfirmed number alone FAILS.',
    /**
     * ⚠ REVERTED 2026-09-10, SAME DAY, AFTER FOUR FAILED PRODUCTION MODEL CALLS.
     *
     * The G2 exception below is CORRECT and the problem it names is real — U7b cannot render while
     * G2 refuses every social candidate unqualified, and THR's card recorded 8 passed-over items, all
     * gate G2, all social, including three Deadline exclusives. But adding it here broke the morning:
     *
     *   before  THR and andre-trungphan each planned on attempt 1
     *   after   THR failed TWICE, two model attempts each, every one
     *           "the model's answer did not match the required shape"
     *
     * Four calls, four unparseable answers, on the one workspace whose pack contains ⚠ UNVERIFIED
     * candidates. That is the failure shape {@link MORNING_MODEL}'s docblock warns about three times:
     * a reasoning model with more to weigh spends the completion budget thinking and returns
     * truncated JSON, which is indistinguishable from a bad answer.
     *
     * A47 News (prod) runs this same prompt at 08:30 Dubai, so the exception comes out until the
     * failure is understood — reverted first, diagnosed second. Do NOT re-add these lines without
     * measuring `finish_reason` and the reasoning-token spend on a pack that carries social
     * candidates. ENG-601 follow-up.
     */
    '  G3 freshness — published within the last 48 hours, or a standing utility explainer, or a',
    '     scheduled event. A running story needs a NEW development since our last post on it.',
    ...profile.g4,
    '  G5 not-a-repeat — not covered in the last 3 days unless there is a new development or a new',
    '     format for a story that did well. A correction of our own earlier post is ALWAYS surfaced.',
    '  G6 material-exists — enough separate, sourced facts for a 5-slide carousel (cover, three facts,',
    '     closer), or one genuine number for a single card. Pass over a thin story; never pad it.',
    '',
    'THE SCORES. Score every survivor 0-3 on each of:',
    `  P1 resident-impact  ${profile.p1}`,
    '  P2 buzz             trending, argued about, "everywhere", a viral clip exists',
    `  P3 diaspora         ${profile.p3}`,
    '  P4 depth            substance, several angles, explainer potential, "interesting"',
    '  P5 season           ties to the calendar beat or what the audience is doing this week',
    '  P6 saveability      a guide, list, timetable or explainer people keep or send on',
    '  P7 brand-fit        AI, business, strategic interest, positive local news',
    'WEEKDAY BAR: total at least 8 AND at least one of P1, P2, P3 at 2 or more.',
    'WEEKEND BAR (Saturday and Sunday): total at least 6 AND P5 + P6 at least 3 — evergreen, safe',
    'pieces score low on impact and buzz by design.',
    'Break ties by VARIETY: prefer the story that adds a bucket the last three days lack.',
    '',
    'THE FORMAT LADDER. Information density is the ladder; footage availability is the switch.',
    '  carousel     THE DEFAULT. slide_count = the cover + one slide per separate, sourced fact the story',
    '               carries + the closer, from 5 to 10. A guide with eight prices is 10; three facts is 5.',
    '  single_card  RARE, AT MOST ONE A DAY — only a price or rate update (fuel, gold, a currency), a',
    '               weather or traffic alert, or a final score. A new rule, service, route, deal or',
    '               announcement is a carousel. The complete fact on ONE card, then the brand end card',
    '               (2 slides). Give format_reason: one plain sentence on why one card is enough.',
    /**
     * ENG-603 (U9) — the video rungs come OFF the ladder while the sprint is carousel-only.
     *
     * Removed rather than described-then-forbidden. A ladder that lists `clip_reel` and then says
     * "but not this month" is a rule the model has to hold in two places, and the measured lesson
     * from ENG-601 is that a permission or prohibition stated away from the thing it governs loses.
     * If the format is not offered, there is nothing to refuse.
     *
     * ⚠ This is the ASK. The guarantee is `morning-validate.ts`'s downgrade — see the note there on
     * what `preferClipReel` cost by shipping as a prompt sentence alone.
     */
    ...(CAROUSEL_ONLY_SPRINT
      ? [
        'This newsroom is making CAROUSELS AND SINGLE CARDS ONLY at the moment. Do not propose a',
        'clip_reel or a video_brief; every story is one of the two formats above.',
      ]
      : [
        '  clip_reel    breaking or disaster news, or a trending controversy, WHERE A LICENSED CLIP',
        '               EXISTS. Only ever propose this with a footage_candidate_id from the pack.',
        '  video_brief  a rich story with enough material for a 45-90 second script — handed to a human',
        'AT MOST ONE clip_reel or video_brief in the whole day. The rest are carousels and single cards.',
      ]),
    '',
    'THE BUCKETS.',
    `  daily_brief      ${profile.buckets.daily_brief.definition}`,
    `  gcc_hustle       ${profile.buckets.gcc_hustle.definition}`,
    `  global_footprint ${profile.buckets.global_footprint.definition}`,
    `  local_flavor     ${profile.buckets.local_flavor.definition}`,
    'Prefer a day that is not all one bucket.',
    '',
    'THE REASON IS THE PRODUCT. Every pick carries one plain sentence a person reads and can',
    'disagree with, in the team\'s own language — "thousands of people drive that road every day",',
    '"people are arguing about this all over Instagram". NEVER quote a score in a reason. Never write',
    '"high engagement potential" or any other phrase that describes the decision instead of the story.',
    '',
    'RISK FLAG. Set risk_flag true, with a one-line risk_note, when ANY of these is true: the story',
    'rests on a single source; it sounds regulated (financial advice, medical, legal, visa rules with',
    'money attached); it touches a sensitive social or religious subject; it is a near-miss on the',
    'brand-safety gate; or it turns on a number nobody official has confirmed. A flagged piece is not',
    'rejected — it is held for a human if nobody answers the card.',
    '',
    'HEADLINES: at most 12 words, plain, no colons, no clickbait, no "here\'s why".',
    '',
    'THIN DAYS ARE REAL. If nothing clears the bar, set thin_day true with a plain reason and return',
    'no picks. Never pad the day to fill the slots.',
    '',
    'ONLY EVER NAME A candidate_id THAT APPEARS IN THE PACK. A pick whose id is not in the pack is',
    'discarded. The trending topics are CHATTER: they may tell you a story matters, but a pick must',
    'always be a numbered candidate, and a social link is never a source — including on a',
    '⚠ UNVERIFIED candidate, which tells you a story is happening and never proves it.',
    '',
    'Reply with a single JSON object and nothing else:',
    '{"thin_day": false, "thin_day_reason": null,',
    ' "picks": [{"candidate_id": "c3", "headline": "...", "angle": "...",',
    '   "bucket": "daily_brief", "format": "carousel", "slide_count": 6, "format_reason": null, "reason": "...",',
    '   "scores": {"p1":3,"p2":1,"p3":2,"p4":2,"p5":1,"p6":3,"p7":0},',
    '   "risk_flag": false, "risk_note": null, "footage_candidate_id": null}],',
    ' "backups": [ ... same shape ... ],',
    ' "rejected": [{"candidate_id": "c9", "gate": "G2", "reason": "..."}],',
    ' "parked": [{"candidate_id": "c11", "target_day": "Saturday", "reason": "..."}]}',
  ].join('\n')
}

/**
 * ENG-1025 — how this morning's candidates were sourced, said where the model reads them.
 *
 * In the USER prompt, not the system prompt: it changes every morning, and the system prompt is
 * pinned byte-for-byte to what A47 News runs (morning-prompt.test.ts). Kept to a few lines — a
 * longer prompt is how this morning once spent its budget thinking and returned truncated JSON.
 */
export function sourceModeLines(pack: Pick<MorningPack, 'sourceMode' | 'candidates'>): string[] {
  if (pack.sourceMode === 'feeds_fallback') {
    return ['Nothing on the watch list was reported by a major news outlet this morning, so every candidate comes from the news feeds.']
  }
  if (pack.sourceMode !== 'social_first') return []
  return [
    'SOCIAL-FIRST. Candidates marked [watch list] are what this brand\'s watched accounts are posting AND',
    'a reputable news outlet reported — prefer them. The rest come from the news feeds, the safety net:',
    'pick one for utility or breaking news, or when the watch list cannot fill the day.',
    // ENG-1025 follow-up (6 Oct): on A47 News's first morning the model kept the FEED copy of a story
    // the watch list also carried, and two of its watch-list rejections were unrecorded.
    'When a [watch list] candidate and a feed candidate are the same story, keep the [watch list] one.',
    'Every [watch list] candidate you do not pick or back up goes in "rejected" with its gate.',
    // ENG-1070 — a lifestyle or events story no news outlet covers, backed by two independent sites.
    'A [watch list] candidate backed by "two_independent_websites" has no news outlet behind it but two',
    'independent websites; it may be picked on the same gates — the client confirms the sites before it is made.',
  ]
}

/** The UAE rulebook — what every brand ran until ENG-642, and what A47 News runs today. */
export const MORNING_SYSTEM_PROMPT = morningSystemPrompt(UAE_REGION_PROFILE)

/**
 * The day's pack, as the user message.
 *
 * Client-typed content is wrapped; OUR OWN counts, ids and caps are not — wrapping a number we
 * computed would only teach the model to distrust the instruction it is part of.
 */
export function buildMorningUserPrompt(pack: MorningPack, options?: { retryErrors?: string[] }): string {
  return renderMorningUserPrompt(pack, options).text
}

/** ENG-1375 — what the size budget cut from this morning's prompt. Null when nothing was cut. */
export interface MorningPromptTrim {
  budget_chars: number
  full_chars: number
  final_chars: number
  summary_chars: number
  candidates_shown: number
  candidates_dropped: number
  chatter_shown: number
  chatter_dropped: number
}

interface PromptLimits {
  summaryChars: number
  candidatesMaxChars: number
  chatterMaxChars: number
}

interface RenderedPrompt {
  text: string
  candidates: { shown: number; dropped: number; chars: number }
  chatter: { shown: number; dropped: number }
}

/**
 * ENG-1375 — the user message under {@link MORNING_USER_PROMPT_MAX_CHARS}, and what was cut to fit.
 *
 * The budget is measured WITHOUT the retry's error list, so a repair attempt shows the model the same
 * candidates its first answer was about.
 */
export function renderMorningUserPrompt(
  pack: MorningPack,
  options?: { retryErrors?: string[] },
): { text: string; trim: MorningPromptTrim | null } {
  const full = renderPackSections(pack, {
    summaryChars: CANDIDATE_SUMMARY_CHARS,
    candidatesMaxChars: CANDIDATES_BLOCK_MAX_CHARS,
    chatterMaxChars: CHATTER_BLOCK_MAX_CHARS,
  })
  // Measured as the first attempt sends it: the sections plus the closing line.
  const closing = retrySection(undefined).length
  const budget = MORNING_USER_PROMPT_MAX_CHARS - closing
  let chosen = full
  if (full.text.length > budget) {
    const shortened: PromptLimits = {
      summaryChars: TRIMMED_SUMMARY_CHARS,
      candidatesMaxChars: CANDIDATES_BLOCK_MAX_CHARS,
      chatterMaxChars: TRIMMED_CHATTER_MAX_CHARS,
    }
    chosen = renderPackSections(pack, shortened)
    // A few passes, not one: `wrapUserContent` folds each entry's indented line breaks, so cutting N
    // characters from the raw entries shortens the prompt by less than N. The slack pays for the
    // "N not shown" line the first cut adds; the render never goes below MIN_CANDIDATES_SHOWN.
    for (
      let pass = 0;
      pass < 4 && chosen.text.length > budget && chosen.candidates.shown > MIN_CANDIDATES_SHOWN;
      pass += 1
    ) {
      const overflow = chosen.text.length - budget
      chosen = renderPackSections(pack, {
        ...shortened,
        candidatesMaxChars: chosen.candidates.chars - overflow - DROPPED_NOTE_SLACK_CHARS,
      })
    }
  }
  const trim: MorningPromptTrim | null = chosen === full
    ? null
    : {
      budget_chars: MORNING_USER_PROMPT_MAX_CHARS,
      full_chars: full.text.length + closing,
      final_chars: chosen.text.length + closing,
      summary_chars: TRIMMED_SUMMARY_CHARS,
      candidates_shown: chosen.candidates.shown,
      candidates_dropped: chosen.candidates.dropped,
      chatter_shown: chosen.chatter.shown,
      chatter_dropped: chosen.chatter.dropped,
    }
  return { text: chosen.text + retrySection(options?.retryErrors), trim }
}

function renderPackSections(pack: MorningPack, limits: PromptLimits): RenderedPrompt {
  const lines: string[] = []
  const candidates = { shown: 0, dropped: 0, chars: 0 }
  const chatter = { shown: 0, dropped: 0 }

  lines.push('## Today')
  lines.push(
    `${pack.calendar.weekday} ${pack.calendar.planDate}`
    + (pack.calendar.isWeekend ? ' — WEEKEND: use the weekend bar.' : ''),
  )
  if (pack.calendar.holidayNote) {
    lines.push(
      `Public holiday: ${pack.calendar.holidayNote}. People are off — service information and `
      + 'lighter pieces land, routine business news does not.',
    )
  }
  lines.push(`Propose AT MOST ${pack.maxPieces} pick(s) today, and UP TO ${MAX_BACKUPS} backups.`)
  // ENG-555. The number is a target and the gates are not negotiable, so the instruction says both.
  // Without this the model reads "up to 5" as a quota and reaches into stories it has already
  // decided against — precisely the list a client must never be offered a swap from.
  lines.push(
    'A backup is a story you would be content to publish INSTEAD of a pick, so it must clear every '
    + 'gate a pick clears. NEVER offer a story you also rejected. If fewer clear the gates, return '
    + 'fewer — a short list of safe stories is the correct answer and padding it is not.',
  )
  if (!pack.videoAllowed) {
    lines.push(
      'THIS WORKSPACE CANNOT PUBLISH VIDEO. Its compliance jurisdiction refuses every video at '
      + 'submission, so a clip_reel or a video_brief would be made and then blocked. Propose only '
      + 'carousel and single_card.',
    )
  } else if (pack.preferClipReel && pack.footage.some((clip) => clip.cleared)) {
    /**
     * ENG-561 — the first time `prefer_clip_reel` has ever reached the model.
     *
     * Only said when there is a CLEARED clip to say it about — `some(clip.cleared)`, which is the
     * same question `morning-validate.ts` asks before letting a reel stand. Gating on
     * `footage.length` instead would push the model toward a reel whose clip the validator then
     * refuses as unlicensed, buying exactly the recorded downgrade and worse carousel this branch
     * exists to avoid. Two predicates for one decision is how they drift apart.
     *
     * ⚠ The G4 carve-out is repeated here on purpose. The ladder offers "breaking or disaster news"
     * as prime reel material and G4 forbids "tragedy in plain reporting style and never as the
     * video" — a standing contradiction that did not matter while no workspace could make a reel at
     * all. This sentence is what makes reels reachable, so it is where the carve-out has to be
     * restated: a cleared Instagram account's clips are exactly the crash-and-fire UGC the gate is
     * about, and the model otherwise resolves the conflict toward the newest, most emphatic line.
     */
    lines.push(
      'THIS NEWSROOM PREFERS A REEL. When one of the licensed clips below genuinely carries a story '
      + 'you are picking, choose clip_reel over a carousel or a single card — a reel reaches far more '
      + 'people on this account. The day still gets AT MOST ONE video, so spend it on the story the '
      + 'footage actually fits, and leave a story that needs five slides of detail as a carousel. '
      + 'This does NOT loosen G4: a tragedy is reported plainly and is never the video, whatever '
      + 'footage exists. Name the clip with footage_candidate_id.',
    )
  } else if (!pack.preferClipReel) {
    /**
     * The OTHER position of the same switch, said out loud so the setup screen's promise is true:
     * "Off, everything is made as a carousel." A toggle that only speaks when ON is half-wired,
     * which is the shape being fixed here — and `morning-validate.ts` enforces this one too, so the
     * sentence is the ask and the downgrade is the guarantee.
     *
     * ⚠ Names `clip_reel` ONLY, and deliberately says nothing about `video_brief`. An earlier
     * wording ("propose only carousel and single_card") silenced that as well. A video brief is a
     * human hand-off, not something the compositor makes, and this switch is not about it.
     *
     * ⚠ `allow_video_brief` EXISTS IN THE SCHEMA AND NOTHING READS OR WRITES IT — no route, no
     * screen, no run. Do not reach for it as the control for that format; today there is none. It
     * is the same dead-setting shape this change was written to end, one field over.
     */
    lines.push(
      'THIS NEWSROOM DOES NOT WANT CLIP REELS. Whatever footage is available, do not propose '
      + 'clip_reel; those stories are carousels or single cards instead.',
    )
  }
  lines.push('')

  lines.push('## What this brand covers')
  lines.push(pack.guardrails.beat ? wrapUserContent('beat', pack.guardrails.beat) : '(not declared)')
  lines.push('')

  // ENG-1527 — what this client knows and cares about, so the picks suit them. Background only.
  if (pack.guardrails.knowledge) {
    lines.push('## What this client knows (background: use it to choose angles, never as a source or a fact)')
    lines.push(wrapUserContent('knowledge_brief', pack.guardrails.knowledge, pack.guardrails.knowledge.length))
    lines.push('')
  }

  if (pack.guardrails.offLimits.length > 0) {
    lines.push('## Off limits today (part of gate G4)')
    // OUR wording, from a fixed table keyed on the routine's booleans — not client text, so not
    // wrapped. The booleans that selected these lines are the client's; the sentences are ours.
    for (const line of pack.guardrails.offLimits) lines.push(`- ${line}`)
    lines.push('')
  }

  const brandRules = [
    ...pack.guardrails.bannedBeats.map((line) => `banned beat: ${line}`),
    ...pack.guardrails.redLines.map((line) => `red line: ${line}`),
    ...pack.guardrails.thingsWeNeverDo.map((line) => `never: ${line}`),
  ]
  if (brandRules.length > 0) {
    lines.push('## This brand\'s own standing rules')
    lines.push(wrapUserContent('brand_rules', brandRules.join('\n')))
    lines.push('')
  }

  // ENG-1824 — what the client rejected pieces for, as far as it is about WHICH stories to make. In the
  // user prompt: the system prompt is pinned to what A47 News runs.
  if (pack.guardrails.topicLessons && pack.guardrails.topicLessons.length > 0) {
    lines.push('## Lessons from this client\'s rejections (part of gate G0)')
    lines.push(
      'Reject under G0 any candidate these lessons rule out, with the lesson as the reason. A lesson '
      + 'only about how to WRITE a piece is the writer\'s: it never rules a story out here.',
    )
    lines.push(wrapUserContent('client_lessons', pack.guardrails.topicLessons.map((lesson) => `- ${lesson}`).join('\n')))
    lines.push('')
  }

  lines.push(`## Candidate stories (${pack.candidates.length})`)
  lines.push(...sourceModeLines(pack))
  if (pack.candidates.length === 0) {
    lines.push('(none — the feeds returned nothing in the last 48 hours)')
  } else {
    const rendered = renderUnderBudget(
      pack.candidates.map((candidate) => {
        const originated = candidate as OriginatedCandidate
        const agreement = agreementLine(originated.agreement)
        const sources = candidate.sources && candidate.sources.length > 1
          ? `    reported by: ${candidate.sources.map((source) => source.publisher).join(' and ')}`
          : null
        return [
          `[${candidate.id}] ${originated.origin === 'watch_list' ? '[watch list] ' : ''}${candidate.title}`,
          `    publisher: ${candidate.publisher} (${candidate.tier})`,
          ...(sources ? [sources] : []),
          ...(candidate.alsoTrending?.length ? [`    also trending on: ${candidate.alsoTrending.join(', ')}`] : []),
          `    published: ${candidate.publishedAt ?? 'unknown'}`,
          candidate.summary
            ? `    summary: ${candidate.summary.slice(0, limits.summaryChars)}`
            : '    summary: (none)',
          // ENG-601 — why it ranked where it did, when watched accounts backed it.
          ...(agreement ? [`    watched accounts: ${agreement}`] : []),
          /**
           * ENG-606 — the ⚠ UNVERIFIED annotation that stood here is GONE, with the candidates it
           * described. `applySocialOrigin` no longer makes an unreported watch-list story a
           * candidate, so no entry in this block can be one.
           *
           * It said "It may be proposed", and gate G2 — two hundred lines above, in the rules
           * applied first — said a social post FAILS with no exception. The gate won every time:
           * three production runs, every social candidate refused, one client shown a blank day
           * over three Deadline exclusives. Stating the exception on G2 instead broke the morning
           * outright (PR #876, reverted as #877).
           *
           * A permission written on an ITEM does not override a prohibition written on the GATE.
           * The stories are shown on the card now, and the model is never asked about them.
           */
        ].join('\n')
      }),
      limits.candidatesMaxChars,
      MIN_CANDIDATES_SHOWN,
    )
    lines.push(wrapUserContent('candidates', rendered.text, CANDIDATES_BLOCK_MAX_CHARS))
    if (rendered.dropped > 0) {
      lines.push(
        `(${rendered.dropped} older candidate(s) are not shown — the newest ${rendered.shown} are above.)`,
      )
    }
    candidates.shown = rendered.shown
    candidates.dropped = rendered.dropped
    // `renderUnderBudget`'s own measure: every entry plus its newline.
    candidates.chars = rendered.text.length + 1
  }
  lines.push('')

  lines.push(`## Chatter (${pack.leads.length}) — NEVER a source`)
  if (pack.leads.length === 0) {
    // ENG-558 widened this block's producers from one to two, so the empty sentence had to stop
    // naming only the scans: a workspace that watches accounts and runs no scan would have been
    // told the scans were quiet, which is true and answers a question nobody asked.
    lines.push('(nothing came back from the trending scans or the watched accounts)')
  } else {
    const rendered = renderUnderBudget(
      pack.leads.map(
        (lead) => `${lead.platform} #${lead.rank}: ${lead.topic} — ${lead.whyTrending} (${lead.traction})`,
      ),
      limits.chatterMaxChars,
    )
    lines.push(wrapUserContent('chatter', rendered.text, limits.chatterMaxChars))
    if (rendered.dropped > 0) {
      lines.push(`(${rendered.dropped} further piece(s) of chatter are not shown.)`)
    }
    chatter.shown = rendered.shown
    chatter.dropped = rendered.dropped
    lines.push(
      'Use these only to judge how much people care about a candidate above. A pick must still be '
      + 'one of the numbered candidates.',
    )
    // ENG-558. Said explicitly because a watched account's post READS like a story — it has a
    // headline's shape and a real publisher's name on it — in a way a trending topic does not, and
    // the temptation to treat it as a candidate is correspondingly stronger.
    lines.push(
      'An `instagram_watch` line is a post by an account this client WATCHES. It tells you what a '
      + 'competitor covered and how it landed. It is not a story you may pick: it has no publisher '
      + 'we can check and no facts we can stand behind. If it points at something real, find that '
      + 'story among the numbered candidates and pick THAT.',
    )
  }
  lines.push('')

  lines.push(`## Licensed footage available (${pack.footage.length})`)
  if (pack.footage.length === 0) {
    lines.push('(none — do NOT propose a clip_reel today)')
  } else {
    const rendered = renderUnderBudget(
      pack.footage.map(
        (clip) =>
          `[${clip.id}] @${clip.account} — ${clip.caption.slice(0, FOOTAGE_CAPTION_CHARS)}`
          + ` (posted ${clip.postedAt ?? 'unknown'})`,
      ),
      FOOTAGE_BLOCK_MAX_CHARS,
    )
    lines.push(wrapUserContent('footage', rendered.text, FOOTAGE_BLOCK_MAX_CHARS))
    if (rendered.dropped > 0) {
      // The candidates and chatter blocks both say what they left out; this one silently did not.
      // 5 accounts x 8 reels is 40 clips at ~230 chars each — roughly 9,000 against a 6,000 budget,
      // so the overflow is the NORMAL case once a client clears a few accounts (A47 fetched 24).
      // The header above still counts every clip, so without this the model is told N exist while
      // being shown fewer AND pushed to name one — an invitation to cite an id it half-remembers,
      // which `morning-validate.ts` then discards as a hallucination.
      lines.push(
        `(${rendered.dropped} further clip(s) are not shown — only the ${rendered.shown} above may be named.)`,
      )
    }
  }
  lines.push('')

  // ENG-1504 — it includes what the brand posted on its own Instagram outside the Workbench.
  lines.push('## What we already published in the last 3 days, here or on our own Instagram (gate G5)')
  lines.push(
    pack.recentOutput.length > 0
      ? wrapUserContent('recent_output', pack.recentOutput.join('\n'))
      : '(nothing)',
  )
  lines.push('')

  lines.push('## What we already PROPOSED in the last 7 days (gate G5)')
  lines.push(
    pack.recentPicks.length > 0
      ? wrapUserContent('recent_picks', pack.recentPicks.join('\n'))
      : '(nothing)',
  )
  lines.push('')

  return { text: lines.join('\n'), candidates, chatter }
}

function retrySection(retryErrors: readonly string[] | undefined): string {
  const lines: string[] = []
  if (retryErrors && retryErrors.length > 0) {
    /**
     * The retry's only difference. The errors are OUR OWN validator's messages, appended verbatim —
     * a paraphrase would describe a different failure, and the model cannot fix what it is told
     * imprecisely. One retry, then the plan fails: a second identical rejection is not a
     * transient fault, and burning three completions on it costs the morning.
     */
    lines.push('## YOUR PREVIOUS ANSWER WAS REJECTED')
    lines.push('Fix exactly these and answer again in the same JSON shape:')
    for (const error of retryErrors.slice(0, 20)) lines.push(`- ${error}`)
    lines.push('')
  }

  lines.push('Produce the plan now. JSON only.')
  return `\n${lines.join('\n')}`
}

/**
 * Join entries newline-separated, dropping WHOLE trailing entries once the budget is reached.
 *
 * The alternative — letting `sanitizeForPrompt` cut the joined string — truncates mid-entry, and a
 * half-written candidate still carries a readable `[c37]` id the model can name. This drops from the
 * end, so the newest stories (which the pack orders first) are the ones that survive.
 */
export function renderUnderBudget(
  entries: readonly string[],
  maxChars: number,
  /** ENG-1375 — kept whatever the budget says. */
  minEntries = 0,
): { text: string; shown: number; dropped: number } {
  const kept: string[] = []
  let used = 0
  for (const entry of entries) {
    const cost = entry.length + 1
    if (used + cost > maxChars && kept.length >= minEntries) break
    kept.push(entry)
    used += cost
  }
  return { text: kept.join('\n'), shown: kept.length, dropped: entries.length - kept.length }
}
