/**
 * ENG-2015 part 4, step 1 — the free plan check. A finished video plan in; the problems check_ad would
 * fail or warn on that are already visible in the plan, before any money is spent. No AI call, no cost.
 *
 * Each rule follows a question in the check_ad prompt (`AD_REVIEW_SYSTEM` in `ad-review.ts`; the Reel
 * questions are `REEL_REVIEW_SYSTEM` in PR 2452), so a plan that passes here is not failed by check_ad
 * for something the plan already showed. check_ad still judges the video; this only reads the plan.
 *
 * One automatic fix, and only one: a beat where someone speaks but no caption shows gets its spoken line
 * as the caption (production, 12 Nov: no captions 0:03–0:15 while she speaks). Everything else is reported.
 *
 * The Reel rules (promise, pacing, send, loop) only warn until a Reel test set proves them (Ken, 12 Nov),
 * the same status PR 2452 gives them in check_ad.
 */

import { AD_DURATION_MIN, REEL_DURATION_MAX, REEL_DURATION_MIN, adTemplateMaxSec, findAdTemplate, type AdTemplate } from '@/lib/ads/ad-templates'
import type { AdCheckId } from '@/lib/ads/ad-review-checks'
import { CLAIM_WORDS_PLAIN, plannedProofShots } from '@/lib/ads/ad-review-proof'
import { shotActionsFromPrompt } from '@/lib/ads/ad-review-trace'
import type { AdPlan, AdPlanBeat } from '@/lib/ads/plan-ad'

/**
 * The check_ad check each issue matches. Ad ids are `AD_CHECK_IDS`. The Reel ids (promise, pacing,
 * send, loop) are the ones PR 2452 adds to check_ad for Reels; they are not on staging yet.
 */
export type PlanCheckId = AdCheckId | 'promise' | 'pacing' | 'send' | 'loop'

export type PlanCheckIssue = {
  check: PlanCheckId
  /** `fail`: check_ad would most likely fail this. `warn`: worth a look, not a fail. */
  severity: 'fail' | 'warn'
  /** Where it happens, as "0:03–0:06". Empty for the whole plan. */
  at: string
  /** The beat's index in `plan.beats` before any fix. */
  beat?: number
  problem: string
  fix: string
  /** True when the plan check already fixed it in this plan. */
  fixed?: true
}

export type PlanCheck = { pass: boolean; issues: PlanCheckIssue[] }

export type PlanCheckOptions = {
  /** ENG-2399: the plan is built on custom shots, so a Reel's captions come from the shots' on-screen text. */
  customShots?: boolean
  /** The brief's offer: how the offer is found in a cut-down or an offer-first hook. */
  offer?: string
  /**
   * ENG-2381: the brief's claim. The claim (or with H2 the offer) captions the hook while the hook line is
   * said, by design, so that one mismatch warns instead of failing.
   */
  claim?: string
  /**
   * The brand's caption bans (emoji, hashtags, exclamation marks), already applied to the plan's own
   * captions. The fix applies them to a spoken line before it becomes a caption, so the check reports
   * the captions the brand will really get. A line with nothing left is reported, not "fixed".
   */
  cleanCaption?: (text: string) => string
}

/** check_ad's hook question: the first 3 seconds (an ad). A Reel's hook is due by 2 s. */
export const PLAN_CHECK_HOOK_BY_SEC = { ad: 3, reel: 2 } as const
/** A Reel promise is due by 5 s, and nothing may run longer than 5 s without a change. */
export const PLAN_CHECK_REEL_PROMISE_BY_SEC = 5
export const PLAN_CHECK_REEL_MAX_BEAT_SEC = 5
/** check_ad: captions "for most of the video". */
export const PLAN_CHECK_CAPTION_SHARE = 0.5
/**
 * ENG-2285: this many beats with no caption warn in an ad, even when most of it is captioned. check_ad's
 * captions check warns on such a video, so the plan says so before anything is paid for.
 */
