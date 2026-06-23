/**
 * Unit tests for the feed ranking + localization logic (Phase C / U8).
 *
 * These pin the two pure, deterministic decisions the daily feed rests on:
 *   - rank.ts     — multiplicative composite score + the credibility → recency →
 *                   id tiebreak chain, which the daily-rebuild upsert relies on
 *                   to be reproducible (same input ⇒ same order).
 *   - localize.ts — derive a local angle for a high-velocity story WITH a
 *                   defensible nexus (R12); DEMOTE (never force-fit) when the
 *                   nexus is too weak (R13).
 */
import { describe, it, expect } from 'vitest'
import { scoreIdea, rankIdeas, compareIdeas, clamp01, type RankableIdea } from '@/lib/feed/rank'
import {
  deriveLocalAngle,
  shouldDemoteForNoNexus,
  HIGH_VELOCITY_THRESHOLD,
  MIN_LOCAL_NEXUS,
} from '@/lib/feed/localize'

describe('scoreIdea', () => {
  it('is the product of the four factors', () => {
    expect(scoreIdea({ clientRelevance: 1, brandFit: 1, timeliness: 1, sourceCredibility: 1 })).toBe(1)
    expect(scoreIdea({ clientRelevance: 0.5, brandFit: 0.5, timeliness: 0.5, sourceCredibility: 0.5 })).toBeCloseTo(
      0.0625,
      10,
    )
  })

  it('zeroes the whole score when ANY single factor is zero', () => {
    expect(scoreIdea({ clientRelevance: 0, brandFit: 1, timeliness: 1, sourceCredibility: 1 })).toBe(0)
    expect(scoreIdea({ clientRelevance: 1, brandFit: 1, timeliness: 1, sourceCredibility: 0 })).toBe(0)
  })

  it('clamps out-of-range / NaN factors into 0..1', () => {
    expect(scoreIdea({ clientRelevance: 2, brandFit: 1, timeliness: 1, sourceCredibility: 1 })).toBe(1)
    expect(scoreIdea({ clientRelevance: -1, brandFit: 1, timeliness: 1, sourceCredibility: 1 })).toBe(0)
    expect(scoreIdea({ clientRelevance: NaN, brandFit: 1, timeliness: 1, sourceCredibility: 1 })).toBe(0)
  })

  it('clamp01 is exposed and behaves', () => {
    expect(clamp01(0.4)).toBe(0.4)
    expect(clamp01(5)).toBe(1)
    expect(clamp01(-5)).toBe(0)
    expect(clamp01(Number.POSITIVE_INFINITY)).toBe(0)
  })
})

describe('rankIdeas — ordering', () => {
  const base = { brandFit: 1, timeliness: 1, sourceCredibility: 0.5, publishedAtMs: 0 }

  it('orders highest composite score first', () => {
    const ideas: RankableIdea[] = [
      { id: 'low', ...base, clientRelevance: 0.2 },
      { id: 'high', ...base, clientRelevance: 0.9 },
      { id: 'mid', ...base, clientRelevance: 0.5 },
    ]
    expect(rankIdeas(ideas).map((i) => i.id)).toEqual(['high', 'mid', 'low'])
  })

  it('does not mutate the input array', () => {
    const ideas: RankableIdea[] = [
      { id: 'a', ...base, clientRelevance: 0.2 },
      { id: 'b', ...base, clientRelevance: 0.9 },
    ]
    const snapshot = ideas.map((i) => i.id)
    rankIdeas(ideas)
    expect(ideas.map((i) => i.id)).toEqual(snapshot)
  })
})

