import { describe, expect, it } from 'vitest'
import {
  backgroundRemovalCents,
  backgroundRemovalCostUsd,
  CENTS_PER_OLD_CREDIT,
  CHECKED_VENDOR_LIST_PRICES,
  MUSIC_CENTS,
  PLAN_WEEKLY_LIMIT_CENTS,
  SEEDANCE_OVERFLOW_COST_USD_PER_SECOND,
  SEEDREAM_EDIT_CENTS,
  SEEDREAM_LAYER_RESERVE_CENTS,
  VIDEO_COST_USD_PER_SECOND,
  VOICE_CLONE_CENTS,
  formatUsageDollars,
  genjutsuCents,
  STYLE_REDO_COST_USD,
  STYLE_ROUND_COST_TOTAL_USD,
  STYLE_ROUND_COST_USD,
  STYLE_ROUNDS_PER_BRAND_PER_WEEK,
  STYLE_SET_ROUND_SIZE,
  styleRedoHoldCents,
  styleRoundHoldCents,
  styleSetHoldCents,
  MINIMAX_H3_BILLING_POLICY,
  imageUsageCents,
  isExactCostImageModel,
  seedance25HoldCents,
  seedance25TokenCents,
  seedanceOverflowCents,
  seedanceTokenCents,
  seedreamLayerCents,
  soundSceneCents,
  topazCostUsd,
  topazUpscaleCents,
  usageCents,
  videoUsageCents,
  voiceoverCents,
  WATCH_VIDEO_CENTS,
  WATCH_VIDEO_MAX_CENTS,
  watchVideoCents,
} from '@/lib/usage/prices'

describe('usageCents — cost incl. tax × 2.25, rounded up', () => {
  it('rounds up to a whole cent', () => {
    expect(usageCents(0.112)).toBe(26) // 25.2
    expect(usageCents(1)).toBe(225)
    expect(usageCents(0.001)).toBe(1)
  })

  it('never adds a cent for float noise', () => {
    expect(usageCents(0.04)).toBe(9) // 0.04 × 225 = 9.000000000000002 in floats
    expect(usageCents(0.2)).toBe(45)
  })

  it('is 0 for nothing, negatives and non-numbers', () => {
    expect(usageCents(0)).toBe(0)
    expect(usageCents(-1)).toBe(0)
    expect(usageCents(Number.NaN)).toBe(0)
  })
})

describe('plans', () => {
  it('matches the decided weekly limits (and the SQL usage_plan_limit_cents)', () => {
    expect(PLAN_WEEKLY_LIMIT_CENTS).toEqual({
      none: 0, free: 100, creator: 375, editor: 1025, producer: 2150, publisher: 6900,
    })
  })

  it('converts old credits at 15 cents', () => {
    expect(CENTS_PER_OLD_CREDIT).toBe(15)
  })

  it('formats cents as dollars', () => {
    expect(formatUsageDollars(184)).toBe('$1.84')
    expect(formatUsageDollars(5)).toBe('$0.05')
    expect(formatUsageDollars(0)).toBe('$0.00')
  })
})

describe('pinned prices match the SQL (20261007_03)', () => {
  it('voice clone 75, Seedream edit 22, layers 6¢ small / 11¢ large held at 55, music 10/20, sound 1¢/s', () => {
    expect(VOICE_CLONE_CENTS).toBe(75)
    expect(SEEDREAM_EDIT_CENTS).toBe(22)
    expect(SEEDREAM_LAYER_RESERVE_CENTS).toBe(55)
    expect(seedreamLayerCents(2)).toBe(12)
    expect(seedreamLayerCents(5, 'large')).toBe(55)
    expect(seedreamLayerCents(17, 'large')).toBe(55)
    expect(MUSIC_CENTS).toEqual({ clip: 10, full: 20 })
    expect(soundSceneCents(5)).toBe(5)
    expect(soundSceneCents(120)).toBe(120)
  })
})

