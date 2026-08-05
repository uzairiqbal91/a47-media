/**
 * U9b — R34's live state and R35's client-confirmation record.
 *
 * The migration diff test at the bottom is the load-bearing one. `CREATE OR REPLACE FUNCTION`
 * replaces an entire body, so the R35 migration has to carry U1's guard arms verbatim; a silent
 * divergence there does not fail loudly — it re-opens R16/R30 while the migration reports success.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { deriveWorkspaceCompletion } from '@/lib/clients/workspace-completion'

const PRESENT = { ok: true as const, present: true }
const ABSENT = { ok: true as const, present: false }
const FAILED = { ok: false as const }

describe('R34 — the live state', () => {
  it('reads live from the lifecycle column ALONE, with no lens requirement', () => {
    // 14 production workspaces are `onboarded` with NO Definitive master lens — grandfathered at the
    // O1 migration, plus personal workspaces provisioned `onboarded` outright. They are live. A lens
    // requirement here would tell all 14 they are not, falsely and unfixably from the UI.
    const r = deriveWorkspaceCompletion({
      onboardingStatus: 'onboarded',
      onboardedAt: '2026-08-05T00:00:00Z',
      onboardedByName: 'Andre',
      definitiveMaster: ABSENT,
    })
    expect(r.state).toBe('live')
    expect(r.liveSince).toBe('2026-08-05T00:00:00Z')
    expect(r.liveBy).toBe('Andre')
  })

  it('stays live with no timestamp — 12 rows are onboarded with onboarded_at NULL', () => {
    // The UI must render "Live", never "Live since —". Grandfathered rows predate the column, and
    // the U9a reconciliation deliberately leaves attribution unstamped because no human approved.
    const r = deriveWorkspaceCompletion({
      onboardingStatus: 'onboarded',
      onboardedAt: null,
      onboardedByName: null,
      definitiveMaster: ABSENT,
    })
    expect(r).toEqual({ state: 'live', liveSince: null, liveBy: null })
  })

  it('is pending when nothing is promoted and the workspace is not live', () => {
    expect(
      deriveWorkspaceCompletion({
        onboardingStatus: 'onboarding',
        onboardedAt: null,
        onboardedByName: null,
        definitiveMaster: ABSENT,
      }).state,
    ).toBe('pending')
  })

  it('is promoted_not_live — the R32 failure — when a lens is Definitive but the workspace is not', () => {
    expect(
      deriveWorkspaceCompletion({
        onboardingStatus: 'onboarding',
        onboardedAt: null,
        onboardedByName: null,
        definitiveMaster: PRESENT,
      }).state,
    ).toBe('promoted_not_live')
  })

  it('keeps a FAILED read apart from "nothing is promoted" (KTD8)', () => {
    // Collapsing these renders the banner to nobody in precisely the case where the page cannot rule
    // out that the workspace is promoted-but-locked — hiding the recovery path behind a query error.
    expect(
      deriveWorkspaceCompletion({
        onboardingStatus: 'onboarding',
        onboardedAt: null,
        onboardedByName: null,
        definitiveMaster: FAILED,
      }).state,
    ).toBe('check_failed')
  })

  it('never reports check_failed for a LIVE workspace — there is nothing to recover', () => {
    expect(
      deriveWorkspaceCompletion({
        onboardingStatus: 'onboarded',
        onboardedAt: null,
        onboardedByName: null,
        definitiveMaster: FAILED,
      }).state,
    ).toBe('live')
  })

  it('fails closed on any value that is not exactly onboarded', () => {
    for (const v of ['onboarding', '', null, undefined, 'ONBOARDED', 'live']) {
      expect(
        deriveWorkspaceCompletion({
          onboardingStatus: v as string | null | undefined,
          onboardedAt: null,
          onboardedByName: null,
          definitiveMaster: ABSENT,
        }).state,
        String(v),
      ).not.toBe('live')
    }
  })
})

describe('R35 migration — U1’s guard survives the CREATE OR REPLACE', () => {
  const U1 = join(
    process.cwd(),
    'supabase/migrations/20260805_lens_definitive_guard_and_uniqueness.sql',
  )
  const U9B = join(
    process.cwd(),
    'supabase/migrations/20260806_lens_client_confirmation_columns.sql',
  )

  function guardBody(path: string): string {
    const src = readFileSync(path, 'utf8')
    const m = src.match(
      /CREATE OR REPLACE FUNCTION public\.lens_versions_block_client_definitive_writes\(\)[\s\S]*?AS \$function\$([\s\S]*?)\$function\$;/,
    )
    if (!m) throw new Error(`no guard body found in ${path}`)
    return m[1]
  }

  /** Strip the blocks U9b ADDS, leaving what must be U1 verbatim. */
  function withoutU9bArms(body: string): string {
    return body.replace(/\n\s*-- U9b \(R35\)\.[\s\S]*?END IF;\n/g, '\n')
  }

  it('reproduces U1’s body line for line, once the added arms are removed', () => {
    // The whole point. `CREATE OR REPLACE` replaces the ENTIRE function, so an edit to U1's arms that
    // is not mirrored here — or a paraphrase introduced while copying — silently drops R16/R30 while
    // this migration reports success. Comparing the bodies is the only thing that catches it.
    expect(withoutU9bArms(guardBody(U9B)).split('\n')).toEqual(guardBody(U1).split('\n'))
  })

  it('the stripper is non-vacuous — it actually removes the U9b arms and nothing else', () => {
    const full = guardBody(U9B)
    const stripped = withoutU9bArms(full)
    expect(full).toMatch(/-- U9b \(R35\)\./)
    expect(stripped).not.toMatch(/-- U9b \(R35\)\./)
    // A stripper that ate everything would make the equality above trivially true against an empty
    // U1 body. It must leave U1's arms standing.
    expect(stripped).toMatch(/promote_master_to_definitive\(\)/)
    expect(stripped).toMatch(/lens_type \/ lens_id are server-managed/)
  })

  it('guards the confirmation columns on BOTH verbs, and in both directions on UPDATE', () => {
    const body = guardBody(U9B)
    // INSERT arm: nullable with no default, so the test is IS NOT NULL — not the sibling's IS TRUE.
    expect(body).toMatch(/NEW\.client_confirmed_at IS NOT NULL/)
    // UPDATE arm: IS DISTINCT FROM pins BOTH directions. Writing forges a client's sign-off;
    // CLEARING erases a record — the same defect with the sign flipped.
    expect(body).toMatch(/NEW\.client_confirmed_at\s+IS DISTINCT FROM OLD\.client_confirmed_at/)
    for (const col of [
      'client_confirmed_by_name',
      'client_confirmation_recorded_by',
      'client_confirmation_recorded_by_name',
      'client_confirmation_note',
    ]) {
      expect(body, `${col} on INSERT`).toMatch(new RegExp(`NEW\\.${col} IS NOT NULL`))
      expect(body, `${col} on UPDATE`).toMatch(
        new RegExp(`NEW\\.${col}\\s+IS DISTINCT FROM OLD\\.${col}`),
      )
    }
  })

  it('re-asserts the trigger and the revoke footer', () => {
    const src = readFileSync(U9B, 'utf8')
    expect(src).toMatch(/BEFORE INSERT OR UPDATE ON public\.lens_versions/)
    expect(src).toMatch(/REVOKE ALL ON FUNCTION public\.lens_versions_block_client_definitive_writes\(\) FROM PUBLIC, anon, authenticated/)
    expect(src).toMatch(/GRANT EXECUTE ON FUNCTION public\.lens_versions_block_client_definitive_writes\(\) TO service_role/)
  })
})

