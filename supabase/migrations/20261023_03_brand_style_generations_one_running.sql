-- ENG-1543: at most one running style round per workspace.
--
-- The start route looks for a running round before it inserts one. Two requests at once (a
-- double click, two staff on the same brand) both passed that look and both rounds were charged.
-- This index closes the gap; the store turns its unique violation into the same 409.
-- Not a billing table: rounds hold no money, the usage ledger does.

CREATE UNIQUE INDEX IF NOT EXISTS brand_style_generations_one_running_idx
  ON public.brand_style_generations (client_workspace_id)
  WHERE status = 'running';
