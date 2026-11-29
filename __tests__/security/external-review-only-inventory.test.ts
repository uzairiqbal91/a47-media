/**
 * ENG-925 — every side-effecting entry point is classified for external (review-only) users.
 *
 * Andre, 30 Sep: an external Mission Control user may LOOK and APPROVE/REJECT on their allowlisted
 * workspace, nothing else. This test walks every route handler that exports POST/PUT/PATCH/DELETE
 * (following `export { POST } from '...'` re-exports) and every `'use server'` file, and requires
 * each one to either call a gate that refuses external users or be listed below with its reason.
 *
 * It is an inventory, not proof: a gate token in the file does not show the gate runs before the
 * effect. The behaviour tests (`external-review-only.test.ts`) prove that for representative routes.
 * Its job is to make a NEW ungated mutating route fail here until someone classifies it.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(__dirname, '../..')
const APP = path.join(ROOT, 'src/app')

/** Calls that refuse an external user (kind `external`). */
const EXTERNAL_GATE = /\b(forbidIfExternal|forbidExternalUser|forbidIfLimited|assertCanGenerate|refuseExternalV1Actor)\(/
/** Staff-only sessions: an external user is never staff, so these refuse them too. */
const STAFF_GATE = /\b(requireStudioStaff|createStaffWorkspaceSession)\(/

/** (a) Approve / reject — ALLOWED for an external user on their own allowlisted workspace. */
const REVIEW: Record<string, string> = {
  'api/content-feed/[id]/review/route.ts': 'approve/reject a piece (assertCanReview); an external may not approve an agent-video storyboard (paid render)',
  'api/agent/[workspaceId]/approvals/[approvalId]/decision/route.ts': 'reject an agent approval request (assertCanReview); an external APPROVE is refused because every gated tool publishes or spends',
  'api/compliance/[pieceId]/approve/route.ts': 'compliance approve (configured approvers only)',
  'api/compliance/[pieceId]/reject/route.ts': 'compliance reject (configured approvers only)',
  'api/v1/compliance/[pieceId]/approve/route.ts': 'Bearer twin of compliance approve',
  'api/v1/compliance/[pieceId]/reject/route.ts': 'Bearer twin of compliance reject',
  'api/v1/content/[id]/review/route.ts': 'Bearer twin of content-feed review',
  'api/w/[workspaceId]/today/items/[itemId]/release/route.ts': 'ENG-1712 — approve a piece its slot held for a look (assertCanReview); the same approval as content-feed review',
  'api/w/[workspaceId]/today/items/[itemId]/take-back/route.ts': 'ENG-1862 — take back a Today story\'s approval (assertCanReview): whoever may approve may take it back (Andre, 3 Nov)',
  'api/content-feed/[id]/take-back/route.ts': 'ENG-1862 — take back a piece\'s approval (assertCanReview); the same people as content-feed review',
}

/** ENG-1017 — allowlist users may connect / disconnect on their own Mission Control client. Staff keep the same flow. */
const CONNECTORS: Record<string, string> = {
  'api/w/[workspaceId]/connectors/social/connect/route.ts': 'allowlist may connect a social account on their workspace',
  'api/w/[workspaceId]/connectors/social/route.ts': 'allowlist may disconnect a social account on their workspace',
  'api/w/[workspaceId]/connectors/social/choose/route.ts': 'ENG-2436 — allowlist may pick which of the offered accounts their workspace connects (finishes the same connect)',
  'api/w/[workspaceId]/connectors/wordpress/route.ts': 'allowlist may save or disconnect WordPress on their workspace',
  'api/w/[workspaceId]/connectors/wordpress/test/route.ts': 'allowlist may test WordPress credentials on their workspace',
}

/** Allowed: the caller's own account housekeeping, or a POST that only reads. No content, money, accounts or publishing. */
const HOUSEKEEPING: Record<string, string> = {
  'api/notifications/[id]/read/route.ts': 'mark a notification read',
  'api/notifications/mark-all-read/route.ts': 'mark notifications read',
  'api/onboarding/complete/route.ts': 'dismiss the consumer onboarding picker (own preference)',
  'api/dashboard/how-it-works/dismiss/route.ts': 'dismiss the consumer dashboard guide (own preference)',
  'api/saved-articles/route.ts': 'own bookmarks',
  'api/saved-articles/[articleId]/route.ts': 'own bookmarks',
  'api/settings/avatar/route.ts': 'own profile picture',
  'api/power-studio/resign-previews/route.ts': 'read-only: re-signs URLs of objects the caller owns',
  'api/connected-apps/[clientId]/route.ts': 'ENG-1986 — disconnect an MCP app from the caller\'s own account; only removes access, so everyone may (Andre, 14 Nov)',
  'api/attribution/claim/route.ts': 'ENG-2212 — records the caller\'s own ad-click sign-up once and clears the click cookie; touches no workspace',
  'api/share-links/[id]/route.ts': 'ENG-2465 — turn the caller\'s own share link off; only takes access away, so everyone may',
  'api/[[...path]]/route.ts': 'ENG-2304 — the JSON 404 for an /api path no route answers; reads nothing and changes nothing',
}

/**
 * ENG-2323 — the caller's OWN billing. The account, Stripe customer and card come from the session user
 * alone; `guest-own-billing.test.ts` proves it. Buying also needs `forbidGuestPurchase`.
 */
const OWN_BILLING: Record<string, string> = {
  'api/checkout/session/route.ts': 'buy a plan or extra usage for own account (forbidGuestPurchase)',
  'api/billing/auto-reload/route.ts': 'own auto-reload: on is a purchase (forbidGuestPurchase), off is open to everyone',
  'api/billing/portal/route.ts': 'Stripe portal for own customer: cancel, card, invoices, switch an existing plan',
}

/** Refused for an external user by an inline staff/admin check (an external user is never staff). */
const STAFF_ONLY: Record<string, string> = {
  'api/clients/[workspaceId]/archive/route.ts': 'publishers.is_staff',
  'api/clients/[workspaceId]/unarchive/route.ts': 'publishers.is_staff',
  'api/mission-control/ops-alerts/[id]/route.ts': 'is_staff RPC',
  'api/mission-control/connected-apps/[publisherId]/[clientId]/route.ts': 'ENG-2103 — is_staff RPC (requireStaffActor)',
  'api/workspaces/route.ts': 'is_staff RPC',
  'api/workspaces/migrate/route.ts': 'is_staff RPC',
  'api/ae-templates/route.ts': 'ADMIN_USER_IDS',
  'api/ae-templates/upload-url/route.ts': 'ADMIN_USER_IDS',
  'api/w/[workspaceId]/today/review/run-now/route.ts': 'isStaffActor',
  // ENG-1143 — builds the Stripe catalog + portal configuration; staff only.
  'api/billing/catalog/route.ts': 'is_staff RPC',
  // ENG-2040 — Fix slides' "Note for the whole post" starts a paid fix turn; isStaffActor runs before it.
  'api/content-feed/[id]/whole-note/route.ts': 'isStaffActor',
  // ENG-1316 — the Manual Video Upload slot. canOpenShowcaseReview lets in staff and the five named A47
  // reviewers (SHOWCASE_REVIEWER_EMAILS) only; an external user is neither. Same gate as dashboard/showcase-review/actions.ts.
  'api/showcase/uploads/route.ts': 'canOpenShowcaseReview (is_staff RPC or a named A47 showcase reviewer)',
}

/** Refused inside a shared handler module; the module must carry the gate. */
const DELEGATED: Record<string, string> = {
  'api/v1/compliance/[pieceId]/submit/route.ts': 'src/lib/api/v1/compliance-decision.ts',
  'api/v1/content/[id]/publish/social/route.ts': 'src/lib/api/v1/publish-social.ts',
  'api/v1/content/[id]/publish/wordpress/route.ts': 'src/lib/api/v1/publish-wordpress.ts',
  'api/v1/content/[id]/publish/workbench/route.ts': 'src/lib/api/v1/publish-workbench.ts',
  'api/v1/content/[id]/render/route.ts': 'src/lib/api/v1/start-content-paint.ts',
  'api/v1/content/[id]/render/slides/route.ts': 'src/lib/api/v1/start-content-paint.ts',
  'api/v1/publishers/[publisherId]/ai-images/route.ts': 'src/lib/api/v1/start-publisher-media.ts',
  'api/v1/publishers/[publisherId]/ai-videos/route.ts': 'src/lib/api/v1/start-publisher-media.ts',
  'api/v1/publishers/[publisherId]/ai-voice/route.ts': 'src/lib/api/v1/start-publisher-media.ts',
  'api/w/[workspaceId]/knowledge/route.ts': 'src/lib/knowledge/shelf-access.ts',
  'api/w/[workspaceId]/knowledge/upload/route.ts': 'src/lib/knowledge/shelf-access.ts',
  'api/w/[workspaceId]/knowledge/finalize/route.ts': 'src/lib/knowledge/shelf-access.ts',
  'api/w/[workspaceId]/knowledge/[itemId]/route.ts': 'src/lib/knowledge/shelf-access.ts',
  'api/w/[workspaceId]/knowledge/instagram/route.ts': 'src/lib/knowledge/shelf-access.ts',
  'api/w/[workspaceId]/knowledge/brief/route.ts': 'src/lib/knowledge/shelf-access.ts',
  'api/w/[workspaceId]/knowledge/brief/facts/[factId]/route.ts': 'src/lib/knowledge/shelf-access.ts',
  'api/w/[workspaceId]/knowledge/suggestions/route.ts': 'src/lib/knowledge/shelf-access.ts',
  'api/w/[workspaceId]/knowledge/suggestions/[suggestionId]/route.ts': 'src/lib/knowledge/shelf-access.ts',
  // ENG-1551 — staff-only brand book readings. The gate (forbidIfExternal, then isStaffActor) is shared.
  'api/w/[workspaceId]/brand-kit/brand-book/route.ts': 'src/lib/brand/brand-book-access.ts',
  'api/w/[workspaceId]/brand-kit/brand-book/[readingId]/values/[valueId]/route.ts': 'src/lib/brand/brand-book-access.ts',
  // ENG-1543 — staff-only style rounds. The gate (forbidIfExternal, then isStaffActor) is shared.
  'api/w/[workspaceId]/brand-kit/style-generations/route.ts': 'src/lib/brand/style-generation-access.ts',
  'api/w/[workspaceId]/brand-kit/style-generations/[generationId]/approve/route.ts': 'src/lib/brand/style-generation-access.ts',
  'api/w/[workspaceId]/brand-kit/style-generations/[generationId]/cancel/route.ts': 'src/lib/brand/style-generation-access.ts',
  'api/w/[workspaceId]/brand-kit/style-generations/[generationId]/variations/[letter]/retry/route.ts': 'src/lib/brand/style-generation-access.ts',
  'api/w/[workspaceId]/brand-kit/style-generations/[generationId]/variations/[letter]/adopt/route.ts': 'src/lib/brand/style-generation-access.ts',
  'api/w/[workspaceId]/brand-kit/style-generations/[generationId]/variations/[letter]/refine/route.ts': 'src/lib/brand/style-generation-access.ts',
  'api/w/[workspaceId]/brand-kit/style-generations/[generationId]/variations/[letter]/restore/route.ts': 'src/lib/brand/style-generation-access.ts',
  'api/w/[workspaceId]/brand-kit/reel-style-rounds/route.ts': 'src/lib/brand/style-generation-access.ts',
  'api/w/[workspaceId]/brand-kit/reel-style-rounds/[roundId]/variations/[letter]/adopt/route.ts': 'src/lib/brand/style-generation-access.ts',
  // ENG-1854 — the reel template gallery: staff only, external refused first.
  'api/w/[workspaceId]/brand-kit/reel-templates/route.ts': 'src/lib/clip-reel/reel-template-access.ts',
  // ENG-1855 — a reel look's note fix (a paid redo).
  'api/w/[workspaceId]/brand-kit/reel-style-rounds/[roundId]/variations/[letter]/note/route.ts': 'src/lib/brand/style-generation-access.ts',
  'api/clients/[workspaceId]/learning/rules/[id]/approve/route.ts': 'src/lib/learning/rule-route.ts',
  // ENG-137 — approve/reject call the existing review handlers (external reviewers allowed).
  // Reschedule is not a review: forbidIfExternal runs on that action before the slot moves.
  'api/mission-control/batch/route.ts': 'src/lib/mission-control/batch-actions.ts',
  'api/clients/[workspaceId]/learning/rules/[id]/dismiss/route.ts': 'src/lib/learning/rule-route.ts',
  'api/clients/[workspaceId]/learning/rules/[id]/revert/route.ts': 'src/lib/learning/rule-route.ts',
  // ENG-2082 — create, edit, run, and pause are thin routes. assertCanGenerate lives in the shared service.
  'api/automations/route.ts': 'src/lib/automation/manage.ts',
  'api/automations/[id]/route.ts': 'src/lib/automation/manage.ts',
  'api/automations/[id]/run/route.ts': 'src/lib/automation/manage.ts',
  'api/automations/[id]/toggle/route.ts': 'src/lib/automation/manage.ts',
  // ENG-2304 — the A47 Media API runs each tool through the MCP route, so it has the MCP's gates and no more.
  // An external user cannot get a token for either: api/api-keys and the OAuth consent both call
  // forbidExternalUser. The MCP also refuses an external user's spend (externalSpendRefused → forbidExternalUser).
  'api/v1/tools/[tool]/route.ts': 'src/app/api/mcp/route.ts',
}

/** No user session: provider webhooks and the internal effect executor authenticate a machine. */
const MACHINE: Record<string, string> = {
  'api/webhook/apify/route.ts': 'provider webhook',
  'api/webhook/byteplus-video/route.ts': 'provider webhook',
  'api/webhook/fal-kling-video/route.ts': 'provider webhook',
  'api/webhook/higgsfield/route.ts': 'provider webhook',
  'api/webhook/kling-video/route.ts': 'provider webhook',
  'api/webhook/stripe/route.ts': 'provider webhook',
  'api/webhook/topaz-upscale/route.ts': 'provider webhook (secret token; only triggers a status read)',
  'api/social/webhook/route.ts': 'provider webhook',
  'api/internal/agent-effects/route.ts': 'internal signed request',
  // ENG-1032 — the morning run hands each video to its own slot; CRON_SECRET bearer only.
  'api/cron/editorial-reels/route.ts': 'internal cron hand-off (CRON_SECRET)',
  // PR 1518 — the showcase logo burn worker; CRON_SECRET bearer only, no user session.
  'api/internal/showcase-logo/route.ts': 'internal worker hand-off (CRON_SECRET)',
  'api/internal/ad-captions/route.ts': 'internal caption burn (CRON_SECRET)',
  'api/internal/owned-video/route.ts': 'internal video copy (CRON_SECRET)',
  // ENG-1249 — Reframe's AI fill webhook; refused without fal's signature, then only a status read.
  'api/webhook/fal-reframe/route.ts': 'provider webhook (fal signature; only triggers a status read)',
  // ENG-947 — OAuth protocol calls from Claude/ChatGPT. No newsroom session to gate.
  // Consent (human click) and API-key revoke are gated; these two are not a user.
  'oauth/mcp/register/route.ts': 'public dynamic client registration; redirect URIs are allowlisted in code',
  'oauth/mcp/token/route.ts': 'token exchange for a client; the publisher was bound when they consented',
}

/** `'use server'` files that are not workspace actions. */
const SERVER_ACTIONS_EXEMPT: Record<string, string> = {
  '(marketing)/investors/actions.ts': 'public marketing enquiry form',
  '(site)/contact/actions.ts': 'public contact form (ENG-1186): emails the team, honeypot + per-IP limit, no database write',
  '(site)/about-us/actions.ts': 'public About us closing box (ENG-1300): emails the team, honeypot + per-IP limit, no database write',
  'mission-control/demo/actions.ts': 'Mission Control demo popup: a signed-in user writes their own publishers row (RLS)',
  'dashboard/showcase-review/actions.ts': 'staff and named showcase reviewers; a signed-in creator may open a published card in Power Studio',
  // ENG-1242 — owner-only: isOwner (confirmed owner email) redirects everyone else, externals included.
  'mission-control/(staff)/spend/actions.ts': 'owner-only spend limits (isOwner on every call)',
  // ENG-1412 — observe-only tags and play links; canOpenAbuseWatch is rechecked on every call.
  'mission-control/abuse-watch/actions.ts': 'Abuse watch reviewers only (canOpenAbuseWatch on every call); tags block nothing',
  // ENG-1783 — the showcase's staff list: requireStudioStaff on every call, and an external user is never staff.
  'internal/portfolio/actions.ts': 'staff only (requireStudioStaff on every call): edit, hide, reorder and star showcase pieces',
  // ENG-1891 / ENG-2006 — Ad review keep / fix / drop; requireStaff (is_staff RPC, fails closed) runs first.
  'mission-control/(staff)/ads/review/[videoId]/actions.ts': 'staff only (requireStaff on every call): save an ad review, and its comment may become an ads lesson',
  // ENG-1942 — Recipe check keep / fix / drop; requireStaff runs before any read or write.
  'mission-control/(staff)/ads/review/recipes/[adId]/actions.ts': 'staff only (requireStaff on every call): save a recipe review',
  // ENG-2100 — Universal ad lessons approve / undo / dismiss; requireStaff runs before any read or write.
  'mission-control/(staff)/ads/review/universal/actions.ts': 'staff only (requireStaff on every call): approve, undo or dismiss a universal ad lesson',
}

const MUTATING_EXPORT =
  /export\s+(?:async\s+function\s+|const\s+)(POST|PUT|PATCH|DELETE)\b|export\s*\{[^}]*\b(POST|PUT|PATCH|DELETE)\b[^}]*\}/

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

