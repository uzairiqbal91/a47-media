import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { AUDIENCE_REGIONS, type AudienceRegion } from '../brand-audience'
import type { MorningPack } from '../morning-pack'
import { MAX_CANDIDATES } from '../morning-pack'
import { morningRegionProfile, UAE_REGION_PROFILE } from '../morning-region'
import { CAROUSEL_ONLY_SPRINT } from '../types'
import {
  CANDIDATES_BLOCK_MAX_CHARS,
  MORNING_SYSTEM_PROMPT,
  buildMorningUserPrompt,
  morningResponseSchema,
  morningSystemPrompt,
  renderUnderBudget,
} from '../morning-prompt'

/**
 * ENG-532 — the one prompt the morning run sends.
 *
 * ── The bug this file exists for ──
 * `wrapUserContent` SILENTLY TRUNCATES at 10,000 characters by default, and forty candidates render
 * to roughly twenty thousand. The default would have cut the block mid-entry, dropping half the
 * morning's stories with nothing anywhere saying so — and leaving a half-written candidate whose
 * `[c37]` id the model could still name. The budget tests below are the only thing standing between
 * that and a client's card.
 */

function pack(over: Partial<MorningPack> = {}): MorningPack {
  return {
    routineId: 'r',
    workspaceId: 'ws',
    audience: { region: 'UAE', label: 'UAE residents', source: 'lens' },
    candidates: [],
    leads: [],
    footage: [],
    recentOutput: [],
    recentPicks: [],
    calendar: { planDate: '2026-09-07', weekday: 'Monday', isWeekend: false, holidayNote: null },
    guardrails: {
      beat: 'UAE business',
      bannedBeats: [],
      redLines: [],
      thingsWeNeverDo: [],
      offLimits: [],
      regulated: false,
    },
    scanSummaries: [],
    feedsRead: [],
    unsearchedPlatforms: [],
    candidatesCapped: false,
    maxPieces: 3,
    videoAllowed: true,
    preferClipReel: false,
    feedHealth: { enabled: 2, failing: 0 },
    creditsCharged: 2,
    vendorCalls: 1,
    ...over,
  }
}

/** A candidate at its worst case: a long title and a summary at the 300-character cap. */
function fatCandidate(index: number) {
  return {
    id: `c${index}`,
    title: `A fairly long headline about something happening in the emirates number ${index}`,
    summary: 'x'.repeat(300),
    publisher: 'khaleejtimes',
    url: `https://www.khaleejtimes.com/${index}`,
    tier: 'tier1',
    publishedAt: '2026-09-07T02:00:00.000Z',
    feedArticleId: null,
  }
}

describe('renderUnderBudget', () => {
  it('drops WHOLE trailing entries rather than cutting one in half', () => {
    const rendered = renderUnderBudget(['aaaa', 'bbbb', 'cccc'], 10)

    expect(rendered.text).toBe('aaaa\nbbbb')
    expect(rendered.shown).toBe(2)
    expect(rendered.dropped).toBe(1)
  })

  it('keeps everything when it fits', () => {
    expect(renderUnderBudget(['a', 'b'], 1000)).toMatchObject({ shown: 2, dropped: 0 })
  })

  it('drops everything rather than emitting a fragment when even one entry is too big', () => {
    expect(renderUnderBudget(['a'.repeat(50)], 10)).toMatchObject({ shown: 0, dropped: 1 })
  })
})

describe('buildMorningUserPrompt — nothing is silently truncated', () => {
  it('a FULL pack of candidates reaches the prompt intact', () => {
    const candidates = Array.from({ length: MAX_CANDIDATES }, (_, index) => fatCandidate(index + 1))
    const prompt = buildMorningUserPrompt(pack({ candidates }))

    // Every id survives. With `wrapUserContent`'s 10,000-character default this failed at c24.
    for (const candidate of candidates) {
      expect(prompt).toContain(`[${candidate.id}]`)
    }
    expect(prompt).not.toContain('candidate(s) are not shown')
  })

  it('the worst-case block still fits the budget it is given', () => {
    const candidates = Array.from({ length: MAX_CANDIDATES }, (_, index) => fatCandidate(index + 1))
    const rendered = renderUnderBudget(
      candidates.map((c) => `[${c.id}] ${c.title}\n    publisher: x (tier1)\n    published: y\n    summary: ${c.summary}`),
      CANDIDATES_BLOCK_MAX_CHARS,
    )

    expect(rendered.dropped).toBe(0)
  })

  it('says how many were left out when a pack somehow exceeds the budget', () => {
    // Not reachable through `MAX_CANDIDATES` today, and that is the point: if someone raises the
    // cap, the prompt reports the loss instead of hiding it.
    const candidates = Array.from({ length: 200 }, (_, index) => fatCandidate(index + 1))
    const prompt = buildMorningUserPrompt(pack({ candidates }))

    expect(prompt).toMatch(/\d+ older candidate\(s\) are not shown/)
  })
})

