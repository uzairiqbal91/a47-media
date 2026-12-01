/**
 * ENG-2488 — a TRIPWIRE, not a guarantee: every API route that imports a model-calling function
 * directly must either charge the person's usage or rate-limit them, or be listed below with a reason.
 *
 * Found by the ENG-2488 review: one editor route called Sonnet at A47's cost with no limit, while its
 * three siblings were limited. Nothing said the next one had to be. This catches that shape of
 * mistake in a route file. It does NOT follow imports into `src/lib`: about 45 routes reach a model
 * through a lib helper, and those are covered by their own charges, staff gates or limits (see the
 * pinned cases at the bottom). Finding a guard's name in a file is not proof the guard runs first;
 * the route's own tests prove the order.
 */
import { describe, expect, it } from 'vitest'
import * as fs from 'node:fs'
import * as path from 'node:path'

/** Functions that make a paid model call when invoked. */
const MODEL_CALL = /^(callOpenRouter\w*|callGemini\w*|generateGptImage|generateSingleImage)$/

/**
 * A route that names one of these (outside comments) charges usage or rate-limits the caller across
 * every server copy. The in-memory `checkRateLimit` is NOT one: it counts per server copy, so it does
 * not cap spend; a route guarded only by it is listed below.
 */
const COST_GUARD = /deduct_credits|usage_take|refund_usage_difference|checkDbRateLimit\(|enforceEnhanceRateLimit\(|enforceRewriteRateLimit\(/

/** Route files allowed to call a model with neither, and why. Keep this short. */
const LISTED: Record<string, string> = {
  'src/app/api/ai-videos/ugc-brief/route.ts':
    'Limited only per server copy (in-memory checkRateLimit, 8 a minute). Weaker than a database limit; known, not yet moved.',
}

/** The source without comments, so a guard named only in a comment does not count. */
function code(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

const API_ROOT = path.join(process.cwd(), 'src', 'app')

function routeFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...routeFiles(full))
    else if (entry.name === 'route.ts') out.push(full)
  }
  return out
}

/**
 * Model-calling names imported from `@/lib/ai` or any module under it, including a namespace import
 * of a module that makes model calls. Helpers that call a model inside another lib module (for example
 * a topic-search helper) are not seen: this is a tripwire for the direct shape only.
 */
export function modelCallsImported(source: string): string[] {
  const names: string[] = []
  const namespaces = /import\s*\*\s*as\s+\w+\s+from\s*['"]@\/lib\/ai(?:\/(openrouter|gemini-image|gpt-image|seedream))?['"]/g
  for (const match of source.matchAll(namespaces)) names.push(`* from ${match[1] ?? 'ai'}`)
  const imports = /import\s*\{([^}]*)\}\s*from\s*['"]@\/lib\/ai(?:\/[\w-]+)*['"]/g
  for (const match of source.matchAll(imports)) {
    for (const raw of match[1].split(',')) {
      const name = raw.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]
      if (MODEL_CALL.test(name)) names.push(name)
    }
  }
  return names
}

describe('every route that calls a model directly charges or rate-limits (ENG-2488 tripwire)', () => {
  const routes = routeFiles(API_ROOT)
    .map((file) => ({ file: path.relative(process.cwd(), file), source: fs.readFileSync(file, 'utf8') }))
    .filter(({ source }) => modelCallsImported(source).length > 0)

  it('finds the routes it is meant to watch (the scan is not empty)', () => {
    expect(routes.length).toBeGreaterThanOrEqual(5)
  })

  it.each(routes.map((r) => [r.file, r.source] as const))('%s charges, rate-limits, or is listed', (file, source) => {
    if (LISTED[file]) return
    expect(COST_GUARD.test(code(source)), `${file} calls a model with no charge and no cross-server rate limit`).toBe(true)
  })

  it('every listed route still exists and still calls a model', () => {
    for (const file of Object.keys(LISTED)) {
      expect(routes.map((r) => r.file)).toContain(file)
    }
  })

  it('positive control: an unguarded model import is caught, an aliased one too', () => {
    const unguarded = "import { callOpenRouter } from '@/lib/ai'\nexport async function POST() { await callOpenRouter('s', 'u', {}) }"
    expect(modelCallsImported(unguarded)).toEqual(['callOpenRouter'])
    expect(COST_GUARD.test(unguarded)).toBe(false)
    expect(modelCallsImported("import { type X, callOpenRouterVision as see } from '@/lib/ai/openrouter'")).toEqual(['callOpenRouterVision'])
    expect(modelCallsImported("import * as or from '@/lib/ai/openrouter'")).toEqual(['* from openrouter'])
    // A guard named only in a comment, or the per-server in-memory limiter, does not count.
    expect(COST_GUARD.test(code('// checkDbRateLimit(key)\nawait callOpenRouter()'))).toBe(false)
    expect(COST_GUARD.test(code('checkRateLimit(key, 8, 60_000)'))).toBe(false)
  })
})

/**
 * Model calls a person can trigger that are uncharged and reached through a lib helper. Each is
 * bounded some other way; these pins fail if that bound is removed.
 */
describe('pinned: uncharged model calls bounded another way (ENG-2488)', () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')

  // Bounded per distinct picture (sha1 per kit) and, since ENG-2502, per person: over the cap the
  // picture is saved unscored and the background pass scores it. The pin keeps both bounds in place.
  it('brand-kit upload scoring (one Gemini Flash vision call) runs once per distinct picture and is capped per person', () => {
    const route = read('src/app/api/w/[workspaceId]/brand-kit/assets/promote/route.ts')
    expect(route).toContain('scoreUploadedBrandAsset(')
    expect(route).toContain(".eq('sha1', sha1)")
    expect(route.indexOf(".eq('sha1', sha1)")).toBeLessThan(route.indexOf('scoreUploadedBrandAsset('))
    expect(route).toContain('brandPictureScoreAllowed(user.id)')
    expect(route.indexOf('brandPictureScoreAllowed(user.id)')).toBeLessThan(route.indexOf('scoreUploadedBrandAsset(client'))
  })

  it('MCP set_up_brand_voice claims one of the day\'s free drafts before its model call', () => {
    const voice = read('src/lib/mcp/brand-voice.ts')
    const claim = voice.indexOf('claimFreeDraft)(')
    const call = voice.indexOf("tag: 'mcp.brand-voice'")
    expect(claim).toBeGreaterThan(-1)
    expect(call).toBeGreaterThan(claim)
  })
})