/** The route file's source plus the sources of any modules it re-exports handlers from. */
function sourceWithReexports(file: string): string {
  const src = readFileSync(file, 'utf8')
  const targets = [...src.matchAll(/export\s*\{[^}]*\}\s*from\s*['"](\.[^'"]+)['"]/g)].map((m) => m[1])
  return [src, ...targets.map((t) => readFileSync(path.resolve(path.dirname(file), `${t}.ts`), 'utf8'))].join('\n')
}

const rel = (file: string) => path.relative(APP, file).split(path.sep).join('/')
const allFiles = walk(APP)
const mutatingRoutes = allFiles.filter((f) => f.endsWith('route.ts') && MUTATING_EXPORT.test(readFileSync(f, 'utf8')))
const serverActionFiles = allFiles.filter((f) => /^\s*['"]use server['"]/.test(readFileSync(f, 'utf8')))
const classified = { ...REVIEW, ...CONNECTORS, ...HOUSEKEEPING, ...OWN_BILLING, ...STAFF_ONLY, ...DELEGATED, ...MACHINE }

describe('ENG-925 external review-only inventory', () => {
  it('finds the route surface (guards the walker itself)', () => {
    expect(mutatingRoutes.length).toBeGreaterThan(150)
    expect(mutatingRoutes.map(rel)).toContain('api/brand-kits/[id]/ingest/route.ts')
    expect(mutatingRoutes.map(rel)).toContain('api/ai-images/route.ts') // a re-export
  })

  it('every mutating route refuses external users or is classified', () => {
    const unclassified = mutatingRoutes
      .map((file) => ({ file, key: rel(file), src: sourceWithReexports(file) }))
      .filter(({ key, src }) => !(key in classified) && !EXTERNAL_GATE.test(src) && !STAFF_GATE.test(src))
      .map(({ key }) => key)
    expect(unclassified).toEqual([])
  })

  it('every approve/reject route authorizes a REVIEWER', () => {
    // Listed as review, a route must still check who may review (the workspace review gate, a
    // configured compliance approver, or the shared Bearer handler that does).
    const REVIEW_AUTH = /\bassertCanReview\(|\bisApprover\b|\bhandleV1ComplianceDecision\(|\bhandleV1ReviewDecision\(/
    for (const key of Object.keys(REVIEW)) {
      expect(REVIEW_AUTH.test(sourceWithReexports(path.join(APP, key))), key).toBe(true)
    }
  })

  it('the own-billing list is exactly these three routes, and every way to spend keeps the purchase gate (ENG-2323)', () => {
    expect(Object.keys(OWN_BILLING).sort()).toEqual([
      'api/billing/auto-reload/route.ts', 'api/billing/portal/route.ts', 'api/checkout/session/route.ts',
    ])
    for (const key of ['api/checkout/session/route.ts', 'api/billing/auto-reload/route.ts']) {
      expect(/\bforbidGuestPurchase\(user\.id\)/.test(readFileSync(path.join(APP, key), 'utf8')), key).toBe(true)
    }
  })

  it('WordPress publish refuses before its paid claim check, beginPublishing and the claim row (ENG-925 F2)', () => {
    // Textual order stands in for run order inside the one shared function (cookie route and Bearer
    // `/api/v1` both call it). The behaviour test proves the same thing by running it.
    const src = readFileSync(path.join(APP, 'api/social/wordpress/publish/route.ts'), 'utf8')
    const body = src.slice(src.indexOf('export async function executeWordPressPublish('))
    const at = (pattern: RegExp) => {
      const index = body.search(pattern)
      expect(index, String(pattern)).toBeGreaterThan(-1)
      return index
    }
    const gate = at(/forbidIfExternal\(service, actorUserId\)/)
    expect(gate).toBeGreaterThan(at(/resolveWorkspaceActor\(/))
    expect(gate).toBeLessThan(at(/checkClaims\(\{/))
    expect(gate).toBeLessThan(at(/beginPublishing\(service/))
    expect(gate).toBeLessThan(at(/rpc\('try_claim_post_upload'/))
  })

  it('every delegated module carries the external gate', () => {
    for (const [key, module] of Object.entries(DELEGATED)) {
      expect(EXTERNAL_GATE.test(readFileSync(path.join(ROOT, module), 'utf8')), `${key} -> ${module}`).toBe(true)
    }
  })

  it('every classified entry still exists and still mutates (no stale exemptions)', () => {
    const live = new Set(mutatingRoutes.map(rel))
    const stale = Object.keys(classified).filter((key) => !live.has(key))
    expect(stale).toEqual([])
    for (const key of Object.keys(SERVER_ACTIONS_EXEMPT)) expect(existsSync(path.join(APP, key)), key).toBe(true)
  })

  it("every 'use server' file refuses external users or is classified", () => {
    const unclassified = serverActionFiles
      .map((file) => ({ key: rel(file), src: readFileSync(file, 'utf8') }))
      .filter(({ key, src }) => !(key in SERVER_ACTIONS_EXEMPT) && !EXTERNAL_GATE.test(src))
      .map(({ key }) => key)
    expect(unclassified).toEqual([])
    expect(serverActionFiles.map(rel)).toContain('w/[workspaceId]/actions.ts')
  })
})
