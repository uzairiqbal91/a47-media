-- Delete the 4 test workspaces left over from earlier exploration of the
-- Clients section. These predate the cutover to /clients as the single
-- creation surface; deleting them ensures both /dashboard/clients and
-- Mission Control start from an empty, curated state.
--
-- FK reality (snapshot at the time this migration ran on prod):
-- At apply time, only client_interviews and client_workspace_audit_log
-- CASCADE'd from client_workspaces. For the 4 test workspace IDs, the only
-- non-zero referencing tables were agent_* (10 conversations / 105 messages
-- / 20 tasks); 13 other reference tables (lenses, brand_kits, content_outputs,
-- runs, automations, social_connections, etc.) had 0 rows. We delete the
-- agent_* rows explicitly so the workspace DELETE succeeds. Operator-owned
-- lenses with NULL client_workspace_id are unaffected.
--
-- IMPORTANT for future maintainers: the cascade surface has grown since this
-- migration was authored. As of plan 001 (lenses → client_workspaces) and
-- plan 004 (editorial_guidelines / editorial_guideline_versions), those
-- tables now CASCADE on workspace delete. The explicit agent_* DELETEs below
-- remain necessary because agent_* still does NOT cascade. Do not remove
-- the agent_* DELETEs assuming "everything cascades now" — only some things
-- do, and the divergence is the whole reason this migration exists.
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
