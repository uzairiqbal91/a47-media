-- O1 follow-up · Take the onboarding-lifecycle columns out of reach of a direct client write.
--
-- NOT YET APPLIED — commit-only, hand-run in the Supabase SQL Editor (repo rule: no DDL via MCP).
-- Apply any time; it is pure hardening and no shipped code depends on it.
--
-- ─── Why ───
--
-- `20260716_client_onboarding_status.sql` reasoned carefully about TABLE-level grants and correctly
-- concluded that ADD COLUMN on an existing table inherits that table's grants, so no grant footer
-- was needed. True — but it's the wrong half of the picture. `client_workspaces` carries a
-- pre-existing ROW-level policy:
--
--     owner_all  FOR ALL  TO authenticated
--       USING      (created_by = auth.uid() AND archived_at IS NULL)
--       WITH CHECK (created_by = auth.uid())
--
-- `FOR ALL` covers UPDATE, and it is column-blind. So the four new columns landed inside a policy
-- that lets a workspace's own creator write them directly via PostgREST — no route, no CAS, no
-- guideline. That means:
--
--   * `onboarding_status` — self-unlock the O6 hard gate without ever approving a guideline,
--     producing exactly the state this release exists to eliminate: an unlocked workspace whose
--     agent has no approved brand doc.
--   * `onboarded_by` / `onboarded_at` — forge the approval audit trail. The approve route is
--     careful to derive the approver from the session server-side ("never client-supplied —
--     approve attribution must not be forgeable"); an open UPDATE grant makes that guarantee
--     decorative. This is the sec-new-01 lesson in its table form: assert the GRANT, not just the
--     policy.
--   * `content_language` — reaches the agent's system prompt verbatim as "WRITE IN <x>". The route
--     bounds it with an ISO-ish regex; a direct write answers to nothing.
--
-- Not currently exploitable-in-the-wild: every `client_workspaces` row is created by a staff user
-- today (both insert paths are is_staff-gated), and staff can already approve legitimately. This is
-- defence in depth, and it matters more the moment Decision 1's client-reviewer tier lands.
--
-- ─── Why this is safe ───
--
-- Revoking UPDATE on these columns from `authenticated` costs nothing, because every legitimate
-- writer is already service-role (which bypasses RLS and column grants entirely):
--
--   * approve/route.ts        → markWorkspaceOnboarded UPDATEs via createStaffWorkspaceSession
--                               (→ createServiceClient). Unaffected.
--   * onboarding-basics/route → UPDATEs content_language via the same service session. Unaffected.
--   * POST /api/workspaces    → INSERTs onboarding_status with a user-scoped client. INSERT is a
--                               SEPARATE privilege from UPDATE, so a column-level REVOKE UPDATE
--                               leaves it working. (Verified: this is the only user-scoped writer.)
--   * workspace-migration.ts  → INSERTs via serviceClient. Unaffected.
--
-- Scoped to columns rather than the whole table on purpose: `owner_all` also covers `name`, `slug`
-- and `agent_config`, and revoking UPDATE wholesale would break unrelated owner-facing edits. That
-- broader surface (notably `agent_config`, which carries the tool allowlist) is a pre-existing
-- exposure and is deliberately out of scope here — worth its own pass.

BEGIN;

REVOKE UPDATE (onboarding_status, onboarded_at, onboarded_by, content_language)
  ON public.client_workspaces
  FROM authenticated, anon;

-- `onboarded_by` records a real person; match the FK discipline brand_research_runs.actor_user_id
-- already uses, so a deleted account can't leave a dangling approver id in the audit trail.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'client_workspaces_onboarded_by_fkey'
      AND conrelid = 'public.client_workspaces'::regclass
  ) THEN
    ALTER TABLE public.client_workspaces
      ADD CONSTRAINT client_workspaces_onboarded_by_fkey
      FOREIGN KEY (onboarded_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;

COMMIT;

-- ─── Verify ───
--
-- 1. authenticated can no longer write the gate columns (all four -> f):
--    SELECT has_column_privilege('authenticated','public.client_workspaces','onboarding_status','UPDATE'),
--           has_column_privilege('authenticated','public.client_workspaces','onboarded_at','UPDATE'),
--           has_column_privilege('authenticated','public.client_workspaces','onboarded_by','UPDATE'),
--           has_column_privilege('authenticated','public.client_workspaces','content_language','UPDATE');
--
-- 2. Add Client still works — the INSERT path is untouched (-> t):
--    SELECT has_column_privilege('authenticated','public.client_workspaces','onboarding_status','INSERT');
--
-- 3. Owner-facing edits still work (-> t):
--    SELECT has_column_privilege('authenticated','public.client_workspaces','name','UPDATE');
