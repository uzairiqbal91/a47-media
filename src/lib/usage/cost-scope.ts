/**
 * ENG-1142 — measure the exact OpenRouter cost of the model calls a piece of work makes.
 *
 * Exact-cost items (Flare / GPT images, video Enhance, Power Studio prompt chat) HOLD a ceiling
 * before the call and settle down to `usageCents(cost)` afterwards (`refund_usage_difference`).
 * The cost comes from the usage meter's in-process tap (`onAiUsage`), which every OpenRouter
 * helper fires with OpenRouter's own `usage.cost`.
 *
 * Attribution uses AsyncLocalStorage, not a global counter: one Vercel instance serves several
 * requests at once, so a plain listener would add another user's calls to this one. The tap runs
 * synchronously inside the caller's async context, so `getStore()` sees the right scope. Scopes
 * nest; a cost is added to the innermost scope and every scope around it.
 *
 * Node-only (`node:async_hooks`). Never import from a client component or the workflow-safe
 * tool registry.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { onAiUsage, type AiUsageEvent } from '@/lib/ai/usage-meter'

interface CostScope {
  parent: CostScope | null
  costUsd: number
  calls: number
  /** A successful call that reported no cost: the total is a floor, not the exact figure. */
  unpriced: number
}

const storage = new AsyncLocalStorage<CostScope>()
let subscribed = false

function ensureSubscribed(): void {
  if (subscribed) return
  subscribed = true
  onAiUsage((event: AiUsageEvent) => {
    let scope = storage.getStore() ?? null
    const cost = typeof event.costUsd === 'number' && Number.isFinite(event.costUsd) && event.costUsd > 0
      ? event.costUsd
      : 0
    const unpriced = event.status === 'ok' && (event.costUsd == null || !Number.isFinite(event.costUsd))
    while (scope) {
      scope.costUsd += cost
      scope.calls += 1
      if (unpriced) scope.unpriced += 1
      scope = scope.parent
    }
  })
}

export interface MeasuredCost<T> {
  value: T
  /** Sum of OpenRouter's reported cost for every call made inside the scope, in USD. */
  costUsd: number
  calls: number
  /** True only when at least one call ran and every successful call reported its cost (no calls = unknown, keep the hold). */
  complete: boolean
}

export async function measureAiCost<T>(fn: () => Promise<T>): Promise<MeasuredCost<T>> {
  ensureSubscribed()
  const scope: CostScope = { parent: storage.getStore() ?? null, costUsd: 0, calls: 0, unpriced: 0 }
  const value = await storage.run(scope, fn)
  return { value, costUsd: scope.costUsd, calls: scope.calls, complete: scope.unpriced === 0 && scope.calls > 0 }
}

/**
 * Like {@link measureAiCost}, but also reports the cost when `fn` throws (the hold is then
 * usually refunded in full by the caller; the cost is for logging).
 */
export async function measureAiCostSettled<T>(
  fn: () => Promise<T>,
): Promise<{ ok: true; value: T; costUsd: number; complete: boolean } | { ok: false; error: unknown; costUsd: number; complete: boolean }> {
  ensureSubscribed()
  const scope: CostScope = { parent: storage.getStore() ?? null, costUsd: 0, calls: 0, unpriced: 0 }
  try {
    const value = await storage.run(scope, fn)
    return { ok: true, value, costUsd: scope.costUsd, complete: scope.unpriced === 0 && scope.calls > 0 }
  } catch (error) {
    return { ok: false, error, costUsd: scope.costUsd, complete: scope.unpriced === 0 && scope.calls > 0 }
  }
}

/**
 * The usage to give back after an exact-cost call: hold − exact, never negative, and nothing
 * when the cost is unknown (an unpriced call keeps the whole hold — never charge MORE than the
 * hold, never guess LESS than the real cost).
 */
export function exactCostRefundCents(holdCents: number, exactCents: number, complete: boolean): number {
  if (!complete || !Number.isFinite(exactCents) || exactCents < 0) return 0
  return Math.max(0, holdCents - exactCents)
}
