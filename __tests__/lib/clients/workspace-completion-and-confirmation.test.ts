/**
 * U9b — R34's live state and R35's client-confirmation record.
 *
 * The migration diff test at the bottom is the load-bearing one. `CREATE OR REPLACE FUNCTION`
 * replaces an entire body, so the R35 migration has to carry U1's guard arms verbatim; a silent
 * divergence there does not fail loudly — it re-opens R16/R30 while the migration reports success.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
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

  const CONFIRMATION_COLUMNS = [
    'client_confirmed_at',
    'client_confirmed_by_name',
    'client_confirmation_recorded_by',
    'client_confirmation_recorded_by_name',
    'client_confirmation_note',
  ] as const

  /**
   * The guard body, sliced into the two places a clause can actually take effect.
   *
   * Matching the whole body is not enough, and that is not theoretical: a review mutation moved
   * both new arms to dead code after `RETURN NEW;` and every assertion below stayed green. A clause
   * only guards anything if it sits INSIDE the role check and INSIDE the right `TG_OP` branch, so
   * the test has to read position, not presence.
   */
  function guardArms(path: string): { insertArm: string; updateArm: string } {
    const body = guardBody(path)

    // Everything the role check governs. A clause outside this is unreachable for the only callers
    // that matter — the guard deliberately exempts service_role and a claim-less ops session.
    const roleGuarded = body.match(
      /IF auth\.role\(\) IS DISTINCT FROM 'service_role' AND auth\.role\(\) IS NOT NULL THEN([\s\S]*)/,
    )
    if (!roleGuarded) throw new Error(`no role-check block found in ${path}`)

    // Split that block at the INSERT/ELSE boundary, and BOUND the ELSE branch at its own closing
    // `END IF;` pair. An unbounded tail is the bug this helper was written to prevent: it would run
    // past the branch, past the role check and past `RETURN NEW;`, so a clause relocated to dead
    // code would still be "in the update arm". Review caught exactly that in the first version.
    const split = roleGuarded[1].match(
      /IF TG_OP = 'INSERT' THEN([\s\S]*?)\n\s*ELSE\n([\s\S]*?)\n {4}END IF;\n {2}END IF;/,
    )
    if (!split) throw new Error(`no bounded TG_OP INSERT/ELSE split found in ${path}`)

    return { insertArm: split[1], updateArm: split[2] }
  }

  it('guards the confirmation columns on BOTH verbs, and in both directions on UPDATE', () => {
    const { insertArm, updateArm } = guardArms(U9B)

    for (const col of CONFIRMATION_COLUMNS) {
      // INSERT arm: nullable with no default, so the test is IS NOT NULL — not the sibling's IS TRUE.
      // Asserted against the INSERT slice specifically, so the clause cannot satisfy this from the
      // UPDATE branch or from dead code.
      expect(insertArm, `${col} on INSERT`).toMatch(new RegExp(`NEW\\.${col}\\s+IS NOT NULL`))

      // UPDATE arm: IS DISTINCT FROM pins BOTH directions. Writing forges a client's sign-off;
      // CLEARING erases a record — the same defect with the sign flipped.
      expect(updateArm, `${col} on UPDATE`).toMatch(
        new RegExp(`NEW\\.${col}\\s+IS DISTINCT FROM OLD\\.${col}`),
      )
    }
  })

  it('the arm slicing is non-vacuous — each slice EXCLUDES the other verb’s clauses', () => {
    // Without this, `guardArms` could return the whole body twice and the positional test above
    // would be exactly the unanchored check it replaced. Each slice must reject the other's shape.
    const { insertArm, updateArm } = guardArms(U9B)

    // The INSERT arm has no OLD to compare against — an `IS DISTINCT FROM OLD` there would be a
    // syntax error in plpgsql, so its absence is what proves the slice really is the INSERT branch.
    expect(insertArm).not.toMatch(/IS DISTINCT FROM OLD\./)

    // And the UPDATE arm must carry the rescope clause, which lives only in the ELSE branch.
    expect(updateArm).toMatch(/lens_type \/ lens_id are server-managed/)
    expect(insertArm).not.toMatch(/lens_type \/ lens_id are server-managed/)

    // Both slices must be real content, not empty strings that vacuously satisfy `not.toMatch`.
    expect(insertArm.length).toBeGreaterThan(200)
    expect(updateArm.length).toBeGreaterThan(200)

    // And NEITHER may run past the branch it names. `RETURN NEW;` sits after both `END IF;`s, so
    // its presence in a slice proves the slice leaked into dead code — which is precisely how a
    // relocated arm would keep satisfying the positional assertions above.
    expect(insertArm).not.toMatch(/RETURN NEW;/)
    expect(updateArm).not.toMatch(/RETURN NEW;/)
  })

  it('U1’s own arms are still inside the role check, not just present in the file', () => {
    // The regression this whole describe block exists for: `CREATE OR REPLACE` replaces the entire
    // body, so U1's protections must survive IN PLACE, not merely survive as text.
    const { insertArm, updateArm } = guardArms(U9B)
    expect(insertArm).toMatch(/NEW\.is_definitive IS TRUE/)
    expect(updateArm).toMatch(/NEW\.is_definitive IS DISTINCT FROM OLD\.is_definitive/)
    expect(updateArm).toMatch(/NEW\.lens_type\s+IS DISTINCT FROM OLD\.lens_type/)
    expect(updateArm).toMatch(/NEW\.lens_id\s+IS DISTINCT FROM OLD\.lens_id/)
  })

  it('re-asserts the trigger and the revoke footer', () => {
    const src = readFileSync(U9B, 'utf8')
    expect(src).toMatch(/BEFORE INSERT OR UPDATE ON public\.lens_versions/)
    expect(src).toMatch(/REVOKE ALL ON FUNCTION public\.lens_versions_block_client_definitive_writes\(\) FROM PUBLIC, anon, authenticated/)
    expect(src).toMatch(/GRANT EXECUTE ON FUNCTION public\.lens_versions_block_client_definitive_writes\(\) TO service_role/)
  })
})

