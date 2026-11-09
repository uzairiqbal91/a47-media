import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { REUPLOAD_CALLER_MAX_DURATION_MS, REUPLOAD_CLAIM_STALE_MS, REUPLOAD_RETRY_WINDOW_MS, claimIsFresh, claimOwnedBy, reuploadRetryOpen } from './reupload-claim'

function maxDurationMs(path: string): number {
  const match = readFileSync(path, 'utf8').match(/export const maxDuration = (\d+)/)
  if (!match) throw new Error(`no maxDuration in ${path}`)
  return Number(match[1]) * 1000
}

describe('reupload claim window', () => {
  it('stays strictly past every caller, including the 120s cron', () => {
    const callers = [
      'src/app/api/cron/ai-video-reupload/route.ts',
      'src/app/api/internal/owned-video/route.ts',
      'src/app/api/mcp/route.ts',
      'src/app/api/v1/ai-videos/[id]/route.ts',
    ].map(maxDurationMs)
    expect(REUPLOAD_CLAIM_STALE_MS).toBe(REUPLOAD_CALLER_MAX_DURATION_MS + 60_000)
    for (const caller of callers) {
      expect(REUPLOAD_CLAIM_STALE_MS).toBeGreaterThan(caller)
    }
    expect(Math.max(...callers)).toBe(REUPLOAD_CALLER_MAX_DURATION_MS)
  })

  it('shares the 12 hour retry cutoff with the reupload cron', () => {
    const cron = readFileSync('src/app/api/cron/ai-video-reupload/route.ts', 'utf8')
    expect(REUPLOAD_RETRY_WINDOW_MS).toBe(12 * 60 * 60 * 1000)
    expect(cron).toContain('REUPLOAD_RETRY_WINDOW_MS')
    expect(cron).not.toContain('MAX_REUPLOAD_AGE_MS')
    expect(reuploadRetryOpen(new Date().toISOString())).toBe(true)
    expect(reuploadRetryOpen(new Date(Date.now() - REUPLOAD_RETRY_WINDOW_MS - 1).toISOString())).toBe(false)
    expect(reuploadRetryOpen(null)).toBe(true)
  })

  it('treats a claim inside the window as fresh and a missing token as unowned', () => {
    expect(claimIsFresh(new Date().toISOString())).toBe(true)
    expect(claimIsFresh(new Date(Date.now() - REUPLOAD_CLAIM_STALE_MS - 1).toISOString())).toBe(false)
    expect(claimIsFresh(null)).toBe(false)
    expect(claimOwnedBy('abc', 'abc')).toBe(true)
    expect(claimOwnedBy('abc', 'def')).toBe(false)
    expect(claimOwnedBy(null, 'abc')).toBe(false)
  })
})