export const PLAN_CHECK_UNCAPTIONED_BEATS = 2
/** The brief fields a template can put on screen, in the order a fix names them, with how a fix says them. */
const CAPTION_FIELDS = { hook: 'a hook line', problem: 'a problem', claim: 'a claim', offer: 'an offer', cta: 'a call to action' } as const
/** The caption speed rule in `AD_CAPTION_PLACEMENT`: 10 words a second at most. */
export const PLAN_CHECK_MAX_WORDS_PER_SEC = 10
/**
 * A caption piece of the fix: at most two lines of the burn-in's wrap (`wrapCaption` in
 * `burn-ad-captions.ts` wraps past 32 characters onto a second line), and at least 1 s on screen.
 */
const CAPTION_MAX_CHARS = 64
const CAPTION_MIN_SEC = 1

const tenths = (value: number) => Math.round(value * 10) / 10
const words = (text: string) => text.split(/\s+/).filter(Boolean)
const said = (beat: AdPlanBeat) => Boolean(beat.line?.trim())
const shown = (beat: AdPlanBeat) => Boolean(beat.onScreen?.trim())
const hasWords = (beat: AdPlanBeat) => said(beat) || shown(beat)

function clock(sec: number): string {
  const whole = tenths(sec)
  const minutes = Math.floor(whole / 60)
  const seconds = whole - minutes * 60
  const text = Number.isInteger(seconds) ? String(seconds).padStart(2, '0') : seconds.toFixed(1).padStart(4, '0')
  return `${minutes}:${text}`
}

const span = (startSec: number, endSec: number) => `${clock(startSec)}–${clock(endSec)}`

/** Splits a spoken line into caption pieces: by sentence, then any piece over two lines in half, by words. */
export function captionPieces(line: string): string[] {
  const sentences = line.replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).filter(Boolean)
  const pieces: string[] = []
  const add = (piece: string) => {
    const list = words(piece)
    if (piece.length <= CAPTION_MAX_CHARS || list.length < 2) {
      pieces.push(piece)
      return
    }
    const half = Math.ceil(list.length / 2)
    add(list.slice(0, half).join(' '))
    add(list.slice(half).join(' '))
  }
  sentences.forEach(add)
  return pieces
}

/**
 * The fix: the beat keeps its timing and job, and is split into one beat per caption piece, timed by
 * words, so the burn-in step (which reads `beats[].onScreen`) shows each piece while it is said.
 * A beat too short for every piece to stay up 1 s shows the whole line instead.
 */
function captionedFromLine(beat: AdPlanBeat, line: string): AdPlanBeat[] {
  const pieces = captionPieces(line)
  const length = beat.endSec - beat.startSec
  if (pieces.length <= 1 || length / pieces.length < CAPTION_MIN_SEC) return [{ ...beat, onScreen: line }]
  const total = pieces.reduce((sum, piece) => sum + words(piece).length, 0)
  let elapsed = 0
  return pieces.map((piece, index) => {
    const startSec = index === 0 ? beat.startSec : tenths(beat.startSec + (elapsed / total) * length)
    elapsed += words(piece).length
    const endSec = index === pieces.length - 1 ? beat.endSec : tenths(beat.startSec + (elapsed / total) * length)
    return { ...beat, startSec, endSec, line: piece, onScreen: piece }
  })
}

function captionsOf(beats: readonly AdPlanBeat[]): AdPlan['captions'] {
  return beats.filter(shown).map((beat) => ({ startSec: beat.startSec, endSec: beat.endSec, text: beat.onScreen as string }))
}

/** The longest stretch with no caption, for the captions issue. */
function longestGap(beats: readonly AdPlanBeat[], durationSec: number): { startSec: number; endSec: number } {
  let best = { startSec: 0, endSec: 0 }
  let from = 0
  for (const beat of [...beats.filter(shown), { startSec: durationSec, endSec: durationSec } as AdPlanBeat]) {
    if (beat.startSec - from > best.endSec - best.startSec) best = { startSec: from, endSec: beat.startSec }
    from = Math.max(from, beat.endSec)
  }
  return best
}

/** "a", "a and b", "a, b and c". */
const listed = (items: readonly string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)

/**
 * ENG-2285: the brief fields that would caption these beats. Each beat is matched to the template's
 * beats with the same job; a `{field}` in their on-screen text is a caption the brief left empty.
 */