describe('R35 — the confirmation never gates', () => {
  /**
   * KD14: the client's confirmation is recorded and displayed, and must never become a second
   * finish line. This asserts that negative.
   *
   * ─── How this guard got to its current shape ───
   *
   * v1 scanned a hand-written list of six files. That is an anti-rot guard whose rot is invisible:
   * review found real gate entry points missing from it, including both promotion routes.
   *
   * v2 discovered the gate surface from marker strings instead. Adversarial review defeated that
   * too, and the counterexample is the instructive part: a NEW file, `confirmation-unlock-gate.ts`,
   * whose `canWorkspaceGoLive()` returned true only when `client_confirmed_at IS NOT NULL` — KD14
   * reversed, in a real gate — used none of the markers and sailed through. A marker list is still
   * a hand-written list; it had only moved from filenames to identifiers.
   *
   * v3 (this one) inverts the question. Instead of enumerating gates and checking they do not read
   * the confirmation, it enumerates every READER of the confirmation and checks the set is exactly
   * what it should be. That set is small and closed, so a novel gate cannot dodge it by being
   * novel: to gate on the confirmation you must first read it, and reading it puts you in the set.
   *
   * Two doors, so both are locked:
   *   1. Reading the COLUMNS directly (SQL / PostgREST selects).
   *   2. Reading the VALUE through the R35 module, which returns camelCase fields the column regex
   *      cannot see. The importer allowlist closes that one.
   *
   * Residual, stated rather than papered over: this cannot stop an ALLOWED reader from gating
   * internally. `page.tsx` legitimately holds both the confirmation and the completion state, so a
   * gate written inside it is not textually distinguishable from the display code around it. The
   * targeted assertion below covers the specific shape that would matter — the confirmation
   * reaching `deriveWorkspaceCompletion` — and nothing claims more than that.
   */
  const CONFIRMATION_COLUMN_RE = /client_confirmed_at|client_confirmation_/

  /** Every file allowed to name the confirmation COLUMNS, and why. */
  const ALLOWED_COLUMN_READERS = [
    // The R35 module itself. This is the feature.
    'src/lib/clients/lens-client-confirmation.ts',
    // The generated Supabase schema mirror: it declares every column and holds no logic.
    'src/types/database.ts',
  ]

  /** Every file allowed to import the R35 module, and why. */
  const ALLOWED_MODULE_CONSUMERS = [
    // Writes one, via the POST route.
    'src/app/api/clients/[workspaceId]/master-lens/[lensId]/client-confirmation/route.ts',
    //
    // ENG-477 retired the card, and with it the onboarding page's read — that read existed only to
    // feed the card, so keeping it would have been a Supabase call and an ops-alert path serving
    // nothing on screen. The route remains the single consumer: it still WRITES confirmations, and
    // the ones already stored are preserved. The UI is retired; the data is not.
  ]

  const COMPOSITION_ROOT = 'src/app/mission-control/(staff)/onboard/[workspaceId]/page.tsx'

  const ROOTS = ['src', 'scripts']

  function walk(dir: string, out: string[] = []): string[] {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return out
    }
    for (const entry of entries) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.next') continue
        walk(full, out)
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        out.push(full)
      }
    }
    return out
  }

  const sourceFiles = ROOTS.flatMap((r) => walk(join(process.cwd(), r))).map((f) =>
    f.slice(process.cwd().length + 1),
  )

  it('the scan actually reaches the codebase', () => {
    // Guards the guard: an allowlist assertion over an empty file set is vacuously true, which is
    // the failure mode that defeated v2 in a different disguise.
    expect(sourceFiles.length).toBeGreaterThan(500)
    for (const f of [...ALLOWED_COLUMN_READERS, ...ALLOWED_MODULE_CONSUMERS]) {
      expect(sourceFiles, `${f} must be reachable by the scan`).toContain(f)
    }
  })

  it('ONLY the R35 module and the schema mirror name the confirmation columns', () => {
    const readers = sourceFiles.filter((f) =>
      CONFIRMATION_COLUMN_RE.test(readFileSync(join(process.cwd(), f), 'utf8')),
    )
    // Exact set equality, not a subset check: a new reader fails here whatever it is called and
    // whatever it imports, which is the whole point of inverting the question.
    expect(readers.sort()).toEqual([...ALLOWED_COLUMN_READERS].sort())
  })

  it('ONLY the route, the page and the card import the R35 module', () => {
    // The second door. `loadClientConfirmation` hands back camelCase fields, so a gate could read
    // the confirmation without ever naming a column. Bounding the importers closes that path.
    const consumers = sourceFiles.filter((f) => {
      if (f === 'src/lib/clients/lens-client-confirmation.ts') return false
      return /from '@\/lib\/clients\/lens-client-confirmation'/.test(
        readFileSync(join(process.cwd(), f), 'utf8'),
      )
    })
    expect(consumers.sort()).toEqual([...ALLOWED_MODULE_CONSUMERS].sort())
  })

  it('the composition root passes the confirmation to the CARD, never to the derivation', () => {
    // The narrow property for the one file that legitimately holds both. `deriveWorkspaceCompletion`
    // is what decides live-ness; a confirmation field reaching its argument object would be KD14
    // broken in the one place an allowlist cannot see.
    const page = readFileSync(join(process.cwd(), COMPOSITION_ROOT), 'utf8')

    const call = page.match(/deriveWorkspaceCompletion\(\{([\s\S]*?)\n {2}\}\)/)
    expect(call, 'deriveWorkspaceCompletion call not found in the composition root').not.toBeNull()
    expect(call![1]).not.toMatch(/client_confirmed_at|client_confirmation_|clientConfirmation/)

    // And the derivation module itself stays clean — asserted directly so this does not depend on
    // the allowlists above having been maintained.
    const derivation = readFileSync(
      join(process.cwd(), 'src/lib/clients/workspace-completion.ts'),
      'utf8',
    )
    expect(derivation).not.toMatch(/client_confirmed_at|client_confirmation_|clientConfirmation/)
  })
})

