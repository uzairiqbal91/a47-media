-- APPLIED TO PROD (green-dog) 2026-06-24 via MCP — additive nullable columns, idempotent.
-- U4 (#265 + #266): incremental, checkpoint-based audit-chain verification.
--
-- APPLIED to prod green-dog 2026-06-24 (see header) — committed here for reproducibility. These
-- additive nullable columns must exist BEFORE the incremental verify path can advance/read a
-- checkpoint. In any environment where the columns are NOT yet present, the app code degrades
-- fail-closed to FULL genesis verification on every publish (see verifyWorkspaceChainFrom /
-- advanceCheckpoint guards), so deploying the code ahead of the DDL is safe — just not yet faster.
--
-- Why new columns (not reuse {last_seq,last_entry_hash}): last_seq/last_entry_hash are the chain
-- TIP, advanced by the append RPC on every append. They are NOT a verified point — trusting them
-- on the publish hot path would verify zero rows. The checkpoint is the last seq the anchor cron
-- INDEPENDENTLY re-verified (genesis→head clean) and advanced. Publish verifies only the tail
-- (checkpoint_seq, last_seq] back to checkpoint_entry_hash; the anchor cron re-walks below the
-- checkpoint and is the path that catches sub-checkpoint tampering.

ALTER TABLE compliance_audit_chain_head
  ADD COLUMN IF NOT EXISTS checkpoint_seq        bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS checkpoint_entry_hash text,
  ADD COLUMN IF NOT EXISTS checkpoint_at         timestamptz,
  -- When the anchor cron last re-walked genesis→head (the witness path that catches
  -- sub-checkpoint tampering). NULL/old ⇒ next anchor run forces a full re-verify before it
  -- trusts + advances the checkpoint incrementally.
  ADD COLUMN IF NOT EXISTS full_verified_at      timestamptz;

COMMENT ON COLUMN compliance_audit_chain_head.checkpoint_seq IS
  'Last seq the anchor cron re-verified from genesis (clean) and advanced. Publish verifies only '
  'rows with seq > checkpoint_seq back to checkpoint_entry_hash. 0 (default) ⇒ no checkpoint yet '
  '⇒ publish falls back to full genesis verification (fail-closed).';
COMMENT ON COLUMN compliance_audit_chain_head.checkpoint_entry_hash IS
  'entry_hash of the row at checkpoint_seq — the trusted prev_hash the publish tail-verify links '
  'back to. NULL until the anchor cron advances the checkpoint at least once.';
COMMENT ON COLUMN compliance_audit_chain_head.checkpoint_at IS
  'When the anchor cron last advanced the checkpoint (clean incremental verify).';

-- The checkpoint is advanced ONLY by the service-role anchor cron. No new grants: the table is
-- already SELECT-only to staff via RLS and writes flow through the service-role client.
