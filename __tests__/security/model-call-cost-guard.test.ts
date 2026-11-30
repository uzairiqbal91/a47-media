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

/** A route that names one of these charges usage or rate-limits the caller. */
const COST_GUARD = /deduct_credits|usage_take|refund_usage_difference|checkRateLimit\(|checkDbRateLimit\(|enforceEnhanceRateLimit\(|enforceRewriteRateLimit\(|consumeRateLimit\(/

/** Route files allowed to call a model with neither, and why. Keep this short. */
const LISTED: Record<string, string> = {}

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

/** Names imported from `@/lib/ai` or `@/lib/ai/<module>` that make a model call. */
export function modelCallsImported(source: string): string[] {
  const names: string[] = []
  const imports = /import\s*\{([^}]*)\}\s*from\s*['"]@\/lib\/ai(?:\/[\w-]+)?['"]/g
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
    expect(COST_GUARD.test(source), `${file} calls a model with no charge and no rate limit`).toBe(true)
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
  })
})

/**
 * Model calls a person can trigger that are uncharged and reached through a lib helper. Each is
 * bounded some other way; these pins fail if that bound is removed.
 */
describe('pinned: uncharged model calls bounded another way (ENG-2488)', () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8')

  it('brand-kit upload scoring (one Gemini Flash vision call) runs once per picture, deduplicated by sha1 per kit', () => {
    const route = read('src/app/api/w/[workspaceId]/brand-kit/assets/promote/route.ts')
    expect(route).toContain('scoreUploadedBrandAsset(')
    expect(route).toContain(".eq('sha1', sha1)")
    expect(route.indexOf(".eq('sha1', sha1)")).toBeLessThan(route.indexOf('scoreUploadedBrandAsset('))
  })

  it('MCP set_up_brand_voice claims one of the day\'s free drafts before its model call', () => {
    const voice = read('src/lib/mcp/brand-voice.ts')
    const claim = voice.indexOf('claimFreeDraft)(')
    const call = voice.indexOf("tag: 'mcp.brand-voice'")
    expect(claim).toBeGreaterThan(-1)
    expect(call).toBeGreaterThan(claim)
  })
})