describe('R35 — the confirmation never gates', () => {
  it('no gate, predicate or unlock path reads the confirmation columns', () => {
    // KD14: the client's confirmation is recorded and displayed, and must never become a second
    // finish line. This asserts the negative directly against the files that decide whether a
    // workspace is live or a lens is usable.
    const gateFiles = [
      'src/lib/clients/definitive-master-lens.ts',
      'src/lib/clients/master-lens-definitive.ts',
      'src/lib/workspace/resolve-workspace-actor.ts',
      'src/lib/workspace/workspace-types.ts',
      'src/lib/clients/workspace-completion.ts',
      'src/lib/lens/approved-lens.ts',
    ]
    for (const f of gateFiles) {
      const src = readFileSync(join(process.cwd(), f), 'utf8')
      expect(src, f).not.toMatch(/client_confirmed_at|client_confirmation_/)
    }
  })
})

describe('R35 is actually reachable', () => {
  // I shipped the helper, the route, the migration and the dialog into a PR with NO entry point —
  // nothing rendered the dialog and nothing read the confirmation. Built-and-unreachable is the
  // defect shape this repo keeps recording, and a component test would not have caught it because
  // the component was fine. This asserts the WIRING.
  it('the dialog is rendered by a card, and the card by the onboarding flow', () => {
    const card = readFileSync(
      join(process.cwd(), 'src/components/clients/ClientConfirmationCard.tsx'),
      'utf8',
    )
    expect(card).toMatch(/<ClientConfirmationDialog/)

    const flow = readFileSync(
      join(process.cwd(), 'src/components/mission-control/OnboardingFlow.tsx'),
      'utf8',
    )
    expect(flow).toMatch(/<ClientConfirmationCard/)
  })

  it('the onboarding page actually reads the confirmation', () => {
    const page = readFileSync(
      join(process.cwd(), 'src/app/mission-control/onboard/[workspaceId]/page.tsx'),
      'utf8',
    )
    expect(page).toMatch(/loadClientConfirmation\(/)
    expect(page).toMatch(/clientConfirmation=\{\{/)
  })
})
