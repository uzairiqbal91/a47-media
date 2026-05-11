-- Delete the 4 test workspaces left over from earlier exploration of the
-- Clients section. These predate the cutover to /clients as the single
-- creation surface; deleting them ensures both /dashboard/clients and
-- Mission Control start from an empty, curated state.
--
-- CASCADE behavior:
--   - client_interviews.client_workspace_id → CASCADE (U2 migration of prior plan)
--   - client_workspace_audit_log.client_workspace_id → CASCADE (U2 migration of prior plan)
--   - lenses.client_workspace_id → CASCADE (U4-link migration of prior plan; only deletes lenses
--     OWNED by these workspaces — operator-owned lenses with NULL client_workspace_id
--     are unaffected and survive deletion)
--
-- Idempotent: DELETE with WHERE id IN (...) is a no-op when rows don't exist.
-- Safe in other environments where these UUIDs are absent.

DELETE FROM client_workspaces
WHERE id IN (
  'f5755f71-4899-4558-93cd-fc87c20d2857',  -- testing
  '72337ee9-2312-4585-a175-9811179280cd',  -- test xxx brand
  '532fa39d-08df-46e7-8359-88f55f00039a',  -- News site A47
  'ec7511dc-310f-4097-8bbe-afdf0efab599'   -- Test Fashion Brand
)
AND name IN ('testing', 'test xxx brand', 'News site A47', 'Test Fashion Brand');