describe('video — price list Oct 2026', () => {
  it('Seedance 2.0 per second from the token rate + BytePlus tax', () => {
    expect(videoUsageCents({ model: 'seedance-2-0', durationSec: 5, resolution: '720p' })).toBe(184) // $0.37/s
    expect(videoUsageCents({ model: 'seedance-2-0', durationSec: 5, resolution: '1080p' })).toBe(455) // $0.91/s
    expect(videoUsageCents({ model: 'seedance-2-0', durationSec: 5, resolution: '4k' })).toBe(944) // $1.89/s
  })

  it('Seedance 2.0 with a reference clip bills in + out seconds at the lower rate, at least 9', () => {
    expect(videoUsageCents({ model: 'seedance-2-0', durationSec: 5, resolution: '720p', inputVideoSec: 15 })).toBe(451)
    const short = videoUsageCents({ model: 'seedance-2-0', durationSec: 2, resolution: '720p', inputVideoSec: 1 })
    expect(short).toBe(seedanceTokenCents('seedance-2-0', '720p', 9 * 21_600, true))
  })

  it('Seedance 2.5 holds at the reservation edge and settles on real tokens', () => {
    expect(videoUsageCents({ model: 'seedance-2-5', durationSec: 5, resolution: '720p' })).toBe(seedance25HoldCents(5, 'without-reference-video', 0, '720p'))
    expect(seedance25HoldCents(5, 'without-reference-video', 0, '720p')).toBe(286)
    // 108,000 tokens (5 s of 720p) at $10.7/M + tax = $1.247 → 281 cents
    expect(seedance25TokenCents(108_000, 'without-reference-video', '720p')).toBe(281)
    expect(seedance25TokenCents(0, 'without-reference-video', '720p')).toBeNull()
  })

  it('Kling with sound costs more; unknown sound is priced with sound so a hold is never short', () => {
    const silent = videoUsageCents({ model: 'kling-3-0', durationSec: 5, resolution: '720p', generateAudio: false })
    const sound = videoUsageCents({ model: 'kling-3-0', durationSec: 5, resolution: '720p', generateAudio: true })
    expect(silent).toBe(103)
    expect(sound).toBe(153)
    expect(videoUsageCents({ model: 'kling-3-0', durationSec: 5, resolution: '720p' })).toBe(sound)
    expect(videoUsageCents({ model: 'kling-3-0-omni', durationSec: 5, resolution: '4k', generateAudio: false })).toBe(511)
  })

  it('prices the other video models per second', () => {
    expect(videoUsageCents({ model: 'gemini-omni-flash', durationSec: 10, resolution: '720p' })).toBe(246)
    expect(videoUsageCents({ model: 'wan3.0-t2v', durationSec: 5, resolution: '1080P' })).toBe(341)
    expect(videoUsageCents({ model: 'wan3.0-r2v', durationSec: 5, resolution: '720P', inputVideoSec: 15 })).toBe(681)
    expect(videoUsageCents({ model: 'happyhorse-1.1-t2v', durationSec: 5, resolution: '720P' })).toBe(170)
    expect(videoUsageCents({ model: 'kling-3-0-turbo', durationSec: 5, resolution: '1080p' })).toBe(170)
    // MiniMax H3 Max: fal list $0.05 / $0.08 / $0.16 a second × 1.08 tax × 2.25 (ENG-1390).
    expect(videoUsageCents({ model: 'minimax-h3-max', durationSec: 8, resolution: '480p' })).toBe(98)
    expect(videoUsageCents({ model: 'minimax-h3-max', durationSec: 8, resolution: '768p' })).toBe(156)
    expect(videoUsageCents({ model: 'minimax-h3-max', durationSec: 8, resolution: '1080p' })).toBe(312)
    expect(videoUsageCents({ model: 'minimax-h3-max-reference', durationSec: 5, resolution: '1080p' })).toBe(195)
    expect(videoUsageCents({ model: 'minimax-h3-max', durationSec: 6, resolution: '768p' })).toBe(117)
    expect(MINIMAX_H3_BILLING_POLICY).toBe('minimax-h3-fal-v3')
  })

  it('Genjutsu per source second and the face-slot overflow', () => {
    expect(genjutsuCents('genjutsu-restyle', '720p', 10)).toBe(1533)
    expect(genjutsuCents('genjutsu-restyle', '480p', 4)).toBe(usageCents(4 * 0.318))
    // Genjutsu Light (ENG-1532): $0.05 / $0.10 / $0.20 on output + input seconds × 2.25.
    expect(genjutsuCents('genjutsu-light-motion-transfer', '720p', 10)).toBe(450)
    expect(videoUsageCents({ model: 'genjutsu-light-object-swap', durationSec: 15, resolution: '1080p' })).toBe(1350)
    expect(videoUsageCents({ model: 'genjutsu-light-object-swap', durationSec: 10, resolution: '480p' })).toBe(225)
    // ENG-1390: 5 s at the dearer Seedance 2.5 overflow rate ($0.511) is 575 cents.
    expect(seedanceOverflowCents('seedance-2-5', 5, '720p')).toBe(575)
  })
})