describe('rankIdeas — deterministic tiebreak', () => {
  it('breaks an equal score by source credibility (desc)', () => {
    const ideas: RankableIdea[] = [
      // Same product (0.5) but different credibility — the higher one ranks first.
      { id: 'lowCred', clientRelevance: 1, brandFit: 1, timeliness: 0.5, sourceCredibility: 1, publishedAtMs: 0 },
      { id: 'highCred', clientRelevance: 1, brandFit: 0.5, timeliness: 1, sourceCredibility: 1, publishedAtMs: 0 },
    ]
    // Both score 0.5; tie broken by sourceCredibility — equal here, so falls to recency/id.
    // Make credibility actually differ while holding the product equal:
    const tied: RankableIdea[] = [
      { id: 'c-low', clientRelevance: 1, brandFit: 1, timeliness: 1, sourceCredibility: 0.5, publishedAtMs: 0 },
      { id: 'c-high', clientRelevance: 0.5, brandFit: 1, timeliness: 1, sourceCredibility: 1, publishedAtMs: 0 },
    ]
    // products: c-low = 0.5, c-high = 0.5 → tie; c-high credibility 1 > 0.5 → first.
    expect(rankIdeas(tied).map((i) => i.id)).toEqual(['c-high', 'c-low'])
    // sanity: the first set composites differ? both 0.5 → also a tie, credibility equal → recency/id.
    expect(rankIdeas(ideas).every((i) => typeof i.id === 'string')).toBe(true)
  })

  it('breaks an equal score + equal credibility by recency (fresher first)', () => {
    const common = { clientRelevance: 1, brandFit: 1, timeliness: 1, sourceCredibility: 0.7 }
    const ideas: RankableIdea[] = [
      { id: 'old', ...common, publishedAtMs: 1000 },
      { id: 'new', ...common, publishedAtMs: 5000 },
    ]
    expect(rankIdeas(ideas).map((i) => i.id)).toEqual(['new', 'old'])
  })

  it('sorts missing recency last among otherwise-equal ideas', () => {
    const common = { clientRelevance: 1, brandFit: 1, timeliness: 1, sourceCredibility: 0.7 }
    const ideas: RankableIdea[] = [
      { id: 'no-date', ...common, publishedAtMs: null },
      { id: 'dated', ...common, publishedAtMs: 1 },
    ]
    expect(rankIdeas(ideas).map((i) => i.id)).toEqual(['dated', 'no-date'])
  })

  it('falls back to id (asc) as the final stable key — order is input-independent', () => {
    const common = { clientRelevance: 1, brandFit: 1, timeliness: 1, sourceCredibility: 0.7, publishedAtMs: 100 }
    const forward: RankableIdea[] = [
      { id: 'aaa', ...common },
      { id: 'bbb', ...common },
      { id: 'ccc', ...common },
    ]
    const reversed = [...forward].reverse()
    expect(rankIdeas(forward).map((i) => i.id)).toEqual(['aaa', 'bbb', 'ccc'])
    // Same result regardless of input order ⇒ reproducible daily rebuild.
    expect(rankIdeas(reversed).map((i) => i.id)).toEqual(['aaa', 'bbb', 'ccc'])
  })

  it('compareIdeas is consistent (a<b ⇒ b>a)', () => {
    const a: RankableIdea = { id: 'a', clientRelevance: 0.9, brandFit: 1, timeliness: 1, sourceCredibility: 1 }
    const b: RankableIdea = { id: 'b', clientRelevance: 0.1, brandFit: 1, timeliness: 1, sourceCredibility: 1 }
    expect(compareIdeas(a, b)).toBeLessThan(0)
    expect(compareIdeas(b, a)).toBeGreaterThan(0)
    expect(compareIdeas(a, a)).toBe(0)
  })
})

describe('deriveLocalAngle (R12) — high velocity + defensible nexus', () => {
  it('keeps a high-velocity, high-nexus story in local_angle with a derived angle', () => {
    const d = deriveLocalAngle({
      jurisdiction: 'UAE',
      velocity: 0.9,
      localNexusScore: 0.8,
      storyLabel: 'Global rate cut',
    })
    expect(d.lane).toBe('local_angle')
    expect(d.hasLocalAngle).toBe(true)
    expect(d.demoted).toBe(false)
    expect(d.localizedAngle).toContain('Global rate cut')
    expect(d.localizedAngle).toContain('the UAE')
  })

  it('keeps it at exactly the nexus threshold (inclusive)', () => {
    const d = deriveLocalAngle({
      jurisdiction: 'AE-DFSA',
      velocity: HIGH_VELOCITY_THRESHOLD,
      localNexusScore: MIN_LOCAL_NEXUS,
      storyLabel: 'DFSA rule change',
    })
    expect(d.lane).toBe('local_angle')
    expect(d.hasLocalAngle).toBe(true)
  })

  it('leaves a low-velocity story in trending without attempting a local angle', () => {
    const d = deriveLocalAngle({
      jurisdiction: 'UAE',
      velocity: 0.2,
      localNexusScore: 0.9,
      storyLabel: 'Quiet story',
    })
    expect(d.lane).toBe('trending')
    expect(d.hasLocalAngle).toBe(false)
    expect(d.demoted).toBe(false)
    expect(d.localizedAngle).toBeNull()
  })
})

describe('deriveLocalAngle (R13) — demote, never force-fit', () => {
  it('demotes a high-velocity story with no defensible local nexus', () => {
    const d = deriveLocalAngle({
      jurisdiction: 'UAE',
      velocity: 0.95,
      localNexusScore: 0.1,
      storyLabel: 'US-only IPO',
    })
    expect(d.lane).toBe('trending')
    expect(d.hasLocalAngle).toBe(false)
    expect(d.demoted).toBe(true)
    // Critically: NO fabricated local angle.
    expect(d.localizedAngle).toBeNull()
    expect(d.reason).toMatch(/demoted/i)
  })

  it('shouldDemoteForNoNexus always returns the demote decision with no angle', () => {
    const d = shouldDemoteForNoNexus({
      jurisdiction: 'UAE',
      velocity: 0.7,
      localNexusScore: 0,
      storyLabel: 'Irrelevant',
    })
    expect(d.demoted).toBe(true)
    expect(d.lane).toBe('trending')
    expect(d.localizedAngle).toBeNull()
  })

  it('is deterministic — same input yields the same decision', () => {
    const input = { jurisdiction: 'UAE', velocity: 0.8, localNexusScore: 0.2, storyLabel: 'X' }
    expect(deriveLocalAngle(input)).toEqual(deriveLocalAngle(input))
  })
})
