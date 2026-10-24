/**
 * ENG-1609 — one ambient cost attribution for everything a piece, an agent task, a morning or a
 * research search does.
 *
 * ENG-1141 made every vendor call ABLE to say which workspace, run, task and plan item it served, but
 * only by threading a `CostAttribution` through each caller's options. Most judges, checks and probes
 * deep inside a render never received one: on production (16–23 Oct) 77% of `ai_call_usage` rows had
 * no run, task or plan item and a third had no workspace. So the work's entry point opens a scope
 * here, and the usage meter (`recordAiUsage`) and the vendor ledger (`recordVendorCost`) fill any id
 * the call site did not pass from the scope the call runs inside. A field the call site names always
 * wins (`mergeCostAttribution`).
 *
 * Where scopes open: the effect executor around each handler and `executeAgentTool` (workspace, agent
 * task, user); each piece's entry (`…ForRun`: run, then its workspace and task once the row is read);
 * the morning (`planTheDay`: its routine run and the morning's own tally); a research search; a reel;
 * ENG-1627: a morning contender's watch (`vetCandidate`), the hunt's advance (`advanceVideoHunt`) and
 * an article's picture steps, each in a slot or step of its own.
 *
 * ── Workflow DevKit ──
 * A scope does not cross a step boundary: a step runs in its own invocation. Open the scope INSIDE
 * the step that does the work, never around `'use step'` calls in a workflow body.
 *
 * Node-only (`node:async_hooks`). Never import from a client component, a workflow body, or the
 * workflow-safe tool registry; a workflow step reaches it with a dynamic `await import(…)`.
 * `usage-meter.ts` cannot import this file (it has zero imports), so this file registers its reader
 * there on load.
 */
import { AsyncLocalStorage } from 'node:async_hooks'

import { registerAmbientCostAttribution, type CostAttribution } from './usage-meter'

interface AttributionScope {
  /** What this scope set itself. `addCostAttribution` fills its gaps; nothing overwrites it. */
  own: CostAttribution
  /** What `addCostAttribution` must name to fill this scope: the run id, or the work's own id. */
  key: string | null
  parent: AttributionScope | null
}

// One store per process, even if a bundler duplicates this module.
const STORAGE_KEY = Symbol.for('a47.cost-attribution.storage')
const registry = globalThis as unknown as Record<symbol, AsyncLocalStorage<AttributionScope> | undefined>
const storage: AsyncLocalStorage<AttributionScope> = registry[STORAGE_KEY] ?? (registry[STORAGE_KEY] = new AsyncLocalStorage<AttributionScope>())

const ID_FIELDS = ['workspaceId', 'taskId', 'publisherId', 'runId', 'planItemId'] as const
const present = (value: string | null | undefined): value is string => typeof value === 'string' && value.length > 0

function clean(attribution: CostAttribution | null | undefined): CostAttribution {
  const own: CostAttribution = {}
  if (!attribution) return own
  for (const field of ID_FIELDS) {
    if (present(attribution[field])) own[field] = attribution[field]
  }
  if (attribution.onCost) own.onCost = attribution.onCost
  return own
}

/**
 * The innermost scope's attribution, its gaps filled from the scopes around it. An outer scope of a
 * DIFFERENT workspace lends nothing (its task and run belong to another client).
 */
export function currentCostAttribution(): CostAttribution | null {
  let scope = storage.getStore() ?? null
  if (!scope) return null
  const resolved: CostAttribution = {}
  while (scope) {
    const own = scope.own
    if (present(resolved.workspaceId) && present(own.workspaceId) && own.workspaceId !== resolved.workspaceId) break
    for (const field of ID_FIELDS) {
      if (!present(resolved[field]) && present(own[field])) resolved[field] = own[field]
    }
    if (!resolved.onCost && own.onCost) resolved.onCost = own.onCost
    scope = scope.parent
  }
  return resolved
}

registerAmbientCostAttribution(currentCostAttribution)

/**
 * Run `fn` with `attribution` as the ambient cost attribution of every vendor call inside it.
 * `scopeKey` (default: the run id) is what `addCostAttribution` must name to add to this scope.
 */
export function withCostAttribution<T>(
  attribution: CostAttribution | null | undefined,
  fn: () => Promise<T>,
  scopeKey?: string | null,
): Promise<T> {
  const own = clean(attribution)
  return storage.run({ own, key: scopeKey ?? own.runId ?? null, parent: storage.getStore() ?? null }, fn)
}

/**
 * Fill the gaps of a scope once the work's row is read (a piece's workspace, user and agent task —
 * see `runCostAttribution`; a reel's workspace, plan item and task). Applies ONLY to an innermost
 * scope opened under this same key, so a loader shared with other paths (an export, a replay) can
 * call it safely: outside its own scope it changes nothing. Never overwrites a field the scope has.
 */
export function addCostAttribution(scopeKey: string, attribution: CostAttribution | null | undefined): void {
  const scope = storage.getStore()
  if (!scope || !scope.key || scope.key !== scopeKey) return
  const extra = clean(attribution)
  if (present(scope.own.runId) && present(extra.runId) && extra.runId !== scope.own.runId) return
  if (present(scope.own.workspaceId) && present(extra.workspaceId) && extra.workspaceId !== scope.own.workspaceId) return
  for (const field of ID_FIELDS) {
    if (!present(scope.own[field]) && present(extra[field])) scope.own[field] = extra[field]
  }
}
