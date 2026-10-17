/**
 * Which Vercel environment started an agent task — and why anything settling a task must ask.
 *
 * ── The failure this exists for (2026-08-16, 2026-08-18) ──
 * The Vercel Workflow backend "isolates data per environment (production, preview, development)"
 * (`node_modules/workflow/docs/deploying/world/vercel-world.mdx:31`). Vercel also runs crons on
 * PRODUCTION deployments only. Put those together with a database shared across environments and
 * `/api/cron/agent-reconcile` — running as production, every minute — reads a preview-started task,
 * asks *production's* run store for its run, gets `WorkflowRunNotFoundError`, and settles the task
 * `failed` with `workflow_run_not_found`.
 *
 * The reconciler was not wrong to do that: a run held in another environment's store is byte-for-byte
 * indistinguishable from a run that was pruned, and treating a pruned run as terminal is the fix that
 * ended the 17-day cron outage. What it lacked was any way to tell "not mine" from "gone". Measured
 * cost: task `ef9d6ab1…` was settled `failed` 52s after creation on 2026-08-18 and then kept writing
 * step events for another 17 seconds, because the agent was alive the whole time.
 *
 * ── Why NULL means "mine" ──
 * Every task written before this column existed carries NULL, as does every task started from a
 * local dev machine (no `VERCEL_ENV`). Treating NULL as foreign would strand all of them forever;
 * treating it as own-environment keeps production behaviour byte-identical to what it was before the
 * stamp existed. The guard is therefore additive: it can only ever REMOVE a foreign row from a
 * candidate set, never add one.
 *
 * ── The one exception (ENG-1360) ──
 * A foreign task that has not been written for a DAY is closed by `loadAbandonedForeignTasks` in the
 * reconciler, on time alone and without asking any run store: a local dev server that stopped left
 * clients' conversations blocked for weeks. A day is far past any live turn; `waiting` is never aged.
 */

/**
 * The only values Vercel sets. Validated rather than trusted because the result is interpolated into
 * a PostgREST filter string, and an unvalidated value there is an injection seam — the same reason
 * cursor pagination validates its timestamp and UUID before interpolating.
 */
const KNOWN_ENVIRONMENTS: ReadonlySet<string> = new Set(['production', 'preview', 'development'])

/**
 * The environment this code is running as, or `null` off-platform (local dev, tests, workers).
 * `null` deliberately disables the guard rather than inventing a default: a local reconcile run
 * should behave exactly as it did before this column existed.
 */
export function currentOriginEnv(): string | null {
  const value = process.env.VERCEL_ENV
  if (typeof value !== 'string' || !KNOWN_ENVIRONMENTS.has(value)) return null
  return value
}

/**
 * The PostgREST `.or()` filter that keeps a query to rows this environment owns, or `null` when the
 * environment is unknown and the caller should not filter at all.
 *
 * Applied at CANDIDATE-LOAD time, never inside a settle path. A foreign row filtered at load is
 * never a candidate, never consumes one of the 25 batch slots, and never has its `updated_at`
 * bumped — so it cannot displace real work from the head of the queue. A check inside the settle
 * path would instead leave that row cycling through every batch, forever, which is the exact shape
 * of the wedge this subsystem already suffered once.
 */
export function ownEnvironmentFilter(): string | null {
  const current = currentOriginEnv()
  if (!current) return null
  return `origin_env.is.null,origin_env.eq.${current}`
}