describe('price floor — no checked rate below vendor list × tax (ENG-1390)', () => {
  const rateFor = (row: (typeof CHECKED_VENDOR_LIST_PRICES)[number]) =>
    (row.table === 'video'
      ? VIDEO_COST_USD_PER_SECOND[row.key]
      : SEEDANCE_OVERFLOW_COST_USD_PER_SECOND[row.key as 'seedance-2-0' | 'seedance-2-5'])?.[row.resolution]

  it.each(CHECKED_VENDOR_LIST_PRICES.map(row => [`${row.key} ${row.resolution}`, row] as const))(
    '%s charges at least list × tax × 2.25',
    (_label, row) => {
      const rate = rateFor(row)
      expect(rate, `no rate for ${row.key} ${row.resolution}`).toBeDefined()
      expect(rate as number).toBeGreaterThanOrEqual(Number((row.listUsdPerSecond * row.tax).toFixed(6)))
      expect(usageCents(rate as number)).toBeGreaterThanOrEqual(usageCents(row.listUsdPerSecond * row.tax))
    },
  )

  it('covers every H3 resolution we sell', () => {
    const checked = CHECKED_VENDOR_LIST_PRICES.filter(row => row.key === 'minimax-h3').map(row => row.resolution)
    expect(checked.sort()).toEqual(Object.keys(VIDEO_COST_USD_PER_SECOND['minimax-h3']).sort())
  })
})

describe('images and audio', () => {
  it('fixed image models charge cost × 2.25', () => {
    expect(imageUsageCents('seedream')).toBe(9)
    expect(imageUsageCents('seedream-pro')).toBe(23)
    expect(imageUsageCents('nano-banana-pro')).toBe(37)
    expect(imageUsageCents('nano-banana-flash')).toBe(17)
  })

  it('GPT images hold a ceiling and settle to exact cost', () => {
    expect(isExactCostImageModel('gpt-image-2.5-flare')).toBe(true)
    expect(isExactCostImageModel('seedream')).toBe(false)
    expect(imageUsageCents('gpt-image-2.5-flare', 'medium')).toBe(27)
    expect(imageUsageCents('gpt-image-2.5-flare', 'high')).toBeGreaterThan(imageUsageCents('gpt-image-2.5-flare', 'medium'))
  })

  it('voiceover is 5 cents per 1,000 characters with a 1-cent floor', () => {
    expect(voiceoverCents(1000)).toBe(5)
    expect(voiceoverCents(10)).toBe(1)
    expect(voiceoverCents(0)).toBe(1)
  })
})

describe('Topaz upscale (ENG-1250) — credits × $0.10 × 1.08 tax × 2.25', () => {
  it('prices the quotes measured on 13 Oct', () => {
    expect(topazUpscaleCents(3)).toBe(73) // 10s 720p → 1080p
    expect(topazUpscaleCents(9)).toBe(219) // 10s 720p → 4K
    expect(topazUpscaleCents(52)).toBe(1264) // 60s 720p → 4K
  })

  it('records the vendor cost with tax, and nothing for no credits', () => {
    expect(topazCostUsd(10)).toBeCloseTo(1.08)
    expect(topazCostUsd(0)).toBe(0)
    expect(topazUpscaleCents(0)).toBe(0)
  })
})