describe('buildMorningUserPrompt — the day\'s rules', () => {
  it('wraps every client-typed string in delimiters', () => {
    const prompt = buildMorningUserPrompt(
      pack({
        guardrails: {
          beat: 'UAE business',
          bannedBeats: ['crypto shilling'],
          redLines: ['no gambling'],
          thingsWeNeverDo: [],
          offLimits: [],
          regulated: false,
        },
        candidates: [fatCandidate(1)],
        leads: [{ platform: 'x', rank: 1, topic: 'a topic', whyTrending: 'why', traction: 'lots' }],
        recentOutput: ['Yesterday\'s carousel'],
        recentPicks: ['A pick from Tuesday'],
      }),
    )

    for (const tag of ['beat', 'brand_rules', 'candidates', 'chatter', 'recent_output', 'recent_picks']) {
      expect(prompt).toContain(`<${tag}>`)
      expect(prompt).toContain(`</${tag}>`)
    }
  })

  it('tells the model the day\'s cap and the weekend bar', () => {
    const prompt = buildMorningUserPrompt(
      pack({ maxPieces: 2, calendar: { planDate: '2026-09-12', weekday: 'Saturday', isWeekend: true, holidayNote: null } }),
    )

    expect(prompt).toMatch(/Propose AT MOST 2 pick\(s\) today/)
    expect(prompt).toMatch(/WEEKEND: use the weekend bar/)
  })

  it('tells a regulated workspace it cannot publish video', () => {
    const prompt = buildMorningUserPrompt(pack({ videoAllowed: false }))

    expect(prompt).toMatch(/THIS WORKSPACE CANNOT PUBLISH VIDEO/)
    expect(prompt).toMatch(/Propose only carousel and single_card/)
  })

  it('tells the model not to propose a reel when no footage exists', () => {
    expect(buildMorningUserPrompt(pack())).toMatch(/do NOT propose a clip_reel today/)
  })

  it('names the holiday when there is one', () => {
    const prompt = buildMorningUserPrompt(
      pack({ calendar: { planDate: '2026-12-02', weekday: 'Wednesday', isWeekend: false, holidayNote: 'National Day' } }),
    )

    expect(prompt).toMatch(/Public holiday: National Day/)
  })

  it('a retry carries the validation errors verbatim', () => {
    const prompt = buildMorningUserPrompt(pack(), {
      retryErrors: ['picks.0.bucket: Invalid enum value'],
    })

    expect(prompt).toMatch(/YOUR PREVIOUS ANSWER WAS REJECTED/)
    expect(prompt).toContain('picks.0.bucket: Invalid enum value')
  })

  it('a normal call carries no rejection notice', () => {
    expect(buildMorningUserPrompt(pack())).not.toMatch(/YOUR PREVIOUS ANSWER WAS REJECTED/)
  })
})

/**
 * ENG-561 — the reel preference, which for its whole life was written and never read.
 *
 * `prefer_clip_reel` shipped with the setup screen, is validated, stored, patched and logged in the
 * routine's change history — and no part of the morning run looked at it. Both positions of the
 * switch produced an identical day. It hid because a second condition also blocked every reel: no
 * workspace had a cleared footage account, so `footage` was always empty and any reel was
 * downgraded for want of a clip. The first client to clear accounts got 24 clips and zero reels.
 *
 * These assert the SWITCH DOES SOMETHING, in both positions — the only property that was missing.
 */
