/**
 * ENG-266 — `<RenameClientDialog>`.
 *
 * The behaviours worth pinning are the two that make the optimistic CAS mean something:
 *
 *   1. The version is read when the dialog OPENS, not taken as a prop. `RosterClient` carries no
 *      `version`, and threading it through would pin the value to page load — a roster left open for
 *      ten minutes would 409 on a rename nobody else touched.
 *   2. A 409 `stale` does NOT auto-retry. Re-reading the version and resubmitting would silently
 *      clobber the other write, which is the thing the CAS exists to prevent.
 *
 * Plus the fail-closed case: a response missing `version` must disable the save rather than send a
 * guess, because `expected_version` is required and a wrong one either 409s or overwrites.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

// `vi.hoisted` because a `vi.mock` factory is lifted above the file's top-level consts — building the
// spies inline here is the only way the sonner factory can close over them.
const mocks = vi.hoisted(() => ({ refresh: vi.fn(), toastSuccess: vi.fn(), toastError: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: mocks.refresh }) }))
vi.mock('sonner', () => ({ toast: { success: mocks.toastSuccess, error: mocks.toastError } }))
const refresh = mocks.refresh

import { RenameClientDialog } from '@/components/mission-control/RenameClientDialog'

const WS = 'ws-1'

function mockFetch(handlers: { get?: () => Response | Promise<Response>; patch?: (body: unknown) => Response | Promise<Response> }) {
  const patchBodies: unknown[] = []
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    if (!init || init.method === undefined) {
      return handlers.get?.() ?? new Response(JSON.stringify({ workspace: { name: 'Acme', version: 3 } }), { status: 200 })
    }
    const body = init.body ? JSON.parse(String(init.body)) : {}
    patchBodies.push(body)
    return handlers.patch?.(body) ?? new Response(JSON.stringify({ workspace: { name: 'New', version: 4 } }), { status: 200 })
  })
  vi.stubGlobal('fetch', fn)
  return { fn, patchBodies }
}

function open() {
  return render(<RenameClientDialog workspaceId={WS} currentName="Acme" open onOpenChange={vi.fn()} />)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('RenameClientDialog', () => {
  it('reads the CURRENT version when it opens, and sends that version with the rename', async () => {
    const { patchBodies } = mockFetch({})
    open()
    // The input is populated from the server read, not from the `currentName` prop.
    await waitFor(() => expect((screen.getByLabelText('Client name') as HTMLInputElement).value).toBe('Acme'))

    await userEvent.clear(screen.getByLabelText('Client name'))
    await userEvent.type(screen.getByLabelText('Client name'), 'Acme Media')
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))

    await waitFor(() => expect(patchBodies).toHaveLength(1))
    // The version came from the OPEN-time read (3), and the name is trimmed.
    expect(patchBodies[0]).toEqual({ expected_version: 3, name: 'Acme Media' })
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('on 409 stale it does NOT retry — it shows the other change and offers Reload', async () => {
    const { patchBodies } = mockFetch({
      patch: () => new Response(JSON.stringify({ error: 'stale', current_version: 9 }), { status: 409 }),
    })
    open()
    await waitFor(() => expect(screen.getByLabelText('Client name')).toBeTruthy())

    await userEvent.clear(screen.getByLabelText('Client name'))
    await userEvent.type(screen.getByLabelText('Client name'), 'Mine')
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))

    // The operator is told, and the Rename button is replaced by Reload — a second deliberate act.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull()
    // Exactly ONE write was attempted. An auto-retry here would overwrite the other operator.
    expect(patchBodies).toHaveLength(1)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('refuses to offer a save when the read has no version — it will not guess the CAS baseline', async () => {
    mockFetch({ get: () => new Response(JSON.stringify({ workspace: { name: 'Acme' } }), { status: 200 }) })
    open()
    await waitFor(() => expect(screen.getByText(/refusing to rename blind/i)).toBeTruthy())
    expect(screen.queryByLabelText('Client name')).toBeNull()
  })

  it('will not submit an unchanged or empty name', async () => {
    mockFetch({})
    open()
    await waitFor(() => expect(screen.getByLabelText('Client name')).toBeTruthy())
    // Unchanged.
    expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled()
    // Whitespace only.
    await userEvent.clear(screen.getByLabelText('Client name'))
    await userEvent.type(screen.getByLabelText('Client name'), '   ')
    expect(screen.getByRole('button', { name: 'Rename' })).toBeDisabled()
  })
})