describe('ENG-1541 — a style round and a redo', () => {
  it('locks the prototype parts, the ×2.25 usage, and the redo', () => {
    expect(STYLE_ROUND_COST_USD).toEqual({ planning: 0.35, flareSlides: 0.67, checks: 0.09, referenceRead: 0.05 })
    expect(STYLE_ROUND_COST_TOTAL_USD).toBeCloseTo(1.16, 10)
    expect(usageCents(STYLE_ROUND_COST_TOTAL_USD)).toBe(261)
    expect(formatUsageDollars(usageCents(STYLE_ROUND_COST_TOTAL_USD))).toBe('$2.61')
    expect(STYLE_SET_ROUND_SIZE).toBe(5)
    expect(styleSetHoldCents()).toBe(53)
    expect(styleRoundHoldCents()).toBe(265)
    expect(STYLE_REDO_COST_USD).toBe(0.2)
    expect(styleRedoHoldCents()).toBe(45)
    expect(formatUsageDollars(styleRedoHoldCents())).toBe('$0.45')
    expect(STYLE_ROUNDS_PER_BRAND_PER_WEEK).toBe(3)
  })
})

describe('Background removal (ENG-1495) — fal BiRefNet compute seconds × fal rate × 1.08 tax × 2.25', () => {
  it('prices a photo at the 1-cent floor', () => {
    expect(backgroundRemovalCents({ kind: 'image', quality: 'standard' })).toBe(1)
    expect(backgroundRemovalCents({ kind: 'image', quality: 'high' })).toBe(1)
  })

  it('prices a video by its frames, matching the measured 8 s staging run', () => {
    // fal billed 64 compute s × $0.00111111 = $0.0711 for 8 s at 24 fps; × 1.08 × 2.25 = 18¢.
    expect(backgroundRemovalCents({ kind: 'video', quality: 'standard', durationSec: 8, frameRate: 24 })).toBe(19)
    expect(backgroundRemovalCents({ kind: 'video', quality: 'standard', durationSec: 30, frameRate: 30 })).toBe(84)
    expect(backgroundRemovalCents({ kind: 'video', quality: 'high', durationSec: 30, frameRate: 30 })).toBe(293)
  })

  it('records the vendor cost with tax', () => {
    expect(backgroundRemovalCostUsd({ kind: 'image', quality: 'standard' })).toBeCloseTo(0.000575 * 1.08)
    expect(backgroundRemovalCostUsd({ kind: 'video', quality: 'standard', durationSec: 8, frameRate: 24 })).toBeGreaterThan(0.0711 * 1.08)
  })
})

describe('ENG-1953 — a YouTube watch priced by its length (Andre, 14 Nov, option A)', () => {
  it('the base price covers up to 10 minutes, and an unknown length is the base price', () => {
    expect(WATCH_VIDEO_CENTS).toBe(34)
    expect(watchVideoCents(19)).toBe(34)
    expect(watchVideoCents(600)).toBe(34)
    expect(watchVideoCents(null)).toBe(34)
    expect(watchVideoCents(undefined)).toBe(34)
    expect(watchVideoCents(Number.NaN)).toBe(34)
  })

  it('adds 3¢ for each started minute past 10, matching the examples Andre approved', () => {
    expect(watchVideoCents(601)).toBe(37)
    expect(watchVideoCents(15 * 60)).toBe(49)
    expect(watchVideoCents(30 * 60)).toBe(94)
    expect(watchVideoCents(76 * 60)).toBe(232)
    expect(WATCH_VIDEO_MAX_CENTS).toBe(454)
  })

  it('never charges below what the ENG-1935 case-study watches cost us', () => {
    // [length in seconds, measured vendor cost in USD]
    const measured: [number, number][] = [[19, 0.008], [12 * 60, 0.16], [15 * 60, 0.21], [76 * 60, 0.98]]
    for (const [seconds, costUsd] of measured) expect(watchVideoCents(seconds)).toBeGreaterThan(costUsd * 100)
    // The 2½-hour limit, at the measured 1.3¢ a minute.
    expect(WATCH_VIDEO_MAX_CENTS).toBeGreaterThan(150 * 1.3)
  })
})
