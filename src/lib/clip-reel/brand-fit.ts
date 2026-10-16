/**
 * ENG-1171 — brand fit, judged on what the video SHOWS (Andre, 9 Oct: "the most important thing is
 * that the video is relevant and suitable to the client brand, and that it is viral and trending").
 *
 * The verdict rides on the reel watch call (`watchReel` with `brandFit`): the model is already
 * watching the clip to find its trim, so asking it whether the clip fits the brand costs no second
 * video upload. The brief is the brand's own standing rules, word for word as the morning model
 * reads them, plus the region's G4 safety lines.
 *
 * ── No beat is never "anything goes" ──
 * A brand that declared no beat is judged against its profile (the voice brief from its House Lens,
 * its audience). With neither, only clips plainly of interest to the brand's audience fit.
 *
 * ── Fails closed ──
 * A missing or unreadable verdict is "not judged", which the hunt treats as unfit: a video nobody
 * could check against the brand is never offered.
 */
import { z } from 'zod'

import { ROUTINE_OFF_LIMITS_PREFIX } from '@/lib/editorial/off-limits'

export const BRAND_FIT_HARD_RULES = ['advert', 'accident', 'crime', 'death', 'disaster', 'not_the_story'] as const
export type BrandFitHardRule = (typeof BRAND_FIT_HARD_RULES)[number]
/** The rules a brand's own clips are judged on; "not_the_story" is only for a story the operator chose. */
const BEAT_HARD_RULES = BRAND_FIT_HARD_RULES.filter((r) => r !== 'not_the_story')
const hardRuleChoices = (rules: readonly string[]) => 'hard_rule is one of "none", ' + rules.map((r) => `"${r}"`).join(', ') + '.'

/** A clip must score at least this (0–10) on brand fit to be offered. */
export const BRAND_FIT_MIN_SCORE = 6
const PROFILE_MAX_CHARS = 1_500

export interface BrandFitBrief {
  brandName: string
  /** The declared beat; null when the brand declared none. */
  beat: string | null
  /** The no-beat fallback: the brand's voice brief / profile, bounded. */
  profile: string | null
  /** Who the brand writes for, e.g. "UAE residents". */
  audience: string
  /** The region's G4 brand-safety lines, as the morning model reads them. */
  regionLines: string[]
  offLimits: string[]
  bannedBeats: string[]
  redLines: string[]
  thingsWeNeverDo: string[]
  /**
   * ENG-1182 — a chat reel searched for a story: the clip must SHOW that story. (A morning clip's
   * story was matched when it was picked.) Absent for a link the operator pasted.
   */
  story?: string | null
  /**
   * ENG-1182 — the operator pasted this video themselves (Andre, 10 Oct): it is not judged on the
   * brand's beat, only on the hard rules and the brand's own red lines.
   */
  operatorChose?: boolean
  /**
   * ENG-1269 — a style-matched video's story, named by the operator in chat: the topic is their call
   * (never judged on the beat), but the clip must show that story. Sensitive stories are allowed
   * (Andre, 13 Oct) as long as the clip shows no injured or dead people.
   */
  storyChosen?: boolean
  /**
   * A style-matched video's PASTED clip (Andre, 14 Oct): a company's own promo or launch video is
   * used, flagged for a person to check ("promo"); and the brand's banned beats do not block it (the
   * operator chose the topic and the clip; T10's "Founder profiles" refused a founder's launch demo).
   * Red lines and the safety rules still apply. Andre, 15 Oct: the brand's off-limits topics (T10:
   * party politics, refusing a pasted Anwar talk) no longer refuse it either: they are named, so the
   * plan card flags the clip for a person to check. Searched clips and chat-reel reposts are unchanged.
   */
  styledPaste?: boolean
}

export interface BrandFitVerdict {
  fits: boolean
  /** 0–10: how well the clip fits this brand. */
  score: number
  /** One plain sentence: why it fits, or the rule it fails. Shown on the card. */
  reason: string
  hardRule: BrandFitHardRule | null
  /** 0–10: how likely people watch to the end and share. */
  viralScore: number
  /** A company's own promo or launch video, allowed only because the operator pasted it: a person checks it. */
  promo: boolean
  /** The brand's off-limits topic a pasted video touches (Andre, 15 Oct): made, and flagged for a person. */
  offLimits: string | null
}