function captionFieldsFor(template: AdTemplate | null, bare: readonly AdPlanBeat[]): string[] {
  if (!template) return []
  const templateBeats = [...template.beats, ...(template.long ?? [])]
  const wanted = new Set<string>()
  for (const beat of bare) {
    for (const own of templateBeats.filter((candidate) => candidate.job === beat.job)) {
      for (const [, field] of (own.onScreen ?? '').matchAll(/\{(\w+)\}/g)) wanted.add(field)
    }
  }
  return Object.keys(CAPTION_FIELDS).filter((field) => wanted.has(field))
}

/** ENG-2285: the fix for beats with no caption in an ad: the brief fields that fill them, else a template or shots. */
function uncaptionedFix(template: AdTemplate | null, bare: readonly AdPlanBeat[], silent: boolean): string {
  const fields = captionFieldsFor(template, bare)
  const story = silent ? ' Nobody speaks in this ad, so its captions carry it.' : ''
  if (!fields.length) return `Pass shots with on-screen text, or pick a template with more on-screen text.${story}`
  const named = fields.map((field) => CAPTION_FIELDS[field as keyof typeof CAPTION_FIELDS])
  const each = fields.length > 1 ? 'each one is' : 'it is'
  return `Give ${listed(named)} in the brief: ${each} a caption here.${story}`
}

/** Lower-case words, punctuation and quotes gone, so "Tilt it." and "tilt it" are the same words. */
const plainWords = (text: string) =>
  words(text.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}'&$%£€\s-]/gu, ' ').replace(/(^|\s)['-]+|['-]+(?=\s|$)/g, ' '))

/**
 * ENG-2381: the spoken line and the caption say the same words when one holds every word of the other
 * (a caption may be the short form of the line). check_ad's caption accuracy fails anything else.
 */
export function captionMatchesLine(caption: string, line: string): boolean {
  const shownWords = plainWords(caption)
  const saidWords = plainWords(line)
  if (shownWords.length === 0 || saidWords.length === 0) return true
  const inLine = new Set(saidWords)
  const inCaption = new Set(shownWords)
  return shownWords.every((word) => inLine.has(word)) || saidWords.every((word) => inCaption.has(word))
}

/** ENG-2381: a placeholder that came back empty: "Three: ." or a "{offer}" left in the text. */
export function emptyPlaceholderIn(text: string): string | null {
  const numbered = text.match(/(?:^|[.!?]\s+)((?:One|Two|Three):)\s*(?:[.!?]+|$)/i)
  if (numbered) return numbered[1]
  return text.match(/\{\w+(?:\|[^}]*)?\}/)?.[0] ?? null
}

/** The text of the plan the viewer sees or hears, for "does the offer show up anywhere". */
const planText = (beats: readonly AdPlanBeat[]) => beats.map((beat) => `${beat.line ?? ''} ${beat.onScreen ?? ''}`).join(' ').toLowerCase()

/**
 * Runs the plan check on a video plan. Returns the plan with the one safe fix applied (beats and
 * captions) and the result. The brief's offer, when given, is how the offer is found in a cut-down
 * or an offer-first hook, where no beat is called "offer".
 */
