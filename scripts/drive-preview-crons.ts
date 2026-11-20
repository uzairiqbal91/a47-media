/**
 * The scheduler Vercel will not run on a preview.
 *
 * ── Why this has to exist ──
 * Vercel activates cron jobs on PRODUCTION deployments only, and `vercel crons run` triggers a job
 * "already deployed to production" — so there is no way to make the platform tick a preview. Chat
 * itself does not need it (`dispatchAgentTask` is called inline from the chat route), but everything
 * queue-backed does: graphics, AI video, the provider polls, the reels and story drains, and the
 * agent reconciler. Without a stand-in, a preview smoke test can start a video and then watch it sit
 * in `pending` forever, which looks exactly like the change under test being broken.
 *
 * The endpoints are ordinary authenticated GET routes and `CRON_SECRET` is already scoped to
 * Preview, so calling them on a schedule this script controls reproduces the real thing faithfully.
 *
 * ── The failure mode this script is shaped to avoid ──
 * A sweep that appears to pass because every call was quietly rejected. A 401 is reported as a
 * FAILURE line and exits non-zero, and a missing `CRON_SECRET` refuses to start rather than sending
 * the literal string `Bearer undefined` — the same trap every cron route already guards on its side.
 *
 * Usage:
 *   npx tsx scripts/drive-preview-crons.ts <preview-url>
 *   npx tsx scripts/drive-preview-crons.ts <preview-url> --watch          # tick every 60s
 *   npx tsx scripts/drive-preview-crons.ts <preview-url> --watch=15       # tick every 15s
 *   npx tsx scripts/drive-preview-crons.ts <preview-url> --only /api/cron/reap-stranded-tasks
 *   npx tsx scripts/drive-preview-crons.ts <preview-url> --timeout=60     # per-request seconds
 *
 * Staging, without changing any Vercel cron setting (production still owns the schedule):
 *   npx tsx scripts/drive-preview-crons.ts https://stg.a47media.com --only /api/cron/automation
 * The script reads CRON_SECRET from .env.local and sends it as the bearer. Do not print that value.
 *
 * Requires CRON_SECRET in .env.local (already there; the same value is scoped to Preview on Vercel).
 *
 * Historical plan: preview smoke-test enablement in Linear and git history (U6).
 */

import { readFileSync } from 'node:fs'
import { config } from 'dotenv'

config({ path: '.env.local' })

/**
 * Read from `vercel.json` rather than a list kept here.
 *
 * There are 24 cron paths today and the set changes. A hardcoded copy would go stale silently and
 * the sweep would stop covering the newest job — which is exactly the job most likely to be the one
 * under test.
 */
export function cronPaths(): string[] {
  const raw = readFileSync('vercel.json', 'utf8')
  const parsed = JSON.parse(raw) as { crons?: { path: string; schedule: string }[] }
  const paths = (parsed.crons ?? []).map((cron) => cron.path).filter(Boolean)
  if (paths.length === 0) throw new Error('vercel.json declares no crons')
  return paths
}

/** Concurrency, so one 300s render does not serialise the whole sweep behind it. */
const POOL = 4

/**
 * Is this response a pass?
 *
 * Exported because the 401 arm is the whole point and a rule that lives only inside a fetch loop is
 * a rule no test can reach. A timeout is a pass: several cron routes declare `maxDuration = 300`
 * because they do genuinely long work, and a tick is a poke, not a wait.
 */
export function isPass(status: number | 'timeout' | 'error'): boolean {
  if (status === 'timeout') return true
  if (status === 'error') return false
  return status >= 200 && status < 300
}

/** Hosts that serve production. Vercel already ticks their crons; staging (stg.) is not one. */
const PRODUCTION_HOSTS = new Set(['a47media.com', 'www.a47media.com'])

export function isProductionOrigin(origin: string): boolean {
  return PRODUCTION_HOSTS.has(new URL(origin).hostname.toLowerCase())
}

interface Outcome {
  path: string
  status: number | 'timeout' | 'error'
  detail: string
  ok: boolean
}

