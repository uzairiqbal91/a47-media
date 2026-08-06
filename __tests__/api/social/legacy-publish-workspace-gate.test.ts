/**
 * ENG-247 — the four legacy publish routes gate on the OUTPUT's workspace.
 *
 * #525 audited all six publish surfaces and fixed `social/post`. It found these four carried NO
 * workspace gate at all and left them alone deliberately: five identical lines across four routes
 * outside that unit deserved its own review. This is that review.
 *
 * The audit's finding still holds — these routes take credentials from
 * `downloadTokenData(serviceClient, userId, platform)`, keyed by user id, so they cannot reach a
 * CLIENT's channel. The residual they leave open is narrower and real: an operator whose staff
 * access was revoked can still publish an APPROVED client piece to their OWN account, because
 * `verifyContentOutputOwnership` tests `runs.publisher_id = user.id` — a historical fact that no
 * revocation updates. `resolveWorkspaceActor` is the one place authorization is re-read per
 * side-effecting call.
 *
 * A SOURCE-LEVEL test, deliberately. These four routes each carry 300+ lines of platform-specific
 * threading, media upload and compliance logic, and standing four full request harnesses up would
 * test the mocks. What must be true is structural and checkable: every one of the four resolves the
 * actor against the output's own workspace id, and none of them reads a request field to do it.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROUTES = [
  'src/app/api/x/post/route.ts',
  'src/app/api/linkedin/post-text/route.ts',
  'src/app/api/linkedin/post-image/route.ts',
  'src/app/api/linkedin/post-multi-image/route.ts',
]

const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

/** Comments quote the very patterns under test, so they must not satisfy it. */
function code(src: string): string {
  return src
    .split('\n')
    .filter((l) => {
      const t = l.trim()
      return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*')
    })
    .join('\n')
}

describe('all four legacy publish routes resolve the workspace actor', () => {
  for (const route of ROUTES) {
    it(`${route} gates on the output's workspace`, () => {
      const src = code(read(route))
      expect(src).toMatch(/resolveWorkspaceActor\(/)
      // The id must come off the loaded output, not the request body.
      expect(src).toMatch(/client_workspace_id/)
      expect(src).toMatch(/requireOnboarded:\s*true/)
    })

    it(`${route} does NOT take the workspace from the request body`, () => {
      // The defect #525 fixed on social/post: `const { workspaceId } = body`. If any of these grew
      // that shape, the gate would authorize whatever the caller named.
      const src = code(read(route))
      expect(src).not.toMatch(/resolveWorkspaceActor\(\s*(?:body|req|request)\./)
      expect(src).not.toMatch(/const\s*\{[^}]*\bworkspaceId\b[^}]*\}\s*=\s*(?:body|await\s+req)/)
    })

    it(`${route} still lets SELF-SERVE content through`, () => {
      // Personal content has no client_workspace_id. An unconditional gate would brick the personal
      // library, which is why the fix is conditional — and why this asserts the condition exists
      // rather than just that the call does.
      const src = code(read(route))
      expect(src).toMatch(/if\s*\(\s*gatedWorkspaceId\s*\)/)
    })
  }

  it('gates BEFORE the compliance chokepoint, not after', () => {
    // Ordering is load-bearing and is why the gate sits where it does. `assertPublishAllowed`'s
    // `beginPublishing` moves a regulated piece to 'publishing'; refusing after that strands it in
    // flight with no channel to settle it. Matches the social/post and WordPress reference order.
    for (const route of ROUTES) {
      const src = code(read(route))
      const gate = src.indexOf('resolveWorkspaceActor(')
      const approval = src.indexOf('blockedByApprovalGate(')
      expect(gate, route).toBeGreaterThan(-1)
      expect(approval, route).toBeGreaterThan(-1)
      expect(gate, `${route}: gate must precede the approval/compliance chokepoint`).toBeLessThan(
        approval,
      )
    }
  })

  it('is NON-VACUOUS — the assertions fail against a route with no gate', () => {
    // Proves the checks discriminate rather than matching anything. `social/post` before #525 is the
    // real historical shape; this uses a synthetic stand-in so the test does not depend on a file
    // that has since been fixed.
    const ungated = `
      const owned = await verifyContentOutputOwnership(serviceClient, id, user.id)
      const approval = await blockedByApprovalGate(owned, (wsId) => isRegulated(wsId))
    `
    expect(ungated).not.toMatch(/resolveWorkspaceActor\(/)
    expect(ungated).not.toMatch(/if\s*\(\s*gatedWorkspaceId\s*\)/)
  })
})