describe('buildMorningUserPrompt — the reel preference reaches the model', () => {
  const clip = {
    id: 'https://instagram.com/p/abc',
    account: 'thenationalnews.com',
    caption: 'A clip',
    postedAt: '2026-09-09T04:00:00.000Z',
    postUrl: 'https://instagram.com/p/abc',
    cleared: true,
  }

  it('asks for a reel when the client wants one AND there is a clip to make it from', () => {
    const prompt = buildMorningUserPrompt(pack({ preferClipReel: true, footage: [clip] }))
    expect(prompt).toMatch(/THIS NEWSROOM PREFERS A REEL/)
    expect(prompt).toMatch(/footage_candidate_id/)
  })

  it('stays quiet when the client wants a reel but nothing is licensed today', () => {
    // Wanting something it cannot have buys a recorded downgrade and a worse carousel: the
    // validator refuses a reel that names no clip, so the ask would cost the day a real format.
    const prompt = buildMorningUserPrompt(pack({ preferClipReel: true, footage: [] }))
    expect(prompt).not.toMatch(/THIS NEWSROOM PREFERS A REEL/)
    // ⚠ AND it must not say the OPPOSITE either. Without this line, changing the branch from
    // `else if (!pack.preferClipReel)` to a bare `else` tells a client who WANTS reels that this
    // newsroom does not want them — and every test in this file still passes.
    expect(prompt).not.toMatch(/THIS NEWSROOM DOES NOT WANT CLIP REELS/)
  })

  it('stays quiet when the only clips available are UNCLEARED', () => {
    // The validator refuses a reel whose clip is not cleared, so asking for one here buys a
    // recorded downgrade and a worse carousel. The prompt must ask the same question the validator
    // will — `some(clip.cleared)`, not `footage.length`.
    const uncleared = { ...clip, cleared: false }
    const prompt = buildMorningUserPrompt(pack({ preferClipReel: true, footage: [uncleared] }))
    expect(prompt).not.toMatch(/THIS NEWSROOM PREFERS A REEL/)
  })

  it('restates the G4 tragedy carve-out wherever it pushes for a reel', () => {
    // The ladder offers "breaking or disaster news" as prime reel material; G4 forbids tragedy as
    // the video. That contradiction was dormant while no workspace could make a reel. This sentence
    // is what makes them reachable, so it is where the carve-out has to travel.
    const prompt = buildMorningUserPrompt(pack({ preferClipReel: true, footage: [clip] }))
    expect(prompt).toMatch(/does NOT loosen G4/i)
  })

  it('says so when the client has turned reels OFF — the screen promises this', () => {
    // "Off, everything is made as a carousel" is what the setup screen tells the client. A toggle
    // that only speaks when on is half-wired, which is the shape being fixed here.
    const prompt = buildMorningUserPrompt(pack({ preferClipReel: false, footage: [clip] }))
    expect(prompt).toMatch(/THIS NEWSROOM DOES NOT WANT CLIP REELS/)
    expect(prompt).not.toMatch(/THIS NEWSROOM PREFERS A REEL/)
  })

  it('turns off ONLY clip_reel, never video_brief, which is a separate preference', () => {
    // `allow_video_brief` is its own field and a video brief is a human hand-off, not something the
    // compositor makes. The first wording here said "propose only carousel and single_card", which
    // silenced it too — one switch quietly disabling a second feature the client never touched.
    const prompt = buildMorningUserPrompt(pack({ preferClipReel: false, footage: [clip] }))
    expect(prompt).not.toMatch(/propose only carousel and single_card/)
    expect(prompt).toMatch(/do not propose clip_reel/)
  })

  it('never asks for a reel a regulated workspace could not publish', () => {
    // Compliance beats preference: the publish gate refuses every video, so a reel there is a
    // fetch and a compose spent on a piece that can never go out.
    const prompt = buildMorningUserPrompt(
      pack({ preferClipReel: true, footage: [clip], videoAllowed: false }),
    )
    expect(prompt).toMatch(/CANNOT PUBLISH VIDEO/)
    expect(prompt).not.toMatch(/THIS NEWSROOM PREFERS A REEL/)
  })
})

/**
 * ENG-642 — the prompt A47 News ran on 2026-09-14, captured from `main` with the constant still a
 * literal (`npx tsx` → `process.stdout.write(MORNING_SYSTEM_PROMPT)`; 5,579 bytes, no trailing
 * newline). Captured, not retyped: a fixture spelled the way the reader guesses checks nothing.
 *
 * ⚠ Rendered under `CAROUSEL_ONLY_SPRINT === true`. Flipping that flag changes the ladder block for
 * every brand and must recapture the fixture on purpose.
 */
