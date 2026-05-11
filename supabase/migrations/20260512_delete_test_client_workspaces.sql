-- Delete the 4 test workspaces left over from earlier exploration of the
-- Clients section. These predate the cutover to /clients as the single
-- creation surface; deleting them ensures both /dashboard/clients and
-- Mission Control start from an empty, curated state.
--
-- FK reality (corrected from earlier plan claim):
-- Only client_interviews and client_workspace_audit_log CASCADE. The 14 other
-- tables that reference client_workspaces are ON DELETE NO ACTION. For the
-- 4 test workspace IDs the only non-zero referencing tables were agent_*
-- (10 conversations / 105 messages / 20 tasks); all 13 others (lenses,
-- brand_kits, content_outputs, runs, automations, social_connections, etc.)
-- had 0 rows. We delete the agent_* rows for these workspace IDs explicitly
-- here so the workspace DELETE succeeds. Operator-owned lenses with NULL
-- client_workspace_id are unaffected.
--
-- Order matters: agent_messages references agent_conversations (FK with
-- NO ACTION inside the agent subsystem too), so messages go first.
--
-- Idempotent: DELETE with WHERE IN (...) is a no-op when rows don't exist.
-- Safe in other environments where these UUIDs are absent.

DELETE FROM agent_messages
WHERE workspace_id IN (
  'f5755f71-4899-4558-93cd-fc87c20d2857',
  '72337ee9-2312-4585-a175-9811179280cd',
  '532fa39d-08df-46e7-8359-88f55f00039a',
  'ec7511dc-310f-4097-8bbe-afdf0efab599'
);

DELETE FROM agent_tasks
WHERE workspace_id IN (
  'f5755f71-4899-4558-93cd-fc87c20d2857',
  '72337ee9-2312-4585-a175-9811179280cd',
  '532fa39d-08df-46e7-8359-88f55f00039a',
  'ec7511dc-310f-4097-8bbe-afdf0efab599'
);

DELETE FROM agent_conversations
WHERE workspace_id IN (
  'f5755f71-4899-4558-93cd-fc87c20d2857',
  '72337ee9-2312-4585-a175-9811179280cd',
  '532fa39d-08df-46e7-8359-88f55f00039a',
  'ec7511dc-310f-4097-8bbe-afdf0efab599'
);

DELETE FROM client_workspaces
WHERE id IN (
  'f5755f71-4899-4558-93cd-fc87c20d2857',  -- testing
  '72337ee9-2312-4585-a175-9811179280cd',  -- test xxx brand
  '532fa39d-08df-46e7-8359-88f55f00039a',  -- News site A47
  'ec7511dc-310f-4097-8bbe-afdf0efab599'   -- Test Fashion Brand
)
AND name IN ('testing', 'test xxx brand', 'News site A47', 'Test Fashion Brand');
