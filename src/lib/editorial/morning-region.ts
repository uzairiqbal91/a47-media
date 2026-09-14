/**
 * ENG-642 (U4) — the lines of the morning's rulebook that say WHERE the newsroom is and WHO it is
 * for, as a value the run builds from the brand's resolved audience (U2, `brand-audience.ts`).
 *
 * ── Why this exists ──
 *
 * "UAE" was written into the system prompt: the newsroom's place in line 1, the P1 score ("for UAE
 * residents"), the P3 score ("South Asian, Filipino, Arab expat relevance"), G4's opening clauses
 * ("no negative-UAE framing … no negativity about neighbouring states") and three of the four
 * bucket definitions ("fuel, gold, visas, labour law"; "GCC hustle"; "UAE news with an
 * international lens"). A fintech title in London and a Hollywood trade in Los Angeles were judged
 * as a Dubai newsroom. Andre's decision of 2026-09-14: the region comes from the brand everywhere.
 *
 * ── The rule ──
 *
 * The UAE profile renders the system prompt BYTE-IDENTICAL to the prompt A47 News ran on
 * 2026-09-14 — `morning-prompt.test.ts` pins it against a fixture captured from `main` that day. One
 * added sentence to a gate broke the morning four times running on 2026-09-10 (PR #876, reverted as
 * #877); a rewrite that moved a UAE brand's prompt by one character would be that risk with no
 * measurement behind it. Every other region gets the SAME rulebook with these lines substituted:
 * nothing added, nothing longer (A47 News runs at 210 s of a 285 s budget; length costs seconds).
 *
 * The score NAMES (`P1 resident-impact`, `P3 diaspora`) and the bucket CODES (`daily_brief`,
 * `gcc_hustle`, …) are the same for every brand. The names are what `plain-reason.ts` translates
 * and the codes are a CHECK constraint on `daily_plan_items.bucket`, the weekly review's tally key
 * and the validator's slot order — only the DESCRIPTION the model reads and the LABEL the client
 * reads move. A UK desk therefore still reads the code `gcc_hustle` with a definition that says
 * "business and money"; the definition is what it files by.
 *
 * G4 for a brand outside the UAE OMITS the UAE clauses rather than substituting new ones: "no
 * criticism of the authorities" told a UK fintech title to drop the FCA stories that are its beat,
 * and nobody has written the equivalent rule for another country. The gate keeps everything that is
 * not about the UAE — politics as a neutral explainer, no named private individual in a crime
 * story, tragedy never as the video — plus the workspace's own off-limits list.
 *
 * PURE. Imports only the audience vocabulary and the bucket type; the client's card reads
 * `bucketLabel` through it, and the pack loader's read-path isolation test walks this file.
 */

import { IN_REGION, type AudienceRegion } from './brand-audience'
import type { ItemBucket } from './types'

export interface MorningRegionProfile {
  region: AudienceRegion
  /** Line 1 of the system prompt: "a social-first newsroom in the UAE" — the words after "newsroom ". */
  newsroom: string
  /** The description after `P1 resident-impact`. */
  p1: string
  /** The description after `P3 diaspora`. */
  p3: string
  /** The G4 gate, complete, as prompt lines. */
  g4: readonly string[]
  /** Definition the model reads and label the client reads, per bucket code. */
  buckets: Readonly<Record<ItemBucket, { label: string; definition: string }>>
}

/** The prompt A47 News ran on 2026-09-14, word for word. */
export const UAE_REGION_PROFILE: MorningRegionProfile = Object.freeze({
  region: 'UAE',
  newsroom: 'in the UAE',
  p1: 'money, rules, commute, family, safety, weather for UAE residents; scale',
  p3: 'South Asian, Filipino, Arab expat relevance',
  g4: Object.freeze([
    '  G4 brand-safety — no negative-UAE framing and no criticism of the authorities; no negativity',
    '     about neighbouring states; politics only as a neutral explainer; no contested religious',
    '     celebration; no named private individual in a crime or court story; sensitive social or',
    '     religious subjects only with attribution, else drop; tragedy in plain reporting style and',
    '     never as the video. The workspace\'s own off-limits list below is part of this gate.',
  ]),
  buckets: Object.freeze({
    daily_brief: { label: 'Daily brief', definition: 'hard news and utility: fuel, gold, roads, weather, visas, labour law, schools' },
    gcc_hustle: { label: 'GCC hustle', definition: 'business and career: rents, startups, funding, crypto, remote-work visas' },
    global_footprint: { label: 'Global footprint', definition: 'UAE news with an international lens, world news with a UAE hook' },
    local_flavor: { label: 'Local flavour', definition: 'lifestyle, events, community, food, things to do, nostalgia, debates' },
  }),
})

/** G4 with the UAE clauses left out. Same wrap width as the UAE lines, one line shorter. */
const G4_ELSEWHERE: readonly string[] = Object.freeze([
  '  G4 brand-safety — politics only as a neutral explainer; no contested religious celebration; no',
  '     named private individual in a crime or court story; sensitive social or religious subjects',
  '     only with attribution, else drop; tragedy in plain reporting style and never as the video.',
  '     The workspace\'s own off-limits list below is part of this gate.',
])

/**
 * The profile for a brand's resolved audience. The UAE answers with the frozen profile above; every
 * other region answers with the same shape, its readers named where the UAE lines named residents.
 */
export function morningRegionProfile(audience: { region: AudienceRegion; label: string }): MorningRegionProfile {
  if (audience.region === 'UAE') return UAE_REGION_PROFILE

  const place = IN_REGION[audience.region]
  const global = audience.region === 'GLOBAL'
  const readers = audience.label.trim() || (global ? 'the readers' : `readers in ${place}`)

  return {
    region: audience.region,
    newsroom: global ? 'writing for a global audience' : `in ${place}`,
    p1: `what changes for ${readers} — money, rules, work, daily life; scale`,
    p3: 'the readers’ own circle — the firms, peers, cities and communities they belong to',
    g4: G4_ELSEWHERE,
    buckets: {
      daily_brief: { label: 'Daily brief', definition: 'hard news and utility: rules, prices, deadlines, decisions people must act on' },
      gcc_hustle: { label: 'Business & money', definition: 'business and money: deals, funding, products, hiring, markets, careers' },
      global_footprint: {
        label: 'Global footprint',
        definition: global
          ? 'a story that crosses borders, or world news with a clear hook for the readers'
          : `${place.replace(/^the /, '')} news with an international lens, world news with a hook for ${place}`,
      },
      local_flavor: { label: 'Local flavour', definition: 'lifestyle, events, community, food, things to do, nostalgia, debates' },
    },
  }
}
