/** ENG-588 (2) — a stored picture is read for a viewer only when they may see the run that owns it. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ resolveWorkspaceActor: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({ resolveWorkspaceActor: mocks.resolveWorkspaceActor }))

import { viewerMayReadMcImage } from '@/lib/storage/authorize-mc-image'

const USER = '11111111-1111-4111-8111-111111111111'
const RUN = '22222222-2222-4222-8222-222222222222'
const WORKSPACE = '33333333-3333-4333-8333-333333333333'

function service(run: unknown, error: unknown = null) {
  const eq = vi.fn(() => ({ maybeSingle: async () => ({ data: run, error }) }))
  const from = vi.fn(() => ({ select: vi.fn(() => ({ eq })) }))
  return { client: { from } as never, from, eq }
}

const slide = { bucket: 'A47' as const, path: `CarouselVariants/${RUN}/v-1/slide-1.png` }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, via: 'owner' })
})

describe('viewerMayReadMcImage', () => {
  it('asks the workspace access rule for a workspace run, with the run read from the object path', async () => {
    const s = service({ publisher_id: 'someone-else', client_workspace_id: WORKSPACE })
    await expect(viewerMayReadMcImage(s.client, USER, slide)).resolves.toBe(true)
    expect(s.from).toHaveBeenCalledWith('runs')
    expect(s.eq).toHaveBeenCalledWith('id', RUN)
    expect(mocks.resolveWorkspaceActor).toHaveBeenCalledWith(WORKSPACE, USER, s.client)
  })

  it('lets an external reviewer allowlisted for that workspace in, and refuses anyone the rule refuses', async () => {
    const s = service({ publisher_id: USER, client_workspace_id: WORKSPACE })
    mocks.resolveWorkspaceActor.mockResolvedValueOnce({ ok: true, via: 'allowlist' })
    await expect(viewerMayReadMcImage(s.client, USER, slide)).resolves.toBe(true)
    // The workspace decides even for the run's own publisher: another workspace's piece is refused.
    mocks.resolveWorkspaceActor.mockResolvedValueOnce({ ok: false, reason: 'not_authorized' })
    await expect(viewerMayReadMcImage(s.client, USER, slide)).resolves.toBe(false)
    mocks.resolveWorkspaceActor.mockResolvedValueOnce({ ok: false, reason: 'infra_error', error: 'down' })
    await expect(viewerMayReadMcImage(s.client, USER, slide)).resolves.toBe(false)
  })

  it('needs the publisher for a run with no workspace (the self-serve dashboard)', async () => {
    const hero = { bucket: 'hero-images' as const, path: `${RUN}/hero.png` }
    await expect(viewerMayReadMcImage(service({ publisher_id: USER, client_workspace_id: null }).client, USER, hero)).resolves.toBe(true)
    await expect(viewerMayReadMcImage(service({ publisher_id: 'other', client_workspace_id: null }).client, USER, hero)).resolves.toBe(false)
    expect(mocks.resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('refuses an unknown run or a failed lookup', async () => {
    await expect(viewerMayReadMcImage(service(null).client, USER, slide)).resolves.toBe(false)
    await expect(viewerMayReadMcImage(service(null, { message: 'boom' }).client, USER, slide)).resolves.toBe(false)
  })

  it('never looks up a path outside the run folders or a run id that is not a uuid', async () => {
    for (const object of [
      { bucket: 'A47' as const, path: 'presenters/maya/portrait.png' },
      { bucket: 'A47' as const, path: 'CarouselVariants/run-1/v-1/slide-1.png' },
      { bucket: 'hero-images' as const, path: 'hero.png' },
    ]) {
      const s = service({ publisher_id: USER, client_workspace_id: null })
      await expect(viewerMayReadMcImage(s.client, USER, object)).resolves.toBe(false)
      expect(s.from).not.toHaveBeenCalled()
    }
  })
})