async function tick(baseUrl: string, secret: string, paths: string[], timeoutMs: number): Promise<Outcome[]> {
  const queue = [...paths]
  const outcomes: Outcome[] = []

  async function worker(): Promise<void> {
    for (;;) {
      const path = queue.shift()
      if (!path) return
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const response = await fetch(`${baseUrl}${path}`, {
          headers: { authorization: `Bearer ${secret}` },
          signal: controller.signal,
        })
        const body = await response.text()
        outcomes.push({
          path,
          status: response.status,
          detail: body.slice(0, 160).replace(/\s+/g, ' '),
          // A 401 is a FAILURE, never a skip. A sweep whose every call was rejected must not read
          // as a clean run.
          ok: isPass(response.status),
        })
      } catch (error) {
        const aborted = error instanceof Error && error.name === 'AbortError'
        outcomes.push({
          path,
          status: aborted ? 'timeout' : 'error',
          detail: aborted ? `no response in ${timeoutMs / 1000}s` : String(error),
          ok: isPass(aborted ? 'timeout' : 'error'),
        })
      } finally {
        clearTimeout(timer)
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(POOL, paths.length) }, worker))
  return outcomes.sort((a, b) => a.path.localeCompare(b.path))
}

function numericFlag(name: string, fallback: number): number {
  const flag = process.argv.find((arg) => arg.startsWith(`--${name}=`))
  if (!flag) return fallback
  const value = Number(flag.split('=')[1])
  return Number.isFinite(value) && value > 0 ? value : fallback
}

async function main(): Promise<void> {
  const target = process.argv[2]
  if (!target || target.startsWith('--')) {
    console.error('Usage: npx tsx scripts/drive-preview-crons.ts <preview-url> [--watch[=seconds]] [--only <path>] [--timeout=seconds]')
    process.exit(2)
  }

  const secret = process.env.CRON_SECRET
  if (!secret) {
    // Refuse rather than send `Bearer undefined`, which every cron route correctly rejects — and
    // which would otherwise produce a full sweep of 401s that reads like an auth misconfiguration
    // on the deployment rather than a missing value here.
    console.error('CRON_SECRET is not set in .env.local. Refusing to send an empty bearer token.')
    process.exit(2)
  }

  let baseUrl: string
  try {
    baseUrl = new URL(target.startsWith('http') ? target : `https://${target}`).origin
  } catch {
    console.error(`Not a URL: ${target}`)
    process.exit(2)
  }

  if (isProductionOrigin(baseUrl)) {
    console.error(
      'Refusing to drive crons against the production domain. Vercel already runs them there every ' +
        'minute; a second driver would double every queue tick.',
    )
    process.exit(2)
  }

  const onlyIndex = process.argv.indexOf('--only')
  const only = onlyIndex >= 0 ? process.argv[onlyIndex + 1] : undefined
  const all = cronPaths()
  const paths = only ? all.filter((path) => path === only) : all
  if (paths.length === 0) {
    console.error(`--only ${only} matches none of the ${all.length} cron paths in vercel.json`)
    process.exit(2)
  }

  const timeoutMs = numericFlag('timeout', 300) * 1000
  const watchFlag = process.argv.find((arg) => arg === '--watch' || arg.startsWith('--watch='))
  const watchMs = watchFlag ? numericFlag('watch', 60) * 1000 : null

  console.log(`Driving ${paths.length} cron path(s) against ${baseUrl}`)

  for (;;) {
    const outcomes = await tick(baseUrl, secret, paths, timeoutMs)
    for (const outcome of outcomes) {
      const mark = outcome.ok ? 'ok  ' : 'FAIL'
      console.log(`  ${mark} ${String(outcome.status).padEnd(7)} ${outcome.path}  ${outcome.detail}`)
    }
    const failed = outcomes.filter((outcome) => !outcome.ok)
    if (failed.length > 0) {
      console.log(`  ${failed.length} of ${outcomes.length} failed`)
      if (failed.some((outcome) => outcome.status === 401)) {
        console.log('  401 means the deployment\'s CRON_SECRET differs from the one in .env.local.')
      }
    }
    if (watchMs === null) {
      if (failed.length > 0) process.exit(1)
      return
    }
    await new Promise((resolve) => setTimeout(resolve, watchMs))
    console.log(`--- tick ---`)
  }
}

// Only run the CLI when invoked as one, so the exports above are importable from a test.
if (process.argv[1]?.endsWith('drive-preview-crons.ts')) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
