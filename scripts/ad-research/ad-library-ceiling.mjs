// ENG-2480 — the monthly ceiling on the ad library's AUTOMATIC spend: the weekly TikTok sound check
// (/api/cron/ad-sound-check) and the deep breakdown that runs for new ads. Andre, 30 Nov: both pause
// once their spend this calendar month (UTC) reaches $50, and the Ads page says so.
//
// One plain-Node file, so the TypeScript cron and the hand-run scripts share one rule (the app
// already imports breakdown-recipe.mjs the same way). One-off backfills are paid for from the build
// budget instead: their ledger rows carry `units.mode = "backfill"` and are left out of the sum.
//
// The sum reads `workspace_cost_ledger` in the project it is given: the ceiling holds per project.

export const AD_LIBRARY_MONTHLY_CEILING_USD = 50;
export const AD_SOUND_CHECK_OPERATION = "ad_library_sound_check";
export const AD_DEEP_BREAKDOWN_OPERATION = "ad_library_deep_breakdown";
export const AD_LIBRARY_AUTO_OPERATIONS = [AD_SOUND_CHECK_OPERATION, AD_DEEP_BREAKDOWN_OPERATION];

/** The first instant of `now`'s calendar month, UTC. */
export function monthStartUtc(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * This month's automatic spend, in USD, from ledger rows (pure, so it is unit tested).
 * @param {Array<{ cost_usd: unknown, units?: unknown }>} rows
 */
export function sumAutoSpend(rows) {
  let total = 0;
  for (const row of rows ?? []) {
    const units = row?.units && typeof row.units === "object" ? row.units : {};
    if (units.mode === "backfill") continue;
    const cost = Number(row?.cost_usd);
    if (Number.isFinite(cost) && cost > 0) total += cost;
  }
  return total;
}

/**
 * This month's automatic spend in one project. Throws when the ledger can't be read: a caller that
 * can't see what it has spent must not spend (fail closed).
 * @param {{ from: (table: string) => any }} supabase a service-role client
 */
export async function autoSpendThisMonth(supabase, now = new Date()) {
  const { data, error } = await supabase
    .from("workspace_cost_ledger")
    .select("cost_usd, units")
    .is("client_workspace_id", null)
    .in("operation", AD_LIBRARY_AUTO_OPERATIONS)
    .gte("created_at", monthStartUtc(now).toISOString())
    .limit(20000);
  if (error) throw new Error(`workspace_cost_ledger: ${error.message}`);
  return sumAutoSpend(data);
}

/** True when spending `nextUsd` more would take this month past the ceiling. */
export function overAutoCeiling(spentUsd, nextUsd = 0) {
  return spentUsd + Math.max(0, nextUsd) > AD_LIBRARY_MONTHLY_CEILING_USD;
}
