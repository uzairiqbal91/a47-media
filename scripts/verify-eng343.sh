#!/usr/bin/env bash
# ENG-343 post-deploy verification, in plain English.
#
# Run this AFTER doing the two chat tests on production. It answers, in order:
#   1. Did the craft direction reach the writer?          (the `instructions` field)
#   2. Did any tool call still get thrown out?            (the rejection fingerprint)
#   3. Did the recorder actually write a row?             (the whole point of the new event)
#   4. Are the rows safe to be browser-readable?          (key NAMES only, never values)
#
# Usage:  ./scripts/verify-eng343.sh
set -euo pipefail

cd "$(dirname "$0")/.."
DB="$(grep -m1 '^SUPABASE_DB_URL=' .env.local | cut -d= -f2- | tr -d '"')"
DEPLOYED_AT="${DEPLOYED_AT:-2026-08-19 03:16:00+00}"

echo
echo "════ 1. Did the operator's craft direction reach the writer? ════"
echo '   Runs created since the deploy. instructions should be PRESENT on any run'
echo "   where you gave an angle / tone / structure."
psql "$DB" -c "
select id,
       created_at,
       length(metadata->'format_intent'->>'description') as description_chars,
       length(metadata->'format_intent'->>'instructions') as instructions_chars,
       (metadata->'format_intent' ? 'instructions')       as has_direction
from runs
where created_at > '${DEPLOYED_AT}'
  and metadata ? 'format_intent'
order by created_at desc
limit 20;"

echo
echo "════ 2. Are tool calls still being thrown out? ════"
echo "   Baseline before the fix: Aug 16 = 11 rejected / 41 steps, Aug 17 = 3/34, Aug 18 = 13/53."
echo "   'rejected' should now be 0 for the deterministic classes."
psql "$DB" -c "
select date_trunc('day', created_at)::date as day,
       count(*) filter (where metadata->>'finishReason'='tool-calls'
                          and (metadata->>'toolActivityCount')::int = 0) as rejected,
       count(*) filter (where metadata->>'finishReason'='tool-calls'
                          and (metadata->>'toolActivityCount')::int > 0) as succeeded
from agent_task_events
where event_type='agent_step_completed'
group by 1 order by 1 desc limit 7;"

echo
echo "════ 3. Did the recorder write a row? ════"
echo "   THIS IS THE ONE THE SUCCESS TEST CANNOT PROVE. A run that works produces no"
echo "   rejection, so only a DELIBERATELY broken tool call can show the recorder alive."
psql "$DB" -c "
select created_at,
       metadata->>'toolName'                 as tool,
       metadata->'offendingKeys'             as offending_keys,
       metadata->>'attempt'                  as attempt,
       metadata->>'inputUnparsed'            as unparsed,
       metadata->>'keysTruncated'            as truncated,
       metadata->>'couldNotObserve'          as could_not_observe,
       event_key
from agent_task_events
where event_type='tool_input_rejected'
order by created_at desc
limit 20;"

echo
echo "════ 4. Is anything in those rows unsafe to show a browser? ════"
echo "   These rows are readable by the workspace. They must carry key NAMES and counts only —"
echo "   never a field value, never the model-facing error text (which embeds the whole input)."
echo "   Expected result: 0 rows. Anything listed here is a leak and must be fixed before use."
psql "$DB" -c "
select id, created_at, metadata
from agent_task_events
where event_type='tool_input_rejected'
  and (metadata::text ilike '%Invalid input for tool%'
    or metadata::text ilike '%Type validation failed%'
    or metadata::text ilike '%Value:%');"

echo
echo "════ 5. Duplicate check ════"
echo "   Every rejection is keyed on <taskId>:tool_input_rejected:<toolCallId>, so a retried or"
echo "   replayed turn must not create a second row. Expected result: 0 rows."
psql "$DB" -c "
select task_id, event_key, count(*)
from agent_task_events
where event_type='tool_input_rejected'
group by 1,2 having count(*) > 1;"

echo
echo "Done."