const score = z.union([z.number(), z.string().trim().regex(/^\d+(\.\d+)?$/).transform(Number)])
  .pipe(z.number().min(0).max(10))

export const brandFitReplySchema = z.object({
  fits: z.boolean(),
  score,
  reason: z.string().trim().min(1).transform((s) => s.slice(0, 300)),
  hard_rule: z.union([z.enum(BRAND_FIT_HARD_RULES), z.literal('none'), z.null()]).catch(null).transform((v) => (v === 'none' ? null : v)),
  viral_score: score.catch(0),
  promo: z.boolean().optional().catch(false).transform((v) => v === true),
  off_limits: z.string().optional().catch('').transform((v) => (v ?? '').trim().slice(0, 120)),
})

export const BRAND_FIT_EXAMPLE = {
  fits: true,
  score: 8,
  reason: 'A Dubai Metro first for residents, squarely on the brand\'s transport beat.',
  hard_rule: 'none',
  viral_score: 7,
} satisfies z.input<typeof brandFitReplySchema>

export function brandFitPromptBlock(brief: BrandFitBrief): string {
  if (brief.operatorChose) return operatorChoseBlock(brief)
  if (brief.storyChosen && brief.story) return storyChosenBlock(brief, brief.story)
  const what = brief.beat
    ? `The brand covers: ${brief.beat}`
    : brief.profile
      ? `The brand declared no beat. Judge fit against its profile instead:\n${brief.profile.slice(0, PROFILE_MAX_CHARS)}`
      : `The brand declared no beat and has no profile. Only a clip plainly of interest to ${brief.audience || 'its audience'} fits; a personal, niche or off-region clip does not.`
  return [
    `ALSO judge whether this video belongs on ${brief.brandName}'s Instagram, as a repost credited to its creator.`,
    'Judge what the video SHOWS and SAYS, not its caption.',
    what,
    `Audience: ${brief.audience || '(not stated)'}`,
    ...brief.regionLines,
    brief.offLimits.length > 0 ? `Off limits: ${brief.offLimits.join('; ')}` : '',
    brief.bannedBeats.length > 0 ? `Never covered: ${brief.bannedBeats.join('; ')}` : '',
    brief.redLines.length > 0 ? `Red lines: ${brief.redLines.join('; ')}` : '',
    brief.thingsWeNeverDo.length > 0 ? `We never: ${brief.thingsWeNeverDo.join('; ')}` : '',
    // Staging, 9 Oct: a roundup's "Dubai Miracle Garden reopens" clip was a Dubai ambulance video
    // from the same account — on-brand, but not the story.
    brief.story
      ? `The operator asked for a reel about THIS story: "${brief.story.slice(0, 300)}". fits is false, with score 0, when the video does not show this story itself (the same place, event or people), however well it fits the brand otherwise; the reason then says what the video shows instead.`
      : '',
    'Hard rules — fits is false whatever else is true: an advert, sponsored post, giveaway or a company promoting',
    'its own product or event ("advert"); an accident, a crime, a death or a disaster shown or described.',
    `fits is true only when the clip is squarely what this brand covers, for its audience, and breaks no rule above.`,
    `score is 0–10 brand fit (${BRAND_FIT_MIN_SCORE}+ means a clear fit). viral_score is 0–10: how likely people watch to the end and share.`,
    'reason is one plain sentence a person can disagree with: why it fits this brand, or the rule it fails.',
    `Add a "brand_fit" key to your JSON, exactly this shape: "brand_fit": ${JSON.stringify(BRAND_FIT_EXAMPLE)}`,
    hardRuleChoices(BEAT_HARD_RULES),
  ].filter((line) => line !== '').join('\n')
}

/**
 * ENG-1182 — a video the operator pasted: the topic is their choice, so the beat is not judged
 * (Andre, 10 Oct). It is still refused for the hard rules, and for the brand's own red lines,
 * banned topics and the "we never" rules a clip can break — not the writing-style ones, and never
 * for relevance (10 Oct: a pasted clip was refused as "no journalistic relevance").
 */
