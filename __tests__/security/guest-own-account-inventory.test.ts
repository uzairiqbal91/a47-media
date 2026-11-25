/**
 * ENG-2365 — what a review-only guest may do in each place ENG-925 gated, as a checked-in table.
 *
 * Columns: BEFORE (main, 24 Nov) / switch OFF / switch ON (`GUEST_OWN_ACCOUNT_ENABLED=true`).
 * - OPENS, class a (the caller's own account only):               blocked / blocked / open
 * - OPENS, class b (takes an id; the object must be the guest's):  blocked / blocked / open for their own only
 * - STAYS_BLOCKED (class c, and anything unsure):                  blocked / blocked / blocked
 * - everything without an ENG-925 gate (approve and reject, connectors, own housekeeping, webhooks, staff
 *   only): the same in all three, listed with its reason in `external-review-only-inventory.test.ts`.
 *   The billing portal and auto-reload off opened with ENG-2323 in every column but BEFORE.
 *
 * A file opens only by passing `'own_account'` to its gate. This test fails when a file gains or loses that,
 * or a new gated file appears, until someone puts it in the right list. `guest-own-account.test.ts` runs them.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MCP_AUTOMATION_TOOL_NAMES, MCP_B2C_TOOL_NAMES, MCP_POST_IT_TOOL_NAMES, mcpToolRequiresStaff } from '@/lib/mcp/tool-access'
import { EXPECTED_AGENT_TOOLS } from '@/lib/agent/tool-registry-types'
import { BRAND_TOOLS } from '@/lib/workspace/brand-launch'

const SRC = path.resolve(__dirname, '../../src')

const OPENS: Record<string, ['a' | 'b', string]> = {
  'app/api/v1/ai-images/route.ts': ['a', 'make pictures; references must be in the person\'s own folder'],
  'app/api/v1/ai-images/configure/route.ts': ['a', 'pick a picture model; own references'],
  'app/api/v1/ai-images/enhance-prompt/route.ts': ['a', 'improve a picture prompt; own references'],
  'app/api/v1/ai-images/upload-reference/route.ts': ['b', 'upload a reference, or reuse an own picture by id'],
  'app/api/v1/ai-images/[id]/route.ts': ['b', 'delete an own picture'],
  'app/api/v1/ai-images/[id]/edits/route.ts': ['b', 'edit an own picture (paid); its file must be in the own folder'],
  'app/api/v1/ai-images/[id]/decompositions/route.ts': ['b', 'split an own picture into layers (paid); same'],
  'app/api/v1/ai-videos/route.ts': ['a', 'make videos; every input must be an own upload'],
  'app/api/v1/ai-videos/configure/route.ts': ['a', 'pick a video model; own uploads'],
  'app/api/v1/ai-videos/enhance-prompt/route.ts': ['a', 'improve a video prompt; own uploads'],
  'app/api/v1/ai-videos/upload-audio/route.ts': ['a', 'upload into the own folder'],
  'app/api/v1/ai-videos/upload-frame/route.ts': ['b', 'upload a frame, or reuse an own picture by id'],
  'app/api/v1/ai-videos/upload-video/route.ts': ['b', 'upload a clip, or reuse an own video by id (copy-own-video-reference.ts)'],
  'app/api/v1/ai-videos/normalize-reference/route.ts': ['a', 'prepare an own upload'],
  'app/api/v1/ai-videos/[id]/route.ts': ['b', 'delete or cancel an own video; only files in the own folder are removed'],
  'app/api/v1/ai-videos/[id]/extend-source/route.ts': ['b', 'reuse an own video as the clip to extend'],
  'app/api/v1/ai-videos/[id]/promote/route.ts': ['b', '1080p of an own preview (paid)'],
  'app/api/ai-videos/ugc-brief/route.ts': ['a', 'read a product page for an ad script'],
  'app/api/ai-videos/product-hero-brief/route.ts': ['a', 'read a product page for a pack shot'],
  'app/api/v1/video-upscales/route.ts': ['b', 'sharpen an own video (paid)'],
  'app/api/v1/video-upscales/quote/route.ts': ['b', 'its price'],
  'app/api/v1/video-reframes/route.ts': ['b', 'reshape an own video (paid)'],
  'app/api/v1/video-reframes/quote/route.ts': ['b', 'its price'],
  'app/api/v1/background-removals/route.ts': ['b', 'remove the background of an own file (paid)'],
  'app/api/v1/background-removals/quote/route.ts': ['b', 'its price'],
  'app/api/v1/ai-voice/route.ts': ['b', 'a voiceover; a cloned voice must be the person\'s own (checkGuestVoice)'],
  'app/api/v1/ai-voice/[id]/route.ts': ['b', 'delete an own voiceover'],
  'app/api/voices/route.ts': ['b', 'clone a voice; client_workspace_id only for an own workspace'],
  'app/api/voices/[id]/route.ts': ['b', 'rename or delete an own cloned voice'],
  'app/api/voices/[id]/refresh/route.ts': ['b', 'check an own cloned voice'],
  'app/api/music/route.ts': ['a', 'make music'],
  'app/api/v1/music/[id]/route.ts': ['b', 'delete an own track'],
  'app/api/audio-scenes/route.ts': ['b', 'a sound scene; references are own files'],
  'app/api/audio-scenes/[id]/route.ts': ['b', 'delete an own sound scene'],
  'app/api/audio-scenes/assets/route.ts': ['a', 'upload a sound reference'],
  'app/api/audio-scenes/assets/[id]/route.ts': ['b', 'delete an own sound reference'],
  'app/api/power-studio/projects/route.ts': ['a', 'save a Power Studio project'],
  'app/api/power-studio/projects/[id]/route.ts': ['b', 'change or delete an own project'],
  'app/api/power-studio/extend-canvas/route.ts': ['b', 'a project from an own video'],
  'app/api/power-studio/prompt-chat/route.ts': ['a', 'prompt chat (paid); reads own files only'],
  'app/api/media-library/[type]/[id]/metadata/route.ts': ['b', 'name or favourite an own item'],
  'app/api/api-keys/route.ts': ['a', 'make a key; every call it makes re-reads the guest\'s limits'],
  'app/api/api-keys/[id]/revoke/route.ts': ['b', 'revoke an own key'],
  'app/oauth/mcp/consent/route.ts': ['a', 'connect Claude or ChatGPT to the own account; same limits as a key'],
  'app/api/mcp/route.ts': ['b', 'the customer chat tools; a named workspace must be an own one (guest-workspace-gate.ts)'],
  'app/api/mcp/chat-photo/route.ts': ['a', 'save a chat photo to the own library'],
  'lib/mcp/chat-photo-tools.ts': ['a', 'chat photo tools'],
  'lib/mcp/my-brand.ts': ['a', 'change their own brand: a brand they made (workspace-brand.ts), or their personal one'],
  'app/dashboard/showcase-review/actions.ts': ['a', 'open a published showcase card as an own project (its poster, its one reference picture, its prompt); unpublished cards and publishing stay with staff and reviewers'],
  'lib/mcp/gallery/page.ts': ['a', 'the own library in chat'],
  'lib/billing/route-helpers.ts': ['a', 'buying on the own account (checkout, auto-reload on; ENG-2323)'],
}

type Blocked = 'AGENT' | 'WORKSPACE' | 'AUTOMATION' | 'PUBLISHING' | 'MACHINE' | 'OWN_BRAND' | 'RETIRED'

const STAYS_BLOCKED: Record<string, Blocked> = {
  // agent chat and its tools in a workspace
  'app/api/agent/[workspaceId]/approvals/[approvalId]/decision/route.ts': 'AGENT',
  'app/api/agent/[workspaceId]/chat/route.ts': 'AGENT',
  'app/api/agent/[workspaceId]/conversations/[conversationId]/archive/route.ts': 'AGENT',
  'app/api/agent/[workspaceId]/conversations/[conversationId]/messages/route.ts': 'AGENT',
  'app/api/agent/[workspaceId]/conversations/[conversationId]/unarchive/route.ts': 'AGENT',
  'app/api/agent/[workspaceId]/tasks/[taskId]/cancel/route.ts': 'AGENT',
  'app/api/agent/[workspaceId]/tasks/[taskId]/input/route.ts': 'AGENT',
  'lib/agent/agent-tools.ts': 'AGENT',
  // a Mission Control workspace's own work: posts, Today, routine, brand, video, files
  'app/api/brand-kits/[id]/ingest/route.ts': 'WORKSPACE',
  'app/api/clients/[workspaceId]/chat-preferences/[id]/route.ts': 'WORKSPACE',
  'app/api/clients/[workspaceId]/chat-preferences/review/route.ts': 'WORKSPACE',
  'app/api/compliance/[pieceId]/retract/route.ts': 'WORKSPACE',
  'app/api/compliance/[pieceId]/submit/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/caption/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/edit-text/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/fix-slides/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/publish/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/regenerate-slide/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/render-carousel/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/render-variants/[variantId]/decompositions/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/render-variants/[variantId]/edit/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/render-variants/[variantId]/export-canva/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/render-variants/[variantId]/prepare-canva/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/render-variants/[variantId]/seedream-canva/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/render-variants/[variantId]/select/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/render-variants/[variantId]/slide-layers/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/review/route.ts': 'WORKSPACE',
  // Split, so that route's own caller guard (it scans for its path) does not read this list as a caller.
  ['app/api/content-feed/[id]/rewrite' + '-selection/route.ts']: 'WORKSPACE',
  'app/api/content-feed/[id]/slideshow/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/styled-plan/route.ts': 'WORKSPACE',
  'app/api/content-feed/[id]/video-carousel/route.ts': 'WORKSPACE',
  'app/api/mission-control/preview/sessions/[sessionId]/clients/[clientSlug]/chat/route.ts': 'WORKSPACE',
  'app/api/mission-control/preview/sessions/[sessionId]/route.ts': 'WORKSPACE',
  'app/api/mission-control/preview/sessions/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/ads/[id]/social/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/assets/promote/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/assets/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/avatar/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/fonts/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/fonts/suggestions/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/ingest-runs/reconcile/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/reel-styles/[styleId]/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/reel-styles/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/reference-sets/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/style-analysis/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/style-sets/[setId]/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/style-sets/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/video-styles/learn/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/brand-kit/video-styles/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/chat-document/finalize/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/chat-document/upload/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/chat-video/finalize/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/chat-video/upload/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/content/[contentOutputId]/style-choice/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/feeds/[feedId]/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/feeds/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/guided-questions/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/images/[id]/social/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/routine/never-repost/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/routine/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/routine/watched-accounts/check/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/routine/watched-accounts/suggest/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/confirm/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/decide/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/items/[itemId]/approve/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/items/[itemId]/drop/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/items/[itemId]/footage/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/items/[itemId]/slideshow/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/items/[itemId]/video-carousel/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/items/[itemId]/video/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/outlet-trust/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/refresh/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/routine/pause/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/run-now/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/today/watch-list/dismiss/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/video/[id]/accept-partial/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/video/[id]/approve-render/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/video/[id]/reorder/route.ts': 'WORKSPACE',
  'app/api/w/[workspaceId]/video/[id]/scene/route.ts': 'WORKSPACE',
  'app/w/[workspaceId]/actions.ts': 'WORKSPACE',
  'lib/brand/brand-book-access.ts': 'WORKSPACE',
  'lib/brand/style-generation-access.ts': 'WORKSPACE',
  'lib/clip-reel/reel-template-access.ts': 'WORKSPACE',
  'lib/editorial/reschedule-item.ts': 'WORKSPACE',
  'lib/knowledge/shelf-access.ts': 'WORKSPACE',
  'lib/learning/rule-route.ts': 'WORKSPACE',
  'lib/mission-control/batch-actions.ts': 'WORKSPACE',
  // automations run later, in a workspace
  'lib/automation/manage.ts': 'AUTOMATION',
  'lib/automation/owner-may-run.ts': 'AUTOMATION',
  // posting and social accounts (a reviewed brand's accounts are reachable through them)
  'app/api/ai-videos/[id]/social/crop/route.ts': 'PUBLISHING',
  'app/api/ai-videos/[id]/social/route.ts': 'PUBLISHING',
  'app/api/linkedin/access-token/route.ts': 'PUBLISHING',
  'app/api/linkedin/disconnect/route.ts': 'PUBLISHING',
  'app/api/linkedin/post-image/route.ts': 'PUBLISHING',
  'app/api/linkedin/post-multi-image/route.ts': 'PUBLISHING',
  'app/api/linkedin/post-text/route.ts': 'PUBLISHING',
  'app/api/social/callback/route.ts': 'PUBLISHING',
  'app/api/social/caption/rewrite/route.ts': 'PUBLISHING',
  'app/api/social/connect/route.ts': 'PUBLISHING',
  'app/api/social/disconnect/route.ts': 'PUBLISHING',
  'app/api/social/post/route.ts': 'PUBLISHING',
  'app/api/social/postiz/complete/route.ts': 'PUBLISHING',
  'app/api/social/wordpress/publish/route.ts': 'PUBLISHING',
  'app/api/x/access-token/route.ts': 'PUBLISHING',
  'app/api/x/disconnect/route.ts': 'PUBLISHING',
  'app/api/x/post/route.ts': 'PUBLISHING',
  // Bearer v1: the person is named in the request, not signed in
  'lib/api/v1/compliance-decision.ts': 'MACHINE',
  'lib/api/v1/publish-social.ts': 'MACHINE',
  'lib/api/v1/publish-wordpress.ts': 'MACHINE',
  'lib/api/v1/publish-workbench.ts': 'MACHINE',
  'lib/api/v1/review-decision.ts': 'MACHINE',
  'lib/api/v1/start-content-paint.ts': 'MACHINE',
  'lib/api/v1/start-publisher-media.ts': 'MACHINE',
  'lib/api/v1/v1-actor.ts': 'MACHINE',
  // the person's brand kit on the website (the chat tools are open, below)
  'app/api/brand-kit/auto-populate/route.ts': 'OWN_BRAND',
  'app/api/brand-kit/avatar/route.ts': 'OWN_BRAND',
  'app/api/brand-kit/route.ts': 'OWN_BRAND',
  'app/api/voices/[id]/link/route.ts': 'OWN_BRAND',
  // not part of the create pages Andre opened (retired, unmetered, or shared storage names)
  'app/api/carousel/upload-image/route.ts': 'RETIRED',
  'app/api/podcasts/[id]/route.ts': 'RETIRED',
  'app/api/presenters/route.ts': 'RETIRED',
  'app/api/search/topic/route.ts': 'RETIRED',
}

/** The ENG-925 gate model itself, not a caller. */
const GATE_MODULES = ['lib/workspace/mc-capabilities.ts', 'lib/workspace/mc-capability-gates.ts']

