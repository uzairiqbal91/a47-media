/**
 * The `social_connections` conflict target.
 *
 * ─── Every social account connection is failing in production, right now ───
 *
 * The table's UNIQUE constraint was changed by a hand-applied migration — from
 * `(publisher_id, platform)` to `(publisher_id, client_workspace_id, platform)`. The old
 * constraint was DROPPED. But three separate routes still upsert against it by name:
 *
 *   - `POST /api/social/callback`      (Post for Me)
 *   - `POST /api/linkedin/access-token`
 *   - `POST /api/x/access-token`
 *
 * Postgres answers an `ON CONFLICT` naming a constraint that does not exist with:
 *
 *     42P10: there is no unique or exclusion constraint matching the ON CONFLICT specification
 *
 * It is not a race and not load-dependent. **Every LinkedIn, X and Post for Me connection
 * attempt fails, every time, and has since the constraint moved.** Verified against production
 * by planning both statements with EXPLAIN (which resolves ON CONFLICT inference at plan time,
 * so it proves the fault without writing a row): the old target raises 42P10; the new one plans
 * onto `social_connections_publisher_workspace_platform_key`.
 *
 * ─── Why a constant, for a three-line fix ───
 *
 * Three copies of a constraint name is exactly how a schema change silently invalidates code in
 * three places at once. There is now one copy. The next constraint change is one edit, and the
 * compiler will not let you miss a site.
 *
 * ─── `NULLS NOT DISTINCT` is load-bearing ───
 *
 * The live index is `UNIQUE ... (publisher_id, client_workspace_id, platform) NULLS NOT DISTINCT`
 * (PG15+; prod is 17.6). It matters enormously here: `client_workspace_id` is NULL for every
 * existing self-serve connection, and under a PLAIN unique index Postgres treats NULLs as
 * distinct — so `(publisher, NULL, 'linkedin')` could be inserted twice, and this "fix" would
 * quietly create duplicate rows for the exact population it must not break, instead of updating
 * them. Confirmed set on production before shipping this.
 */

/** The conflict target. One constant, so the next constraint change is one edit, not three. */
export const SOCIAL_CONNECTION_CONFLICT = 'publisher_id,client_workspace_id,platform'