export function checkAdPlan(plan: AdPlan, options: PlanCheckOptions = {}): { plan: AdPlan; planCheck: PlanCheck } {
  const issues: PlanCheckIssue[] = []
  const reel = plan.mode === 'reel'
  const clean = options.cleanCaption ?? ((text: string) => text)
  const spokenCaption = (beat: AdPlanBeat) => clean((beat.line ?? '').trim()).trim()

  // 1. Speech with no caption (check_ad: captions). The one automatic fix.
  const beats: AdPlanBeat[] = []
  // H2 (offer first) puts the offer over the hook and leaves the spoken offer beat uncaptioned on
  // purpose, so the offer is never shown twice. That beat is reported, not changed.
  const hookCaption = (plan.beats[0]?.onScreen ?? '').trim().toLowerCase()
  const offerShownOnHook = (beat: AdPlanBeat) => beat.job === 'offer' && hookCaption !== '' && spokenCaption(beat).toLowerCase().includes(hookCaption)
  plan.beats.forEach((beat, index) => {
    if (!said(beat) || shown(beat)) {
      beats.push(beat)
      return
    }
    if (plan.hookPattern?.id === 'H2' && offerShownOnHook(beat)) {
      issues.push({
        check: 'captions',
        severity: 'warn',
        at: span(beat.startSec, beat.endSec),
        beat: index,
        problem: 'The offer is said here with no caption, because H2 already shows it over the hook.',
        fix: 'Leave it, or pick another hook pattern to caption the offer where it is said.',
      })
      beats.push(beat)
      return
    }
    const caption = spokenCaption(beat)
    if (!caption) {
      // The line is only text this brand bans from captions, so there is nothing to show.
      issues.push({
        check: 'captions',
        severity: 'fail',
        at: span(beat.startSec, beat.endSec),
        beat: index,
        problem: `The ${beat.job} beat is spoken but shows no caption, and its spoken line is only text this brand's lessons remove from captions.`,
        fix: 'Give this beat a spoken line with words, or on-screen text in the brief.',
      })
      beats.push(beat)
      return
    }
    issues.push({
      check: 'captions',
      severity: 'fail',
      at: span(beat.startSec, beat.endSec),
      beat: index,
      problem: `The ${beat.job} beat is spoken but shows no caption, so it does not work with the sound off.`,
      fix: 'Its spoken line is now its caption.',
      fixed: true,
    })
    beats.push(...captionedFromLine(beat, caption))
  })

  const claimText = clean(options.claim ?? '').trim()
  const offerCaption = plan.hookPattern?.id === 'H2' ? clean(options.offer ?? '').trim() : ''
  // 1b. ENG-2381: what is said and what is shown must match (check_ad: caption_match), and no line or
  // caption may say an empty placeholder ("Three: ." with no offer).
  beats.forEach((beat) => {
    const at = span(beat.startSec, beat.endSec)
    const beatIndex = plan.beats.findIndex((own) => own.startSec <= beat.startSec && beat.startSec < own.endSec)
    const where = beatIndex >= 0 ? { beat: beatIndex } : {}
    for (const [check, text] of [['caption_match', beat.line], ['captions', beat.onScreen]] as const) {
      const empty = text ? emptyPlaceholderIn(text) : null
      if (!empty) continue
      issues.push({
        check,
        severity: 'fail',
        at,
        ...where,
        problem: `"${text?.trim()}" has an empty placeholder (${empty}), so it says nothing there.`,
        fix: 'Give the missing field in the brief, or leave that line out.',
      })
      break
    }
    if (!said(beat) || !shown(beat)) return
    if (captionMatchesLine(beat.onScreen as string, beat.line as string)) return
    // The claim, or with H2 the offer, captions the hook while the hook line is said. That is by design.
    const briefOnHook = beat.job === 'hook' && [claimText, offerCaption].some((text) => text !== '' && captionMatchesLine(beat.onScreen as string, text))
    issues.push({
      check: 'caption_match',
      severity: briefOnHook ? 'warn' : 'fail',
      at,
      ...where,
      problem: `The caption "${(beat.onScreen as string).trim()}" does not match the spoken line "${(beat.line as string).trim()}", so check_ad's caption accuracy ${briefOnHook ? 'may flag it' : 'fails'}.`,
      fix: briefOnHook
        ? 'The brief’s claim or offer captions the hook while the hook line is said. To match them, say that caption as the hook line.'
        : 'Say the caption, or give the shot a spoken line that holds its caption’s words.',
    })
  })

  // 2. Captions for most of the video (check_ad: captions). ENG-2285: in an ad, the fix names the brief
  // fields that would caption the bare beats, and 2 or more bare beats warn even when most of it is captioned.
  const template = findAdTemplate(plan.template.id)
  const captioned = beats.filter(shown).reduce((sum, beat) => sum + (beat.endSec - beat.startSec), 0)
  const bare = beats.filter((beat) => !shown(beat))
  const silent = !beats.some(said)
  const bareList = bare.map((beat) => `${beat.job} ${span(beat.startSec, beat.endSec)}`).join(', ')
  if (captioned < plan.durationSec * PLAN_CHECK_CAPTION_SHARE) {
    const gap = longestGap(beats, plan.durationSec)
    issues.push({
      check: 'captions',
      severity: 'fail',
      at: span(gap.startSec, gap.endSec),
      problem: `Captions show for ${tenths(captioned)} of ${plan.durationSec} s. check_ad wants them for most of the video.${reel ? '' : ` No caption on: ${bareList}.`}`,
      fix: reel && options.customShots
        ? 'Give the shots on-screen text: each shot’s onScreen is its caption. If the brand’s caption rules took lines out, check those rules.'
        : reel
        ? 'Give a problem in the brief: a Reel shows it on screen after the promise. If the brand’s caption rules took lines out, check those rules.'
        : uncaptionedFix(template, bare, silent),
    })
  } else if (!reel && bare.length >= PLAN_CHECK_UNCAPTIONED_BEATS) {
    issues.push({
      check: 'captions',
      severity: 'warn',
      at: span(bare[0].startSec, bare[bare.length - 1].endSec),
      problem: `${bare.length} beats show no caption (${bareList}), so check_ad may warn that parts of the ad do not work with the sound off.`,
      fix: uncaptionedFix(template, bare, silent),
    })
  }
  beats.forEach((beat) => {
    const length = beat.endSec - beat.startSec
    const count = shown(beat) ? words(beat.onScreen as string).length : 0
    if (count && length > 0 && count / length > PLAN_CHECK_MAX_WORDS_PER_SEC) {
      issues.push({
        check: 'captions',
        severity: 'warn',
        at: span(beat.startSec, beat.endSec),
        problem: `The caption "${beat.onScreen}" runs ${Math.round(count / length)} words a second, too fast to read.`,
        fix: 'Shorten the caption or make the ad longer.',
      })
    }
  })

  // 3. A hook in the opening (check_ad: hook). An ad by 3 s; a Reel needs on-screen text by 2 s.
  const hookBy = PLAN_CHECK_HOOK_BY_SEC[reel ? 'reel' : 'ad']
  const opening = beats.filter((beat) => beat.startSec < hookBy)
  if (!opening.some(reel ? shown : hasWords)) {
    issues.push({
      check: 'hook',
      severity: 'fail',
      at: span(0, hookBy),
      problem: reel ? 'No on-screen text in the first 2 seconds.' : 'Nothing is said or shown as text in the first 3 seconds.',
      fix: 'Give a hook line or a claim from the brief, or pick a hook pattern (H1–H9).',
    })
  } else if (plan.missing.includes('hook')) {
    issues.push({
      check: 'hook',
      severity: 'warn',
      at: span(0, hookBy),
      problem: 'The hook line is a stand-in, not the brand’s own.',
      fix: 'Give a hook line or a claim from the brief.',
    })
  }

  // 4. Length in the template’s or the mode’s range (check_ad: length).
  const [min, max] = reel ? [REEL_DURATION_MIN, REEL_DURATION_MAX] : [AD_DURATION_MIN, template ? adTemplateMaxSec(template) : plan.durationSec]
  if (plan.durationSec < min || plan.durationSec > max) {
    issues.push({
      check: 'length',
      severity: 'fail',
      at: '',
      problem: `${plan.durationSec} s is outside ${min}–${max} s for ${reel ? 'a Reel' : plan.template.name}.`,
      fix: `Plan it at ${min}–${max} s.`,
    })
  }

  if (reel) {
    // 5. Reel: a promise by 5 s, a send line, a loop ending, no beat over 5 s, a late payoff.
    const promise = beats.find((beat) => beat.job === 'promise' && hasWords(beat))
    if (!promise || promise.startSec >= PLAN_CHECK_REEL_PROMISE_BY_SEC) {
      issues.push({
        check: 'promise',
        severity: 'warn',
        at: span(0, PLAN_CHECK_REEL_PROMISE_BY_SEC),
        problem: 'Nothing tells the viewer by 5 s what they get if they keep watching.',
        fix: 'Give a promise line in the brief.',
      })
    }
    if (!beats.some((beat) => beat.job === 'send' && hasWords(beat))) {
      issues.push({ check: 'send', severity: 'warn', at: '', problem: 'No line gives a reason to send it to someone.', fix: 'Give a send line in the brief.' })
    }
    const last = beats[beats.length - 1]
    if (last?.job !== 'loop') {
      issues.push({
        check: 'loop',
        severity: 'warn',
        at: last ? span(last.startSec, last.endSec) : '',
        problem: 'The last beat does not loop back to the opening shot.',
        fix: 'End on the same framing as the first shot.',
      })
    }
    beats.forEach((beat) => {
      if (beat.endSec - beat.startSec > PLAN_CHECK_REEL_MAX_BEAT_SEC) {
        issues.push({
          check: 'pacing',
          severity: 'warn',
          at: span(beat.startSec, beat.endSec),
          problem: `The ${beat.job} beat runs ${tenths(beat.endSec - beat.startSec)} s with no change.`,
          fix: 'Split it so something changes at least every 5 seconds.',
        })
      }
    })
    const payoff = beats.find((beat) => beat.job === 'payoff')
    if (!payoff || payoff.startSec < plan.durationSec / 2) {
      issues.push({
        check: 'payoff',
        severity: 'warn',
        at: payoff ? span(payoff.startSec, payoff.endSec) : '',
        problem: 'The best moment is not in the second half.',
        fix: 'Keep the payoff late, after the rehook.',
      })
    }
  } else {
    // 6. Ad: an offer and a call to action (check_ad: offer, cta).
    const offerText = (options.offer ?? '').replace(/\s+/g, ' ').trim().toLowerCase()
    const offerSaid = offerText !== '' && planText(beats).includes(offerText)
    const offerBeat = beats.find((beat) => beat.job === 'offer' && hasWords(beat))
    if (!offerSaid && !offerBeat) {
      issues.push({
        check: 'offer',
        severity: 'fail',
        at: '',
        problem: 'No beat says what is on offer or why to buy.',
        fix: 'Give an offer in the brief (a deal, a price from the product page or a benefit).',
      })
    } else if (plan.missing.includes('offer')) {
      issues.push({
        check: 'offer',
        severity: 'warn',
        at: offerBeat ? span(offerBeat.startSec, offerBeat.endSec) : '',
        problem: 'The brief gave no offer, so the offer beat has no deal in it.',
        fix: 'Give an offer in the brief.',
      })
    }
    if (!beats.some((beat) => beat.job === 'cta' && hasWords(beat))) {
      issues.push({ check: 'cta', severity: 'fail', at: '', problem: 'No beat tells the viewer what to do next.', fix: 'Give a call to action in the brief.' })
    }
  }

  // 7. Ad: a shot meant to prove something (check_ad: proof, ENG-2379). Always a warning, never a fail:
  // AI video often gets these wrong, and an AI-made demonstration is a made-up demo under ad rules.
  if (!reel) {
    const actions = shotActionsFromPrompt(plan.prompt, beats)
    for (const proof of plannedProofShots(beats.map((beat, index) => ({ ...beat, action: actions[index] })))) {
      issues.push({
        check: 'proof',
        severity: 'warn',
        at: span(proof.startSec, proof.endSec),
        beat: proof.shot - 1,
        problem: `Shot ${proof.shot} is meant to prove ${CLAIM_WORDS_PLAIN[proof.claim]}. AI video often gets this wrong, and an AI-made demonstration is a made-up demo under ad rules.`,
        fix: 'Film this shot for real, or look at its last frame yourself before the ad runs.',
      })
    }
  }

  const pass = !issues.some((issue) => issue.severity === 'fail' && !issue.fixed)
  return { plan: { ...plan, beats, captions: captionsOf(beats) }, planCheck: { pass, issues } }
}

/** One note per issue, in `notes`. Starts with "Plan check" so a reader can tell them apart. */
export function planCheckNotes(planCheck: PlanCheck): string[] {
  return planCheck.issues.map((issue) => {
    const where = issue.at ? ` (${issue.at})` : ''
    const label = issue.fixed ? 'Plan check fixed' : `Plan check ${issue.severity}`
    return `${label}, ${issue.check}${where}: ${issue.problem} ${issue.fixed ? '' : 'Fix: '}${issue.fix}`
  })
}
