-- Staging only (ENG-1480). Do not apply on production until this video MCP work is promoted.
-- One media request per (publisher, idempotency key), claimed before deduct_credits.

ALTER TABLE public.media_generation_requests
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS media_generation_requests_publisher_idempotency_uidx
  ON public.media_generation_requests (publisher_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