function operatorChoseBlock(brief: BrandFitBrief): string {
  // A style-matched video's pasted clip keeps only the client's routine off-limits (war, politics,
  // religion, private people in crime), not the beats the brand chose not to cover (Andre, 14 Oct).
  const neverCovered = brief.styledPaste ? brief.bannedBeats.filter((line) => line.startsWith(ROUTINE_OFF_LIMITS_PREFIX)) : brief.bannedBeats
  // Andre, 15 Oct — a style-matched video's pasted clip is made even on an off-limits topic, flagged.
  const flagged = brief.styledPaste ? [...brief.offLimits, ...neverCovered] : []
  return [
    `ALSO judge whether this video may be reposted on ${brief.brandName}'s Instagram, credited to its creator.`,
    'The operator chose this video themselves: do NOT judge whether its topic is on the brand\'s beat or for its audience.',
    'Judge what the video SHOWS and SAYS, not its caption.',
    ...brief.regionLines,
    ...(brief.styledPaste
      ? [flagged.length > 0 ? `Sensitive topics for this brand: ${flagged.join('; ')}. The operator pasted this video, so a sensitive topic does NOT refuse it: fits stays true, and "off_limits" names the topic it touches ("party politics") so a person checks it; otherwise "off_limits": "".` : '']
      : [
          brief.offLimits.length > 0 ? `Off limits: ${brief.offLimits.join('; ')}` : '',
          neverCovered.length > 0 ? `Never covered: ${neverCovered.join('; ')}` : '',
        ]),
    brief.redLines.length > 0 ? `Red lines: ${brief.redLines.join('; ')}` : '',
    brief.thingsWeNeverDo.length > 0 ? `We never: ${brief.thingsWeNeverDo.join('; ')}` : '',
    ...(brief.styledPaste
      ? [
          // Staging, 14 Oct: "a video carousel about this <Videoclaw launch post>" refused the
          // company's own launch video as an advert, so every page came out as text.
          'Hard rules — fits is false whatever else is true: a sponsored post or a giveaway ("advert"); an accident, a crime, a death or a disaster shown or described.',
          'A company\'s own promo, launch or product video is allowed here (the operator pasted it): it is NOT an advert. Add "promo": true to brand_fit for such a video, so a person checks it; otherwise "promo": false.',
        ]
      : [
          'Hard rules — fits is false whatever else is true: an advert, sponsored post, giveaway or a company promoting',
          'its own product or event ("advert"); an accident, a crime, a death or a disaster shown or described.',
        ]),
    'The "we never" rules are mostly about how we WRITE stories (voice, punctuation, metaphors, sourcing, layout): a reposted clip cannot break those; apply only a "we never" rule the video itself can break.',
    'Never refuse for relevance, newsworthiness, quality, taste or audience: those are the operator\'s call.',
    brief.styledPaste
      ? 'fits is true unless the video breaks a hard rule, a red line or a "we never" rule.'
      : 'fits is true unless the video breaks a hard rule, the off-limits, the never-covered topics, a red line or a "we never" rule.',
    `score is 0–10 brand fit; viral_score is 0–10: how likely people watch to the end and share.`,
    'reason is one plain sentence: the rule it breaks, or that it breaks none.',
    // The flag is in the shape the model copies, or it is left out and the promo goes unflagged.
    `Add a "brand_fit" key to your JSON, exactly this shape: "brand_fit": ${JSON.stringify(brief.styledPaste ? { ...BRAND_FIT_EXAMPLE, promo: false, off_limits: '' } : BRAND_FIT_EXAMPLE)}`,
    hardRuleChoices(BEAT_HARD_RULES),
  ].filter((line) => line !== '').join('\n')
}

/**
 * ENG-1269 — a clip searched for a story the operator named for a style-matched video. Staging, 13 Oct:
 * "a reel about Alexandr Wang and Muse" lost @alexandr_wang's own Muse clips — one as off the brand's
 * UAE beat, one as "a company promoting its own product". The operator chose the topic, and the
 * company's own footage of the product the story is about IS the news (clips: official first).
 */
