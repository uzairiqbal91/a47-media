-- ENG-1504 (C12) — an optional "what worked" note a reviewer leaves when approving a piece. Rejections
-- always carried a reason; approvals carried nothing, so only mistakes were ever learned from. The
-- latest notes reach the writers and the chat as a "keep doing" block (`approval-notes.ts`).
alter table public.content_outputs
  add column if not exists approval_note text;