const A47_NEWS_PROMPT_2026_09_14_AS_CAPTURED = readFileSync(
  join(__dirname, 'fixtures', 'morning-system-prompt-2026-09-14.txt'),
  'utf8',
)

/**
 * ENG-1024's recorded change to the captured prompt, and nothing else: the G6 gate, the format ladder
 * (carousel first, 5–10 sized by facts; single card rare with a stated reason) and the example's new
 * `format_reason` key. Each `from` must be found exactly once, so a fixture drift fails loudly.
 */
const ENG_1024_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  [
    '  G6 material-exists — there are enough facts for the smallest viable format.',
    '  G6 material-exists — enough separate, sourced facts for a 5-slide carousel (cover, three facts,\n'
      + '     closer), or one genuine number for a single card. Pass over a thin story; never pad it.',
  ],
  [
    '  single_card  one fact, one number, short reporting news — the complete fact on ONE card, posted with the brand end card (2 slides)\n'
      + '  carousel     several facts, changes, timings, a list, tiers and prices — 5 to 7 slides',
    '  carousel     THE DEFAULT. slide_count = the cover + one slide per separate, sourced fact the story\n'
      + '               carries + the closer, from 5 to 10. A guide with eight prices is 10; three facts is 5.\n'
      + '  single_card  RARE, AT MOST ONE A DAY — only a price or rate update (fuel, gold, a currency), a\n'
      + '               weather or traffic alert, or a final score. A new rule, service, route, deal or\n'
      + '               announcement is a carousel. The complete fact on ONE card, then the brand end card\n'
      + '               (2 slides). Give format_reason: one plain sentence on why one card is enough.',
  ],
  ['"slide_count": 6, "reason": "...",', '"slide_count": 6, "format_reason": null, "reason": "...",'],
]
const A47_NEWS_PROMPT_2026_09_14 = ENG_1024_REPLACEMENTS.reduce((text, [from, to]) => {
  if (text.split(from).length !== 2) throw new Error(`ENG-1024 fixture anchor not found exactly once: ${from.slice(0, 40)}`)
  return text.replace(from, to)
}, A47_NEWS_PROMPT_2026_09_14_AS_CAPTURED)

describe('morningSystemPrompt — the region profile (ENG-642)', () => {
  it('⚠ the UAE profile renders BYTE-IDENTICAL to the prompt A47 News ran on 2026-09-14, plus exactly the G0 gate', () => {
    expect(CAROUSEL_ONLY_SPRINT).toBe(true)
    /**
     * ENG-642's one recorded exception to "byte-identical": the off-beat gate G0, two lines, added
     * for every brand and measured on its own (its own PR, its own before/after). Anything else
     * that differs from the fixture is a change to A47 News's morning nobody signed off.
     */
    const G0_LINES = [
      '  G0 beat — reject a story that is not what this brand covers (its beat is below). A match',
      '     report on a fintech desk is off the beat, not opinion. No beat declared: nothing fails G0.',
    ].join('\n') + '\n'
    const expected = A47_NEWS_PROMPT_2026_09_14.replace('  G1 news-not-opinion', G0_LINES + '  G1 news-not-opinion')
    expect(expected).not.toBe(A47_NEWS_PROMPT_2026_09_14)
    expect(morningSystemPrompt(UAE_REGION_PROFILE)).toBe(expected)
    expect(MORNING_SYSTEM_PROMPT).toBe(expected)
  })

  it('⚠ a UK brand differs from the UAE in exactly the lines that name a place or its readers', () => {
    const uk = morningSystemPrompt(morningRegionProfile({ region: 'UK', label: 'Mid-career product and strategy professionals at banks and fintechs' }))
    const uae = A47_NEWS_PROMPT_2026_09_14.split('\n')
    const ukLines = uk.split('\n')
    // G4 loses the UAE clauses (one line fewer) and every brand gained the two G0 lines.
    expect(ukLines.length).toBe(uae.length - 1 + 2)
    expect(uk.length).toBeLessThan(MORNING_SYSTEM_PROMPT.length)

    const changed = uae.filter((line) => !ukLines.includes(line))
    expect(changed.map((line) => line.trimStart().slice(0, 24))).toEqual([
      'You are the chair of a d',
      'G4 brand-safety — no neg',
      'about neighbouring state',
      'celebration; no named pr',
      'religious subjects only ',
      'never as the video. The ',
      'P1 resident-impact  mone',
      'P3 diaspora         Sout',
      'daily_brief      hard ne',
      'gcc_hustle       busines',
      'global_footprint UAE new',
    ])
    expect(uk).toContain('for a social-first newsroom in the UK.')
    expect(uk).toContain('P1 resident-impact  what changes for Mid-career product and strategy professionals at banks and fintechs — money, rules, work, daily life; scale')
    expect(uk).toContain('P3 diaspora         the readers’ own circle')
    expect(uk).toContain('global_footprint UK news with an international lens, world news with a hook for the UK')
    expect(uk).not.toMatch(/UAE|Gulf|GCC|expat/)
    // The score NAMES, the bucket CODES, both bars and the ladder are the same rulebook.
    for (const kept of ['P1 resident-impact', 'P3 diaspora', 'gcc_hustle', 'WEEKDAY BAR: total at least 8', 'WEEKEND BAR (Saturday and Sunday)', 'G4 brand-safety — politics only as a neutral explainer']) {
      expect(uk).toContain(kept)
    }
  })

  it('every region renders a prompt, and only the UAE says UAE', () => {
    for (const region of AUDIENCE_REGIONS as readonly AudienceRegion[]) {
      const prompt = morningSystemPrompt(morningRegionProfile({ region, label: 'Readers' }))
      expect(prompt.length, region).toBeGreaterThan(5_000)
      if (region !== 'UAE') expect(prompt, region).not.toMatch(/\bUAE\b/)
    }
    const global = morningSystemPrompt(morningRegionProfile({ region: 'GLOBAL', label: '' }))
    expect(global).toContain('newsroom writing for a global audience.')
    expect(global).toContain('what changes for the readers — money')
  })
})

