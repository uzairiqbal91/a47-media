# Runbook: A queued video is held because no charge is on record

**Status:** Current runbook
**Last reviewed:** November 25, 2026
**Ticket:** ENG-2374

The video queue sends a row to a paid vendor only when its charge is on record (`src/lib/ai/queue-charge-check.ts`). A row with none gets `options.chargeHeldAt`, stays `pending`, and raises the `video_charge_missing` alert. The alert's dedupe key is the video id (`<ID>` below). It was not sent, failed or refunded.

Until someone acts, the row counts in its owner's own active video limit. It takes no global face place: its scans wait in `options.heldFaceScans`.

Hundreds of held rows at once means a new start path that does not charge, or a ledger problem. Fix that first and release nothing by hand.

## Approvals

- **Staging** (`tizwxetsanhgrwuzldim`): no approval needed beyond the ticket.
- **Production** (`cfsktcwxalknmohpuocg`): steps 2 and 3 write production rows. They need Andre's written OK in the ticket.

## 1. Check first (read-only)

```sql
select v.id, v.publisher_id, p.is_staff, v.status, v.external_task_id, v.processing_started_at, v.provider, v.model,
       v.source, v.credit_cost, v.credits_refunded, v.media_request_id, v.created_at, v.options->>'chargeHeldAt' as held_at,
       v.options ? 'submitIndeterminate' as submit_unknown,
       (select coalesce(sum(-t.amount), 0) from credit_transactions t
         where t.publisher_id = v.publisher_id and t.type in ('deduction', 'refund')
           and (t.media_request_id = v.media_request_id or t.dedupe_id = v.id)) as ledger_holds,
       (select count(*) from ai_video_generations s
         where s.media_request_id = v.media_request_id and s.id <> v.id) as other_videos_on_request,
       r.settings->>'a47PaidCents' as a47_paid, r.created_at as request_created_at
from ai_video_generations v
left join publishers p on p.id = v.publisher_id
left join media_generation_requests r on r.id = v.media_request_id and r.publisher_id = v.publisher_id
where v.id = '<ID>';
```

Then the owner's ledger around the start, for a charge under another id:

```sql
select t.created_at, t.type, t.amount, t.description, t.media_request_id, t.dedupe_id
from credit_transactions t
join ai_video_generations v on v.publisher_id = t.publisher_id
where v.id = '<ID>' and t.created_at between v.created_at - interval '10 minutes' and v.created_at + interval '10 minutes'
order by t.created_at;
```

Stop and change nothing if `status` is not `pending`, `external_task_id` is set, or `submit_unknown` is true: a vendor may already have it.

- `ledger_holds` covers `credit_cost`, or (`credit_cost` is 0 and `a47_paid` is above 0): go to step 2.
- Anything else: go to step 3. Never write a charge, a claim or a cost by hand to make step 2 pass. If nobody can say which code started it, treat it as a security report: tell Andre, and do not cancel until the row is copied into the ticket.

## 2. Release it (charge found)

The `where` repeats the check, so it updates 0 rows when no charge is on record. The queue takes the row at its next run and checks it again.

```sql
update ai_video_generations v
set options = (v.options - 'chargeHeldAt' - 'heldFaceScans')
  || case when v.options ? 'heldFaceScans' then jsonb_build_object('referenceFaceScans', v.options->'heldFaceScans') else '{}'::jsonb end
where v.id = '<ID>' and v.status = 'pending' and v.external_task_id is null and v.options ? 'chargeHeldAt'
  and not v.credits_refunded and not v.options ? 'submitIndeterminate'
  and (
    exists (select 1 from credit_transactions t where t.publisher_id = v.publisher_id and t.type = 'deduction'
              and (t.media_request_id = v.media_request_id or t.dedupe_id = v.id))
    or (v.credit_cost = 0 and exists (select 1 from media_generation_requests r
          where r.id = v.media_request_id and r.publisher_id = v.publisher_id
            and jsonb_typeof(r.settings->'a47PaidCents') = 'number' and (r.settings->>'a47PaidCents')::numeric > 0))
  )
returning v.id, v.status;
```

A row older than 2 hours is closed and refunded by the stale sweep when its owner next starts a video. Cancel it in step 3 instead.

## 3. Cancel it (no charge)

The owner can also press Cancel. Nothing was taken, so nothing is given back.

```sql
update ai_video_generations v
set status = 'cancelled', error_message = 'This video could not be started. Nothing was charged for it.'
where v.id = '<ID>' and v.status = 'pending' and v.external_task_id is null and v.options ? 'chargeHeldAt'
  and not v.options ? 'submitIndeterminate'
  and not exists (select 1 from credit_transactions t where t.publisher_id = v.publisher_id and t.type = 'deduction'
                    and (t.media_request_id = v.media_request_id or t.dedupe_id = v.id))
returning v.id, v.status;
```

If a charge **is** on record and the row is too old to release, ask the owner to press Cancel, which returns the charge, or run the cancel through the app. Do not cancel it in SQL: SQL returns nothing.

## 4. Afterwards

Run step 1 again, paste both outputs into the ticket, and resolve the alert in Mission Control.

A refund refused with `No recorded charge for ai_video_generations <ID>` (alert `refund_failure`) is the same question: run step 1. If a charge is proven under another id, give it back with a refund that names that charge's ref and no row id (`refund_credits(publisher, cents, description, NULL, NULL, NULL, '<ref>')`), with Andre's OK.