function storyChosenBlock(brief: BrandFitBrief, story: string): string {
  return [
    `ALSO judge whether this video may be used in ${brief.brandName}'s video about a story the operator chose, credited to its creator.`,
    `The story: "${story.slice(0, 300)}". The operator chose it: do NOT judge whether its topic is on the brand's beat or for its audience.`,
    'Judge what the video SHOWS and SAYS, not its caption.',
    'fits is false, with score 0, when the video does not show this story itself (the same product, place, event or people); the reason then says what it shows instead.',
    ...brief.regionLines,
    brief.offLimits.length > 0 ? `Off limits: ${brief.offLimits.join('; ')}` : '',
    brief.bannedBeats.length > 0 ? `Never covered: ${brief.bannedBeats.join('; ')}` : '',
    brief.redLines.length > 0 ? `Red lines: ${brief.redLines.join('; ')}` : '',
    brief.thingsWeNeverDo.length > 0 ? `We never: ${brief.thingsWeNeverDo.join('; ')}` : '',
    'The "we never" rules are mostly about how we WRITE stories: apply only a "we never" rule the video itself can break.',
    'Hard rules — fits is false whatever else is true: a sponsored post, a giveaway, or an advert for anything other than this story ("advert").',
    'Footage from the company, person or organisation the story is about, showing the product, launch or event the story reports, is NOT an advert: it is the news.',
    'A video that SHOWS injured or dead people, or graphic violence ("death", or "accident", "crime", "disaster" for what it shows). A sober video about such a story that shows none of that is allowed.',
    // ENG-1278 (staging, 13 Oct) — "a reel about Alexandr Wang and Muse" used an animated song from his
    // own account: the subject posted it and it named Muse, but it was not footage of the news.
    'Footage of the story only ("not_the_story" otherwise, fits false, score 0): never a song or music video, a cartoon or animation made for entertainment, a meme, a fan edit, a compilation of other clips, a reaction or commentary video, or footage of something else — even when the story\'s own subject posted it or it names the story.',
    'A product\'s own launch or demo video IS footage of the story, animated product shots included; so is a news report or broadcast package about it, an interview with the people in it, or a hands-on review showing the product, even edited from several shots or set to music.',
    // ENG-1333 (staging, 16 Oct) — a "Fable 5.5" reel used an animation of a human life cycle that a user
    // had made and tagged "opus 5.5": something made WITH a product, and a different product at that.
    'Something a person MADE WITH the product (an animation, a game, an app or a picture a user generated with it) is "not_the_story" unless the story is about that very creation. A different product, model or version than the story names (Opus 5.5 for a story about Fable 5.5, iPhone 16 for iPhone 17) is "not_the_story".',
    'Never refuse for newsworthiness, quality, taste or audience: those are the operator\'s call.',
    `score is 0–10 how clearly the video shows the story; viral_score is 0–10: how likely people watch to the end and share.`,
    'reason is one plain sentence: what it shows of the story, or the rule it breaks (for "not_the_story", what it is instead: "an animated music video, not footage of the launch").',
    `Add a "brand_fit" key to your JSON, exactly this shape: "brand_fit": ${JSON.stringify(BRAND_FIT_EXAMPLE)}`,
    hardRuleChoices(BRAND_FIT_HARD_RULES),
  ].filter((line) => line !== '').join('\n')
}

/** The model's verdict, or null when it gave none we can use (the caller fails closed). */
export function readBrandFit(raw: unknown, options: { operatorChose?: boolean; styledPaste?: boolean } = {}): BrandFitVerdict | null {
  const parsed = brandFitReplySchema.safeParse(raw)
  if (!parsed.success) return null
  const reply = parsed.data
  // The code enforces what the prompt asks: a hard rule or a low score is never a fit — except that
  // a video the operator chose is not held to the beat's score (its rules still decide `fits`).
  const fits = reply.fits && reply.hard_rule === null && (options.operatorChose || reply.score >= BRAND_FIT_MIN_SCORE)
  return { fits, score: reply.score, reason: reply.reason, hardRule: reply.hard_rule, viralScore: reply.viral_score, promo: Boolean(options.operatorChose) && reply.promo, offLimits: options.styledPaste && reply.off_limits ? reply.off_limits : null }
}