describe('MORNING_SYSTEM_PROMPT — the playbook\'s rules, in the playbook\'s order', () => {
  it('carries the gates in order, and the instruction to record the FIRST failure', () => {
    for (const gate of ['G1 news-not-opinion', 'G2 source-strength', 'G3 freshness', 'G4 brand-safety', 'G5 not-a-repeat', 'G6 material-exists']) {
      expect(MORNING_SYSTEM_PROMPT).toContain(gate)
    }
    expect(MORNING_SYSTEM_PROMPT).toMatch(/Record the FIRST gate that fails/)
  })

  it('carries both scoring bars', () => {
    expect(MORNING_SYSTEM_PROMPT).toMatch(/WEEKDAY BAR: total at least 8 AND at least one of P1, P2, P3 at 2 or more/)
    expect(MORNING_SYSTEM_PROMPT).toMatch(/WEEKEND BAR .*total at least 6 AND P5 \+ P6 at least 3/)
  })

  it('forbids a reason that quotes a score', () => {
    // The reason is what a client reads and disagrees with; a score is not something to disagree with.
    expect(MORNING_SYSTEM_PROMPT).toMatch(/NEVER quote a score in a reason/)
  })

  it('⚠ offers no video format while the sprint is carousel-only (ENG-603)', () => {
    /**
     * Removed from the ladder rather than described-then-forbidden. A ladder that lists `clip_reel`
     * and then says "but not this month" is a rule the model holds in two places, and ENG-601
     * measured what happens when a permission sits away from the thing it governs: the gate wins
     * and the exception is ignored, or stating it breaks the call.
     *
     * If someone flips `CAROUSEL_ONLY_SPRINT` back, this test flips with it — it asserts the
     * constant's own meaning, not a frozen string.
     */
    if (CAROUSEL_ONLY_SPRINT) {
      expect(MORNING_SYSTEM_PROMPT).toMatch(/CAROUSELS AND SINGLE CARDS ONLY/)
      expect(MORNING_SYSTEM_PROMPT).not.toMatch(/AT MOST ONE clip_reel/)
      // The ladder's two remaining rungs are still described.
      expect(MORNING_SYSTEM_PROMPT).toMatch(/single_card/)
      expect(MORNING_SYSTEM_PROMPT).toMatch(/carousel/)
    } else {
      expect(MORNING_SYSTEM_PROMPT).toMatch(/Only ever propose this with a footage_candidate_id from the pack/)
    }
  })

  it('says the chatter is never a source', () => {
    expect(MORNING_SYSTEM_PROMPT).toMatch(/a social link is never a source/)
  })

  it('⚠ carries NO G2 exception — reverted after four failed production calls', () => {
    /**
     * The exception is right and the problem is real: U7b's box cannot render while G2 refuses
     * every social candidate unqualified, and THR's card recorded 8 passed-over items, all gate G2,
     * all social, including three Deadline exclusives.
     *
     * But adding it broke the morning, same day, in production. Before: THR and andre-trungphan
     * each planned on attempt 1. After: THR failed twice, two model attempts each, every one "the
     * model's answer did not match the required shape" — four unparseable answers, on the one
     * workspace whose pack carries ⚠ UNVERIFIED candidates.
     *
     * That is the shape MORNING_MODEL's docblock warns about three times: a reasoning model with
     * more to weigh spends the completion budget thinking and returns truncated JSON.
     *
     * This test is the tripwire. Re-adding the exception without first measuring `finish_reason`
     * and reasoning-token spend on a pack that carries social candidates fails here, deliberately.
     */
    const gates = MORNING_SYSTEM_PROMPT.slice(
      MORNING_SYSTEM_PROMPT.indexOf('G2 source-strength'),
      MORNING_SYSTEM_PROMPT.indexOf('G3 freshness'),
    )
    expect(gates).not.toMatch(/UNVERIFIED/)
    expect(gates).not.toMatch(/EXCEPTION/i)
  })

  it('still tells the model an unverified candidate never proves anything', () => {
    // The safety property survives the revert. `sourcesForCandidate` returns [] for every social
    // host regardless, but the prompt must not imply otherwise either.
    expect(MORNING_SYSTEM_PROMPT).toMatch(/never proves it/)
  })
})