describe('R35 is RETIRED — the client-confirmation card is gone from both surfaces', () => {
  // This block used to assert the opposite, and for a good reason: the helper, route, migration and
  // dialog once shipped into a PR with NO entry point, and "built and unreachable" is the defect
  // shape this repo keeps recording. So the wiring was pinned.
  //
  // ENG-477 retires the feature. Andre, 2026-09-01: "not needed at all. It's not recorded. It
  // doesn't change anything. It's completely optional." A control that gates nothing and is read by
  // nothing still costs an operator a decision, on a client call.
  //
  // The assertion INVERTS rather than disappearing. A deleted test would let the card drift back in
  // unnoticed; this one fails if a mount reappears, which is the same protection pointed the other
  // way. The API route and the stored confirmations are deliberately untouched — the UI is retired,
  // the data is preserved.
  it('is mounted by neither onboarding nor the Brand Setup voice screen', () => {
    // `OnboardingBoardEditors.tsx` was the third host and is now DELETED along with the rest of the
    // build board, so naming it here would fail on a missing file rather than on a returning mount.
    // The onboarding surface it belonged to is `OnboardingGuidelineScreen`, which is where an
    // editor for this would land if anyone re-added one.
    for (const host of [
      'src/components/mission-control/OnboardingGuidelineScreen.tsx',
      'src/components/workspace/brand/VoiceScreen.tsx',
    ]) {
      expect(readFileSync(join(process.cwd(), host), 'utf8'), host).not.toMatch(
        /<ClientConfirmationCard/,
      )
    }
  })

  it('leaves no component behind for nothing to render', () => {
    // The two component files are deleted, not merely unmounted. An unmounted component with its
    // own tests is the dead-code shape this repo treats as a defect in its own right.
    for (const gone of [
      'src/components/clients/ClientConfirmationCard.tsx',
      'src/components/clients/ClientConfirmationDialog.tsx',
    ]) {
      expect(existsSync(join(process.cwd(), gone)), gone).toBe(false)
    }
  })

  it('no longer asks the onboarding page to read a confirmation nothing displays', () => {
    const page = readFileSync(
      join(process.cwd(), 'src/app/mission-control/(staff)/onboard/[workspaceId]/page.tsx'),
      'utf8',
    )
    expect(page).not.toMatch(/clientConfirmation=\{/)
  })
})
