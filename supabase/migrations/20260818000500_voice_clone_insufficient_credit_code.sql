-- Preserve insufficient-credit failures across idempotent clone-create replays
-- without exposing ledger or provider error text to clients.
ALTER TABLE public.cloned_voices
  DROP CONSTRAINT IF EXISTS cloned_voices_error_code_check;

ALTER TABLE public.cloned_voices
  ADD CONSTRAINT cloned_voices_error_code_check
  CHECK (error_code IS NULL OR error_code IN (
    'validation', 'provider', 'timeout', 'insufficient_credits', 'credit_indeterminate'
  ));
