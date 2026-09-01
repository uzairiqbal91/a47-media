/**
 * ENG-266 / ENG-436 — `<EditClientDialog>`, the rename dialog widened to carry the test switch.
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
 *
 * ENG-436 adds one more: the PATCH body carries ONLY what the operator changed. A body that always
 * sent `name` would make every switch flip look like a rename in the audit log, because
 * `writePatchAuditEntries` diffs the row it is handed.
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

import { EditClientDialog } from '@/components/mission-control/EditClientDialog'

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
  return render(<EditClientDialog workspaceId={WS} currentName="Acme" open onOpenChange={vi.fn()} />)
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('EditClientDialog', () => {
  it('reads the CURRENT version when it opens, and sends that version with the rename', async () => {
    const { patchBodies } = mockFetch({})
    open()
    // The input is populated from the server read, not from the `currentName` prop.
    await waitFor(() => expect((screen.getByLabelText('Client name') as HTMLInputElement).value).toBe('Acme'))

    await userEvent.clear(screen.getByLabelText('Client name'))
    await userEvent.type(screen.getByLabelText('Client name'), 'Acme Media')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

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
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    // The operator is told, and the Rename button is replaced by Reload — a second deliberate act.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull()
    // Exactly ONE write was attempted. An auto-retry here would overwrite the other operator.
    expect(patchBodies).toHaveLength(1)
    expect(refresh).not.toHaveBeenCalled()
  })

  it('refuses to offer a save when the read has no version — it will not guess the CAS baseline', async () => {
    mockFetch({ get: () => new Response(JSON.stringify({ workspace: { name: 'Acme' } }), { status: 200 }) })
    open()
    await waitFor(() => expect(screen.getByText(/refusing to edit blind/i)).toBeTruthy())
    expect(screen.queryByLabelText('Client name')).toBeNull()
  })

  // ─── ENG-436 — the test-client switch ───

  it('renders the switch ON for a workspace already flagged test', async () => {
    mockFetch({
      get: () =>
        new Response(JSON.stringify({ workspace: { name: 'Acme', version: 3, is_test: true } }), {
          status: 200,
        }),
    })
    open()
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: /test client/i })).toBeChecked()
    )
  })

  it('renders the switch OFF when the read omits the flag entirely', async () => {
    // A response without `is_test` degrades to false — the column's NOT NULL DEFAULT. Unlike a
    // missing version, guessing here cannot clobber anyone: the switch only ships when moved.
    mockFetch({})
    open()
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: /test client/i })).not.toBeChecked()
    )
  })

  it('enables Save when only the switch moved, and sends is_test with NO name field', async () => {
    const { patchBodies } = mockFetch({})
    open()
    await waitFor(() => expect(screen.getByLabelText('Client name')).toBeTruthy())
    // Name untouched — today this would leave Save disabled.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

    await userEvent.click(screen.getByRole('switch', { name: /test client/i }))
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()

    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(patchBodies).toHaveLength(1))
    // Exactly the changed field, plus the CAS baseline. An unchanged `name` riding along would be
    // recorded as a rename.
    expect(patchBodies[0]).toEqual({ expected_version: 3, is_test: true })
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it('sends is_test: false when the operator UNFLAGS a pre-flagged client (R16)', async () => {
    // The correction path for the migration's name-based pre-flagging. `false` must reach the wire,
    // not be dropped as falsy.
    const { patchBodies } = mockFetch({
      get: () =>
        new Response(JSON.stringify({ workspace: { name: 'Acme', version: 7, is_test: true } }), {
          status: 200,
        }),
    })
    open()
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: /test client/i })).toBeChecked()
    )

    await userEvent.click(screen.getByRole('switch', { name: /test client/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(patchBodies).toHaveLength(1))
    expect(patchBodies[0]).toEqual({ expected_version: 7, is_test: false })
  })

  it('sends both fields when both changed', async () => {
    const { patchBodies } = mockFetch({})
    open()
    await waitFor(() => expect(screen.getByLabelText('Client name')).toBeTruthy())

    await userEvent.clear(screen.getByLabelText('Client name'))
    await userEvent.type(screen.getByLabelText('Client name'), 'Acme Media')
    await userEvent.click(screen.getByRole('switch', { name: /test client/i }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(patchBodies).toHaveLength(1))
    expect(patchBodies[0]).toEqual({ expected_version: 3, name: 'Acme Media', is_test: true })
  })

  it('a moved-then-restored switch is not a change, and leaves Save disabled', async () => {
    // The diff is against the loaded value, not "did the operator touch it".
    mockFetch({})
    open()
    await waitFor(() => expect(screen.getByLabelText('Client name')).toBeTruthy())

    await userEvent.click(screen.getByRole('switch', { name: /test client/i }))
    await userEvent.click(screen.getByRole('switch', { name: /test client/i }))
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('will not submit an unchanged or empty name', async () => {
    mockFetch({})
    open()
    await waitFor(() => expect(screen.getByLabelText('Client name')).toBeTruthy())
    // Unchanged.
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    // Whitespace only.
    await userEvent.clear(screen.getByLabelText('Client name'))
    await userEvent.type(screen.getByLabelText('Client name'), '   ')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })
})
