# Runbook: Clear stale Platform alerts

**Status:** Current runbook
**Last reviewed:** October 16, 2026
**Ticket:** ENG-1327

One-off cleanup of `ops_alerts` rows that are still unresolved but stopped happening long ago, so the Mission Control **Platform alerts** fold only shows live problems.

## Stale rule

An alert is **stale** when:

- `status` is `open` or `acked` (shown as "Noted" in the panel), **and**
- `last_seen_at` is more than **30 days** ago.

The rule keys on `last_seen_at`, not `first_seen_at`: an old alert that fired again recently is not stale.

"Clearing" means setting the row to `resolved`. Rows are never deleted. If a resolved problem happens again, `reportOpsAlert` (`src/lib/ops/report-ops-alert.ts`) reopens the row automatically.

## Approvals

- **Staging** (`tizwxetsanhgrwuzldim`): no approval needed beyond the ticket.
- **Production** (`cfsktcwxalknmohpuocg`): needs Ken's or Andre's written OK in the Linear ticket before step 3.

## Steps

Run every step against the same project. Keep the outputs for the ticket.

### 1. Count the fold (before)

```sql
select status, count(*) from ops_alerts group by status order by status;
```

The fold count is `open + acked`.

### 2. Dry run (read-only)

First fix the cutoff, then use that exact value everywhere below. `now()` moves, so a row can cross the 30-day line between the dry run and the update, and the returned count no longer equals `N`. That happened on the staging run (21 at the first dry run, 22 a few hours later).

```sql
select now() - interval '30 days' as cutoff;
```

Copy the value and replace `<CUTOFF>` with it in steps 2–4, keeping the quotes (for example `'2026-09-16 07:45:40.30295+00'`).

```sql
select kind, status, count(*) as n,
       min(last_seen_at) as oldest_seen, max(last_seen_at) as newest_seen
from ops_alerts
where status in ('open', 'acked')
  and last_seen_at < '<CUTOFF>'
group by kind, status
order by n desc, kind;
```

Paste the result and the cutoff into the ticket before step 3. Note the total; call it `N`.

### 3. Resolve stale rows

Use the exact statement below. `context` is merged, never replaced.

```sql
update ops_alerts
set status = 'resolved',
    resolved_at = now(),
    context = coalesce(context, '{}'::jsonb)
              || jsonb_build_object('bulk_resolved', 'ENG-1327 stale > 30 days')
where status in ('open', 'acked')
  and last_seen_at < '<CUTOFF>'
returning id, kind;
```

The number of returned rows must equal `N`. `resolved_by` stays `null`, which marks the row as resolved by this script rather than by a person.

### 4. Verify

```sql
-- Fold count dropped by exactly N
select status, count(*) from ops_alerts group by status order by status;

-- No stale rows remain
select count(*) from ops_alerts
where status in ('open', 'acked')
  and last_seen_at < '<CUTOFF>';

-- Every bulk-resolved row is tagged and still has its original context keys
select kind, count(*) from ops_alerts
where context->>'bulk_resolved' = 'ENG-1327 stale > 30 days'
group by kind order by kind;
```

Then open `/mission-control` as staff and check the Platform alerts fold loads and shows the new count. Attach before/after screenshots to the ticket.

## Undo

```sql
update ops_alerts
set status = 'open', resolved_at = null, context = context - 'bulk_resolved'
where context->>'bulk_resolved' = 'ENG-1327 stale > 30 days'
  and status = 'resolved'
  and resolved_by is null;
```

This restores `open` for every row, including any that were `acked` before. The dry-run output from step 2 shows which ones were.

`status = 'resolved'` matters because the tag outlives the cleanup: if an alert recurs, `reportOpsAlert` reopens it and merges context, so the tag stays. Without the guard, Undo would also flip a reopened row that someone has since marked Noted back to `open`.
