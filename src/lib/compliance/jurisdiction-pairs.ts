/**
 * ENG-404 U4 (R5, R6; KTD3) — the country → regulator pairs an operator may choose from.
 *
 * ─── Why this is a query and not a list ───
 *
 * The value stored in `compliance_workspace_config.jurisdiction` is a LOOKUP KEY: the gate loads
 * rules by exact string match on it. Free text broke the only regulated client in production — its
 * jurisdiction was typed as "United Arab Emirates (UAE) Mainland", which matches no rulebook, so
 * its rule lookup could never succeed and every submit died with an unreadable 500.
 *
 * A hardcoded list of pairs would fail the same way one step removed: it would drift from what is
 * actually seeded, and an operator could pick a regime whose rulebook does not exist. So the
 * offered pairs ARE the approved baseline rulebooks — one query, no second source of truth.
 *
 * ─── Three filters, each load-bearing ───
 *
 *   - `client_workspace_id IS NULL`  — baselines only. A per-workspace override tightens a baseline
 *     and is not a regime anyone selects.
 *   - `is_current`                   — a superseded rulebook version disappears from the dropdown.
 *   - `is_approved`                  — applied is NOT approved (KD10, KD15). A seed can be staged
 *     early or carry NEEDS-LEGAL markers on unvalidated rules; the only baseline in production
 *     today is exactly that, with a disclaimer reading "[PENDING DFSA-VALIDATED WORDING]".
 *
 * A country appears only once it has at least one approved regulator, so no pick can land on an
 * empty regulator list.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

type DbClient = SupabaseClient<any, any, any>

/**
 * Display names for the launch markets (KD5), keyed by the `country_code` stored on the rulebook.
 *
 * Names, not membership: a country is offered because an approved rulebook names it, never because
 * it appears here. An unmapped code still renders — as its raw code — rather than vanishing, so a
 * new market's first rulebook is visible and obviously missing a name, instead of silently absent.
 */
const COUNTRY_NAMES: Record<string, string> = {
  AE: 'United Arab Emirates',
  SA: 'Saudi Arabia',
  QA: 'Qatar',
  KW: 'Kuwait',
  BH: 'Bahrain',
  OM: 'Oman',
  MY: 'Malaysia',
  SG: 'Singapore',
}

export function countryName(code: string): string {
  return COUNTRY_NAMES[code.toUpperCase()] ?? code
}

export interface RegulatorOption {
  /** The value stored on the workspace — the rulebook's lookup key (e.g. "AE-DFSA"). */
  jurisdictionKey: string
  regulatorCode: string
  regulatorName: string
}

export interface CountryOption {
  countryCode: string
  countryName: string
  regulators: RegulatorOption[]
}

/**
 * Every selectable country → regulator pair, grouped by country.
 *
 * Returns an empty list when nothing is approved yet — which is the correct state at rollout and
 * must render as "no regimes approved yet", never as an empty dropdown that looks broken.
 */
export async function listSelectableJurisdictionPairs(
  client: DbClient,
): Promise<CountryOption[]> {
  const { data, error } = await client
    .from('compliance_rulesets')
    .select('jurisdiction, country_code, regulator_code, regulator_name')
    .is('client_workspace_id', null)
    .eq('is_current', true)
    .eq('is_approved', true)
    .order('country_code', { ascending: true })
    .order('regulator_code', { ascending: true })

  if (error) throw new Error(`failed to load selectable jurisdictions: ${error.message}`)

  const rows = (data ?? []) as Array<{
    jurisdiction: string
    country_code: string | null
    regulator_code: string | null
    regulator_name: string | null
  }>

  const byCountry = new Map<string, CountryOption>()
  for (const row of rows) {
    // The migration's CHECK constraint makes an approved row without a complete pair impossible.
    // Skipping rather than throwing keeps one malformed row from emptying the whole dropdown.
    if (!row.country_code || !row.regulator_code || !row.regulator_name) continue
    const code = row.country_code.toUpperCase()
    let entry = byCountry.get(code)
    if (!entry) {
      entry = { countryCode: code, countryName: countryName(code), regulators: [] }
      byCountry.set(code, entry)
    }
    entry.regulators.push({
      jurisdictionKey: row.jurisdiction,
      regulatorCode: row.regulator_code,
      regulatorName: row.regulator_name,
    })
  }

  return [...byCountry.values()]
    .filter((c) => c.regulators.length > 0)
    .sort((a, b) => a.countryName.localeCompare(b.countryName))
}

/**
 * Find one pair by its stored key, for validating a save.
 *
 * The route validates against THIS rather than trusting the posted key: the dropdown is a UI
 * affordance, and the key crosses the wire. A key that is not currently selectable — never
 * approved, superseded since the page loaded, or simply invented — is refused.
 */
export function findPair(
  pairs: CountryOption[],
  jurisdictionKey: string,
): { country: CountryOption; regulator: RegulatorOption } | null {
  for (const country of pairs) {
    const regulator = country.regulators.find((r) => r.jurisdictionKey === jurisdictionKey)
    if (regulator) return { country, regulator }
  }
  return null
}

/**
 * Raised when a save names a jurisdiction that is not currently selectable.
 *
 * Its own type so a route can answer 400 with the operator's actual problem ("that regime has no
 * approved rulebook") rather than a generic failure — and so the check cannot be mistaken for an
 * infrastructure error and swallowed.
 */
export class UnselectableJurisdictionError extends Error {
  jurisdictionKey: string
  constructor(jurisdictionKey: string) {
    super(
      `"${jurisdictionKey}" is not an approved regulator rulebook. `
      + `Pick the client's country and regulator from the list.`,
    )
    this.name = 'UnselectableJurisdictionError'
    this.jurisdictionKey = jurisdictionKey
  }
}

/**
 * Validate a posted jurisdiction key SERVER-SIDE and return its display names.
 *
 * The dropdown is a UI affordance; this is the check. A key crosses the wire, so a caller that
 * skips the UI — or a stale page whose regime was un-approved since load — must not be able to
 * store a value the gate cannot resolve. That is the entire failure this unit exists to end.
 */
export async function resolveSelectableJurisdiction(
  client: DbClient,
  jurisdictionKey: string,
): Promise<{ jurisdictionKey: string; countryName: string; regulatorName: string; regulatorCode: string }> {
  const pairs = await listSelectableJurisdictionPairs(client)
  const found = findPair(pairs, jurisdictionKey)
  if (!found) throw new UnselectableJurisdictionError(jurisdictionKey)
  return {
    jurisdictionKey,
    countryName: found.country.countryName,
    regulatorName: found.regulator.regulatorName,
    regulatorCode: found.regulator.regulatorCode,
  }
}
