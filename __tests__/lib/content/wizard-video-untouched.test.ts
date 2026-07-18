/**
 * U8 / R7 — the wizard's VPS presenter video path (`src/lib/content/generate-video.ts`) is NOT touched
 * or absorbed by the agent-native video work. Two structural assertions:
 *   1. the legacy generator still posts the full job to `VIDEO_WORKER_URL/jobs` (its untouched contract),
 *   2. no agent-video module imports it (the agent path is built on the AI-model surfaces, not the VPS
 *      presenter generator — KTD-1 / R7).
 *
 * A structural test because the bug this guards against isn't a wrong value written once — it's a future
 * refactor quietly rerouting the agent through the legacy path (or vice-versa), which a behavioural test
 * on either side would miss.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

const WIZARD_PATH = 'src/lib/content/generate-video.ts'

// Every module that makes up the agent-native video path — INCLUDING the actual `generate_video`
// dispatcher (`agent-tools.ts`) and the review-surface routes, or the guard misses the module a future
// refactor is most likely to reroute through the legacy wizard generator.
const AGENT_VIDEO_MODULES = [
  'src/lib/agent/agent-tools.ts',
  'src/lib/agent/video/build-storyboard.ts',
  'src/lib/agent/video/render-scenes.ts',
  'src/lib/agent/video/submit-single-scene.ts',
  'src/lib/agent/video/route-video.ts',
  'src/lib/agent/video/stitch.ts',
  'src/lib/agent/media-bridge.ts',
  'src/app/api/cron/agent-video-drain/route.ts',
  'src/app/api/w/[workspaceId]/video/[id]/approve-render/route.ts',
  'src/app/api/w/[workspaceId]/video/[id]/scene/route.ts',
  'src/app/api/w/[workspaceId]/video/[id]/status/route.ts',
]

describe('wizard VPS video path is untouched (R7)', () => {
  it('still posts the generation job to VIDEO_WORKER_URL/jobs', () => {
    const src = read(WIZARD_PATH)
    expect(src).toContain('VIDEO_WORKER_URL')
    expect(src).toMatch(/\/jobs/)
    expect(src).toMatch(/fetch\(\s*`?\$\{workerUrl\}\/jobs/)
  })

  it('is never imported by any agent-native video module', () => {
    for (const mod of AGENT_VIDEO_MODULES) {
      const src = read(mod)
      expect(src, `${mod} must not import the wizard generate-video path`).not.toMatch(/content\/generate-video/)
    }
  })
})
