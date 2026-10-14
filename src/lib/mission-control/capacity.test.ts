import { describe, expect, it } from 'vitest'

import { dailyPeaks, laneForRow, usageLevel } from '@/lib/mission-control/capacity'

const NOW = new Date('2026-10-12T12:00:00Z')

function row(overrides: Partial<Parameters<typeof dailyPeaks>[0][number]>) {
  return {
    provider: 'byteplus',
    model: 'seedance-2-5',
    account_index: 0,
    processing_started_at: null,
    completed_at: null,
    updated_at: null,
    status: 'completed',
    ...overrides,
  }
}

function peakOn(peaks: ReturnType<typeof dailyPeaks>, lane: Parameters<ReturnType<typeof dailyPeaks>['get']>[0], day: string) {
  return peaks.get(lane)?.find((d) => d.day === day)?.peak
}

describe('laneForRow', () => {
  it('splits BytePlus by account and fal by admission lane', () => {
    expect(laneForRow({ provider: 'byteplus', model: null, account_index: 1 })).toBe('byteplus-1')
    expect(laneForRow({ provider: 'byteplus', model: null, account_index: null })).toBeNull()
    expect(laneForRow({ provider: 'fal', model: 'minimax-h3-max', account_index: null })).toBe('fal-h3')
    expect(laneForRow({ provider: 'fal', model: 'kling-v3', account_index: null })).toBe('fal-kling')
    expect(laneForRow({ provider: 'google', model: null, account_index: null })).toBeNull()
  })
})

describe('usageLevel', () => {
  it('turns amber at 80% and red at the limit', () => {
    expect(usageLevel(15, 20)).toBe('ok')
    expect(usageLevel(16, 20)).toBe('warn')
    expect(usageLevel(20, 20)).toBe('full')
    expect(usageLevel(null, 20)).toBe('unknown')
    expect(usageLevel(2, null)).toBe('full')
  })
})

describe('dailyPeaks', () => {
  it('returns 14 days ending today, zero-filled', () => {
    const peaks = dailyPeaks([], NOW)
    const days = peaks.get('byteplus-0') ?? []
    expect(days).toHaveLength(14)
    expect(days[13]).toEqual({ day: '2026-10-12', peak: 0 })
    expect(days[0].day).toBe('2026-09-29')
  })

  it('counts overlapping jobs, not total jobs', () => {
    const peaks = dailyPeaks([
      row({ processing_started_at: '2026-10-11T10:00:00Z', completed_at: '2026-10-11T10:10:00Z' }),
      row({ processing_started_at: '2026-10-11T10:05:00Z', completed_at: '2026-10-11T10:15:00Z' }),
      row({ processing_started_at: '2026-10-11T11:00:00Z', completed_at: '2026-10-11T11:10:00Z' }),
    ], NOW)
    expect(peakOn(peaks, 'byteplus-0', '2026-10-11')).toBe(2)
  })

  it('does not double-count a job that starts the instant another ends', () => {
    const peaks = dailyPeaks([
      row({ processing_started_at: '2026-10-11T10:00:00Z', completed_at: '2026-10-11T10:10:00Z' }),
      row({ processing_started_at: '2026-10-11T10:10:00Z', completed_at: '2026-10-11T10:20:00Z' }),
    ], NOW)
    expect(peakOn(peaks, 'byteplus-0', '2026-10-11')).toBe(1)
  })

  it('carries a job running over midnight into the next day', () => {
    const peaks = dailyPeaks([
      row({ processing_started_at: '2026-10-10T23:50:00Z', completed_at: '2026-10-11T00:20:00Z' }),
    ], NOW)
    expect(peakOn(peaks, 'byteplus-0', '2026-10-10')).toBe(1)
    expect(peakOn(peaks, 'byteplus-0', '2026-10-11')).toBe(1)
    expect(peakOn(peaks, 'byteplus-0', '2026-10-12')).toBe(0)
  })

  it('treats a still-running job as running until now', () => {
    const peaks = dailyPeaks([
      row({ processing_started_at: '2026-10-11T22:00:00Z', status: 'processing' }),
    ], NOW)
    expect(peakOn(peaks, 'byteplus-0', '2026-10-12')).toBe(1)
  })

  it('ends a failed job without completed_at at its last update', () => {
    const peaks = dailyPeaks([
      row({ processing_started_at: '2026-10-11T10:00:00Z', updated_at: '2026-10-11T10:05:00Z', status: 'failed' }),
      row({ processing_started_at: '2026-10-11T10:06:00Z', completed_at: '2026-10-11T10:16:00Z' }),
    ], NOW)
    expect(peakOn(peaks, 'byteplus-0', '2026-10-11')).toBe(1)
  })

  it('keeps accounts and lanes apart, and ignores jobs that ended before the window', () => {
    const peaks = dailyPeaks([
      row({ processing_started_at: '2026-10-11T10:00:00Z', completed_at: '2026-10-11T10:10:00Z' }),
      row({ account_index: 1, processing_started_at: '2026-10-11T10:00:00Z', completed_at: '2026-10-11T10:10:00Z' }),
      row({ provider: 'fal', model: 'minimax-h3-max', account_index: null, processing_started_at: '2026-10-11T10:00:00Z', completed_at: '2026-10-11T10:10:00Z' }),
      row({ processing_started_at: '2026-09-01T10:00:00Z', completed_at: '2026-09-01T10:10:00Z', updated_at: '2026-10-11T00:00:00Z' }),
    ], NOW)
    expect(peakOn(peaks, 'byteplus-0', '2026-10-11')).toBe(1)
    expect(peakOn(peaks, 'byteplus-1', '2026-10-11')).toBe(1)
    expect(peakOn(peaks, 'fal-h3', '2026-10-11')).toBe(1)
    expect(peakOn(peaks, 'byteplus-0', '2026-09-29')).toBe(0)
  })
})
