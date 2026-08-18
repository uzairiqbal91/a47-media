import { describe, expect, it } from 'vitest'

import {
  AGGREGATOR_HOSTS,
  AUTHORITY_BASE,
  AUTHORITY_SIGNAL_WEIGHTS,
  PRESS_RELEASE_HOSTS,
  PRIMARY_SOURCE_SECOND_LEVELS,
  RESEARCH_RANKING_WEIGHTS,
  UNDATED_DROP_MAX_WINDOW_DAYS,
} from '@/lib/ai/research-ranking-config'
import { LATEST_WINDOW_DAYS } from '@/lib/ai/recency-window'

describe('research ranking weights (R7 / KTD5)', () => {
  it('every posture weighting sums to exactly 1', () => {
    for (const [posture, weights] of Object.entries(RESEARCH_RANKING_WEIGHTS)) {
      // ENG-276 — summed from the object's OWN VALUES, not from a hand-written list of component
      // names. A fifth component added tomorrow is included the day it appears; the previous form
      // (three named terms) silently stopped covering the table the moment `relevance` was added,
      // and only failed at all because the remaining three no longer reached 1 on their own.
      const total = Object.values(weights).reduce((sum, weight) => sum + weight, 0)
      expect(total, `${posture} weights must sum to 1`).toBeCloseTo(1, 10)
    }
  })

  it('news leans on recency and evergreen zeroes it', () => {
    expect(RESEARCH_RANKING_WEIGHTS.current_news.recency).toBeGreaterThan(
      RESEARCH_RANKING_WEIGHTS.current_news.authority,
    )
    expect(RESEARCH_RANKING_WEIGHTS.evergreen.recency).toBe(0)
  })

  it('no weight is negative — a component can never subtract from a total score', () => {
    for (const weights of Object.values(RESEARCH_RANKING_WEIGHTS)) {
      expect(Math.min(weights.recency, weights.authority, weights.depth)).toBeGreaterThanOrEqual(0)
    }
  })
})

describe('authority signals are structural only (R8 / KD3)', () => {
  it('the base is neutral, so an unrecognised outlet is never punished for being unrecognised', () => {
    expect(AUTHORITY_BASE).toBeGreaterThan(0)
    expect(AUTHORITY_BASE).toBeLessThan(1)
  })

  it('wires and aggregators subtract; a machine-readable date and a primary source add', () => {
    expect(AUTHORITY_SIGNAL_WEIGHTS.pressReleaseWire).toBeLessThan(0)
    expect(AUTHORITY_SIGNAL_WEIGHTS.aggregator).toBeLessThan(0)
    expect(AUTHORITY_SIGNAL_WEIGHTS.hasMachineReadableDate).toBeGreaterThan(0)
    expect(AUTHORITY_SIGNAL_WEIGHTS.primarySource).toBeGreaterThan(0)
  })

  it('the host lists carry no mastheads — v1 has no outlet tier list of any kind', () => {
    const mastheads = ['reuters.com', 'bbc.co.uk', 'nytimes.com', 'thestar.com.my', 'aljazeera.com']
    for (const host of [...PRESS_RELEASE_HOSTS, ...AGGREGATOR_HOSTS]) {
      expect(mastheads).not.toContain(host)
    }
  })

  it('national government domains are covered by second level, not by ccTLD enumeration', () => {
    expect(PRIMARY_SOURCE_SECOND_LEVELS).toContain('gov')
  })
})

describe('the undated drop boundary (R9)', () => {
  it('is exactly the "latest" window — 48 hours', () => {
    expect(UNDATED_DROP_MAX_WINDOW_DAYS).toBe(LATEST_WINDOW_DAYS)
  })
})
