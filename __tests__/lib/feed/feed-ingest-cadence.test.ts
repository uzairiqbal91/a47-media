/**
 * ENG-551 — the feed-ingest cadence lives in `vercel.json`, and nothing else can enforce it.
 *
 * The morning run reads a 48-hour window at 08:30 client-local. On the old daily "0 5 * * *"
 * schedule, the freshest story available to it could be almost 24 hours stale — a client's morning
 * card would routinely propose yesterday's news while the feed list reported perfect health, and
 * nothing in the codebase would be wrong. A cron schedule is configuration: no type checks it, no
 * test covers it by accident, and a hand-edit that reverts it is invisible in review.
 *
 * So the schedule is pinned here, against the same file Vercel actually deploys.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

interface VercelCron {
  path: string
  schedule: string
}

const vercelJson = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../../vercel.json'), 'utf8'),
) as { crons: VercelCron[] }

describe('vercel.json — the feed-ingest cron', () => {
  it('runs every 30 minutes', () => {
    const cron = vercelJson.crons.find((c) => c.path === '/api/cron/feed-ingest')
    expect(cron).toBeDefined()
    expect(cron!.schedule).toBe('*/30 * * * *')
  })

  it('is registered exactly once', () => {
    // Two entries for one path is a doubled tick — twice the outbound fetches, and two runs racing
    // to stamp the same rows.
    const matches = vercelJson.crons.filter((c) => c.path === '/api/cron/feed-ingest')
    expect(matches).toHaveLength(1)
  })

  it('still schedules the downstream feed crons it hands work to', () => {
    // Ingest writes embed_status='pending'; if the embed/cluster crons are gone the new cadence just
    // fills a queue nothing drains.
    const paths = vercelJson.crons.map((c) => c.path)
    expect(paths).toContain('/api/cron/feed-embed')
    expect(paths).toContain('/api/cron/feed-cluster')
  })
})