const GATE = /\b(forbidIfExternal|forbidExternalUser|forbidIfLimited|assertCanGenerate|refuseExternalV1Actor|canUserGenerate)\(/
const OPEN_SCOPE = /'own_account'/

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name !== '__tests__') walk(full, out)
    } else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

const gated = walk(SRC)
  .map((file) => ({ key: path.relative(SRC, file).split(path.sep).join('/'), src: readFileSync(file, 'utf8') }))
  .filter(({ key, src }) => GATE.test(src) && !GATE_MODULES.includes(key))

const source = (key: string) => readFileSync(path.join(SRC, key), 'utf8')

describe('ENG-2365 guest own-account inventory', () => {
  it('every ENG-925 gate is in exactly one list', () => {
    const listed = [...Object.keys(OPENS), ...Object.keys(STAYS_BLOCKED)]
    expect(new Set(listed).size).toBe(listed.length)
    expect(gated.map(({ key }) => key).sort()).toEqual([...listed].sort())
  })

  it('a file opens if and only if it is listed as opening', () => {
    expect(gated.filter(({ src }) => OPEN_SCOPE.test(src)).map(({ key }) => key).sort()).toEqual(Object.keys(OPENS).sort())
  })

  it('an opened route has no gate left that forgot the scope', () => {
    // The MCP route keeps one: the staff desk and automation tools, which a guest never reaches.
    for (const key of Object.keys(OPENS)) {
      const closed = [...source(key).matchAll(/\b(forbidIfExternal|forbidExternalUser|forbidIfLimited)\(((?:[^()]|\([^()]*\))*)\)/g)]
        .filter((match) => !OPEN_SCOPE.test(match[2]!))
        .map((match) => match[0])
      const expected = key === 'app/api/mcp/route.ts' ? ['forbidExternalUser(publisherId)'] : []
      expect(closed, key).toEqual(expected)
    }
  })

  it('the two unscoped agent-run gates (assertCanGenerate, canUserGenerate) never open', () => {
    const gates = source('lib/workspace/mc-capability-gates.ts')
    const body = gates.slice(gates.indexOf('export async function assertCanGenerate('), gates.indexOf('/**', gates.indexOf('export async function assertCanGenerate(')))
    expect(body).not.toMatch(/scope|guestOwnAccount/)
    expect(source('lib/workspace/mc-capabilities.ts')).not.toMatch(/guestOwnAccount|own_account/)
  })

  it('only the person\'s own start opens the shared video gate, never an automation or the automatic remake', () => {
    const opens = walk(SRC)
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
      .filter((key) => /guestOwnAccount: true/.test(source(key)))
    expect(opens.sort()).toEqual([
      'app/api/v1/ai-videos/route.ts', // the cookie route
      'lib/mcp/make-ad.ts', // `fromChat` only
      'lib/mcp/start-brand-video.ts', // the start_video chat tool
      'lib/mcp/start-media.ts', // passes it on
    ])
    expect(source('lib/mcp/make-ad.ts')).toContain('input.fromChat === true && guestOwnAccountEnabled()')
    expect(source('lib/automation/run-ad.ts')).not.toContain('fromChat')
  })

  it('every place that connects, tests or disconnects a workspace\'s account refuses a guest who only owns it', () => {
    const CONNECTORS: Record<string, number> = {
      'app/api/w/[workspaceId]/connectors/social/connect/route.ts': 1,
      'app/api/w/[workspaceId]/connectors/social/route.ts': 1, // DELETE; GET reads
      'app/api/w/[workspaceId]/connectors/wordpress/route.ts': 2, // POST, DELETE; GET reads
      'app/api/w/[workspaceId]/connectors/wordpress/test/route.ts': 1,
      'app/api/social/callback/route.ts': 1,
      'app/api/social/postiz/complete/route.ts': 1,
    }
    for (const [key, count] of Object.entries(CONNECTORS)) {
      expect(source(key).match(/await checkGuestConnector\(actor\)/g) ?? [], key).toHaveLength(count)
    }
    const found = walk(path.join(SRC, 'app/api/w/[workspaceId]/connectors')).map((file) => path.relative(SRC, file).split(path.sep).join('/'))
    expect(found.filter((key) => !(key in CONNECTORS))).toEqual([])
  })

  it('no object check is missing from the routes and helpers that take an id', () => {
    const CHECKS: Record<string, RegExp> = {
      'app/api/v1/ai-images/[id]/route.ts': /checkGuestGeneration\(/,
      'app/api/v1/ai-images/[id]/edits/route.ts': /checkGuestGeneration\(/,
      'lib/ai/seedream-image-edit-jobs.ts': /checkGuestPictureSource\(/,
      'app/api/v1/ai-images/[id]/decompositions/route.ts': /checkGuestPictureSource\(/,
      'app/api/v1/ai-images/upload-reference/route.ts': /checkGuestGeneration\(/,
      'app/api/v1/ai-videos/upload-frame/route.ts': /checkGuestGeneration\(/,
      'lib/ai/copy-own-video-reference.ts': /checkGuestGeneration\(/,
      'app/api/v1/ai-videos/[id]/route.ts': /checkGuestGeneration\(/,
      'app/api/v1/ai-videos/[id]/extend-source/route.ts': /checkGuestGeneration\(/,
      'app/api/v1/ai-videos/[id]/promote/route.ts': /checkGuestGeneration\(/,
      'app/api/power-studio/extend-canvas/route.ts': /checkGuestGeneration\(/,
      'lib/video-reframe/reframe-service.ts': /checkGuestGeneration\(/,
      'lib/video-upscale/upscale-service.ts': /checkGuestGeneration\(/,
      'lib/background-removal/removal-service.ts': /checkGuestGeneration\(/,
      'lib/ai/audio-scene-references.ts': /checkGuestGeneration\(/,
      'lib/mcp/image-references.ts': /checkGuestGeneration\(/,
      'lib/mcp/video-references.ts': /checkGuestGeneration\(/,
      'app/api/v1/ai-voice/route.ts': /checkGuestVoice\(/,
      'app/api/voices/route.ts': /checkGuestWorkspace\(/,
      'app/api/voices/[id]/route.ts': /checkGuestVoice\(/,
      'app/api/voices/[id]/refresh/route.ts': /checkGuestVoice\(/,
      'lib/mcp/ad-brand-workspace.ts': /checkGuestWorkspace\(/,
      'lib/mcp/check-ad.ts': /checkGuestWorkspace\(/,
      'lib/mcp/resize-ad.ts': /checkGuestWorkspace\(/,
      'lib/mcp/guest-workspace-gate.ts': /checkGuestWorkspace\(/,
      'lib/mcp/start-brand-video.ts': /checkGuestWorkspace\(service, publisherId, saved\.workspaceId\)/,
      'app/api/mcp/route.ts': /checkGuestWorkspace\(await createServiceClient\(\), publisherId, pick\.workspaceId\)/,
      'lib/media/cancel-generation.ts': /checkGuestGeneration\(/,
      'lib/mcp/workspace-brand.ts': /\(service, userId, 'own_account'\)/,
      'lib/mcp/my-brand.ts': /checkGuestPersonalWorkspace\(service, userId\)/,
      'lib/mcp/add-brand.ts': /checkGuestPersonalWorkspace\(service, publisherId\)/,
      'lib/mcp/archive-brand.ts': /checkGuestWorkspace\(service, publisherId, workspace\.id\)/,
      'lib/mcp/workspace-reference-images.ts': /checkGuestGeneration\(/,
      'app/api/media-library/[type]/[id]/metadata/route.ts': /checkGuestGeneration\(/,
    }
    for (const [key, check] of Object.entries(CHECKS)) expect(check.test(source(key)), key).toBe(true)
    // Read again beside each write that a slow read or draft comes before.
    expect(source('lib/mcp/workspace-brand.ts').match(/await guestBrandRefusal\(/g)).toHaveLength(2)
    expect(source('lib/mcp/brand-voice.ts').match(/await guestBrandRefusal\(/g)).toHaveLength(3)
    expect(source('lib/mcp/workspace-brand.ts').match(/checkGuestPictureLink\(/g)).toHaveLength(2)
  })
})

/**
 * Chat (MCP) tools, and `POST /api/v1/tools/{name}`, which runs through the same route.
 * BEFORE and switch OFF: a guest cannot get a key or connect; with a key from before they were invited they may
 * read, plan and quote for free, and every call that charges answers "cannot spend" (`make_ad`, `resize_ad` and
 * `plan_ad` Enhance on the yes; BEFORE, `plan_ad` Enhance was missed and could charge them). They may still cancel
 * their own unfinished job. Switch ON:
 */
type ToolOn = 'own library' | 'spends own usage' | 'read only' | 'edits own brand'
const TOOLS_ON: Record<string, ToolOn> = {
  list_library_links: 'own library',
  show_media_gallery: 'own library',
  gallery_page: 'own library',
  gallery_refresh_urls: 'own library',
  generation_status: 'own library',
  get_generation_link: 'own library',
  get_video_job_link: 'own library',
  get_sound_scene_link: 'own library',
  save_chat_photo: 'own library',
  latest_chat_photo: 'own library',
  prepare_chat_photo_upload: 'own library',
  finish_chat_photo_upload: 'own library',
  pick_reference: 'own library',
  reference_image_page: 'own library',
  cancel_generation: 'own library',
  start_image: 'spends own usage',
  start_video: 'spends own usage',
  start_speech: 'spends own usage',
  start_sound_scene: 'spends own usage',
  plan_ad: 'spends own usage',
  make_ad: 'spends own usage',
  check_ad: 'spends own usage',
  resize_ad: 'spends own usage',
  list_video_models: 'read only',
  list_ad_templates: 'read only',
  list_voices: 'read only',
  estimate_video_cost: 'read only',
  usage_left: 'read only',
  list_workspaces: 'read only',
  my_brand: 'edits own brand',
}

/** Staff only until `BRANDS_OPEN_TO_CUSTOMERS`. With it and the switch on; both name a workspace, so `refusedGuestCall` runs first. */
const BRAND_TOOLS_ON: Record<(typeof BRAND_TOOLS)[number], string> = {
  add_brand: 'adds an own brand, with a customer\'s limit (Andre, 25 Nov)',
  set_up_brand_voice: 'own brand only: one they made in chat, pay for and do not review',
  archive_brand: 'own brand only: the same',
}

describe('ENG-2365 guest chat tools', () => {
  it('lists every customer tool', () => {
    expect(Object.keys(TOOLS_ON).sort()).toEqual([...MCP_B2C_TOOL_NAMES].sort())
  })

  it('posting, automation, Mission Control and (before launch) brand tools stay staff only', () => {
    for (const name of [...MCP_POST_IT_TOOL_NAMES, ...MCP_AUTOMATION_TOOL_NAMES, ...EXPECTED_AGENT_TOOLS, ...BRAND_TOOLS]) {
      if ((MCP_B2C_TOOL_NAMES as readonly string[]).includes(name)) continue
      expect(mcpToolRequiresStaff(name), name).toBe(true)
    }
  })

  it('once brands open to customers, a guest may add a brand, and set up or archive only their own', () => {
    vi.stubEnv('BRANDS_OPEN_TO_CUSTOMERS', 'true')
    const opened = BRAND_TOOLS.filter((name) => !mcpToolRequiresStaff(name))
    expect(Object.keys(BRAND_TOOLS_ON).sort()).toEqual([...opened].sort())
    vi.unstubAllEnvs()
    for (const name of BRAND_TOOLS) expect(mcpToolRequiresStaff(name), name).toBe(true)
  })

  it('every call that charges meets the guest gate and the write scope', () => {
    const src = source('app/api/mcp/route.ts')
    for (const name of Object.keys(TOOLS_ON).filter((tool) => TOOLS_ON[tool] === 'spends own usage')) {
      const start = src.search(new RegExp(`\\(\\s*(server,\\s*)?'${name}'`))
      expect(start, name).toBeGreaterThan(-1)
      const next = src.slice(start + 10).search(/server\.registerTool\(|registerAppTool\(/)
      const body = src.slice(start, start + 10 + next)
      expect(body, name).toMatch(/guestSpendRefused\(/)
      expect(body, name).toMatch(/!actor\.canSpend\) return textResult\(RECONNECT_FOR_WRITE\)/)
    }
  })

  it('add_brand refuses a guest with the switch off, and is a customer\'s with it on', () => {
    const src = source('lib/mcp/add-brand.ts')
    expect(src).toContain('if (guest && !guestOwnAccountEnabled()) return')
    expect(src).toContain('p_limit: staff ? null : BRAND_LIMIT')
  })

  it('every tool call that names a workspace passes the guest workspace gate before the handler', () => {
    const src = source('app/api/mcp/route.ts')
    const body = src.slice(src.indexOf('async function mcpRoute('))
    expect(body.indexOf('refuseGuestWorkspaceCall(req)')).toBeGreaterThan(-1)
    expect(body.indexOf('refuseGuestWorkspaceCall(req)')).toBeLessThan(body.indexOf('authHandler(req)'))
    expect(source('app/api/v1/tools/[tool]/route.ts')).toContain("import { POST as mcpPost } from '@/app/api/mcp/route'")
  })
})