describe('morningResponseSchema', () => {
  it('⚠ accepts the example answer the prompt itself shows — nulls where there is nothing to say', () => {
    /**
     * The system prompt's reply example writes `"thin_day_reason": null`, `"risk_note": null` and
     * `"footage_candidate_id": null`. Until 2026-09-14 the schema said `.optional()` — undefined
     * allowed, null refused — and every production morning spent a second model call on it: the
     * first answer failed on fourteen `expected string, received null`, the retry said to leave the
     * keys out, the second passed. The example and the schema must agree.
     */
    const example = JSON.parse(MORNING_SYSTEM_PROMPT.slice(MORNING_SYSTEM_PROMPT.indexOf('{"thin_day": false')).replace(/\[ \.\.\. same shape \.\.\. \]/, '[]'))
    const parsed = morningResponseSchema.safeParse(example)
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    // Folded to undefined: nothing downstream learns a new value.
    expect(parsed.data.thin_day_reason).toBeUndefined()
    expect(parsed.data.picks[0].risk_note).toBeUndefined()
    expect(parsed.data.picks[0].footage_candidate_id).toBeUndefined()
    expect(morningResponseSchema.safeParse({ ...example, parked: [{ candidate_id: 'c11', target_day: null, reason: 'Saturday piece' }] }).success).toBe(true)
  })

  it('refuses a pick with no reason — the reason is the product', () => {
    const parsed = morningResponseSchema.safeParse({
      thin_day: false,
      picks: [
        {
          candidate_id: 'c1',
          headline: 'A headline',
          bucket: 'daily_brief',
          format: 'carousel',
          scores: { p1: 1, p2: 1, p3: 1, p4: 1, p5: 1, p6: 1, p7: 1 },
          risk_flag: false,
        },
      ],
      backups: [],
      rejected: [],
      parked: [],
    })

    expect(parsed.success).toBe(false)
  })

  it('refuses a score outside 0-3', () => {
    const parsed = morningResponseSchema.safeParse({
      thin_day: false,
      picks: [
        {
          candidate_id: 'c1',
          headline: 'A headline',
          bucket: 'daily_brief',
          format: 'carousel',
          reason: 'because',
          scores: { p1: 9, p2: 1, p3: 1, p4: 1, p5: 1, p6: 1, p7: 1 },
          risk_flag: false,
        },
      ],
      backups: [],
      rejected: [],
      parked: [],
    })

    expect(parsed.success).toBe(false)
  })

  it('refuses a rejection gate that is not one of the six, or `score`', () => {
    const build = (gate: string) =>
      morningResponseSchema.safeParse({
        thin_day: true,
        picks: [],
        backups: [],
        rejected: [{ candidate_id: 'c1', gate, reason: 'x' }],
        parked: [],
      }).success

    expect(build('G4')).toBe(true)
    expect(build('score')).toBe(true)
    expect(build('G7')).toBe(false)
  })
})
