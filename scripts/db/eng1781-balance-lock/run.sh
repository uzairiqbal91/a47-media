#!/usr/bin/env bash
# ENG-1781 proof #5 — how long one user's charge waits behind their own balance reads.
#
# Every balance read (usage_summary: dashboard layout, /api/credits, the realtime refetch) takes
# `credits FOR UPDATE` and, while holding it, runs the free-plan inbox check — a scan of every
# account (ENG-1781 #1). A charge (deduct_credits) needs the same row lock and runs the check twice.
# This starts 5 reads and 1 charge for the same user at the same instant and times each one, at
# several account counts, then repeats with an index on the normalised inbox (the #1 fix) to show
# how much of the wait that fix removes.
#
# LOCAL ONLY. It creates its own throwaway database on a server on localhost and drops it at the
# end. It refuses any other host, including one named by PGHOSTADDR or a Postgres service file
# (libpq uses those instead of PGHOST), so it can never touch staging or production.
#
#   PGHOST=localhost PGPORT=5432 PGUSER=postgres ./scripts/db/eng1781-balance-lock/run.sh
#
#   USERS="1000 50000 250000"  account counts to test (default)
#   ROUNDS=5                   rounds per test (default)
#   PSQL=psql                  psql binary (default)
#
# The functions are copied from the migrations listed in FUNCTIONS below, so the proof runs the
# live code. When a fix changes one of them, point its entry at the new migration and re-run.
set -euo pipefail

cd "$(dirname "$0")/../../.."

PSQL="${PSQL:-psql}"
USERS="${USERS:-1000 50000 250000}"
ROUNDS="${ROUNDS:-5}"
DB=eng1781_balance_lock_proof
HERE=scripts/db/eng1781-balance-lock
MIGRATIONS=supabase/migrations
TARGET=17810000-0000-4000-8000-000000000001
# Five more users like TARGET, for the control: reads that never share the charge's row.
OTHERS="17810000-0000-4000-8000-000000000011 17810000-0000-4000-8000-000000000012 17810000-0000-4000-8000-000000000013 17810000-0000-4000-8000-000000000014 17810000-0000-4000-8000-000000000015"

case "${PGHOST:-localhost}" in
  localhost | 127.0.0.1 | ::1) ;;
  *) echo "Refusing PGHOST=${PGHOST}: this proof only runs against a local throwaway server." >&2; exit 1 ;;
esac
# libpq connects to PGHOSTADDR and ignores PGHOST when PGHOSTADDR is set.
case "${PGHOSTADDR:-}" in
  "" | 127.0.0.1 | ::1) ;;
  *) echo "Refusing PGHOSTADDR=${PGHOSTADDR}: this proof only runs against a local throwaway server." >&2; exit 1 ;;
esac
# A service file can supply hostaddr, which also overrides PGHOST.
if [ -n "${PGSERVICE:-}" ]; then
  echo "Refusing PGSERVICE=${PGSERVICE}: this proof only runs against a local throwaway server." >&2
  exit 1
fi
unset PGSERVICE PGSERVICEFILE
export PGHOST="${PGHOST:-localhost}"

# function name  migration that holds its live definition (dependency order)
FUNCTIONS="
normalize_email_inbox   20261016_02_free_plan_email_alias_gate.sql
usage_plan_limit_cents  20261007_02_usage_allowances.sql
usage_window_start      20261007_02_usage_allowances.sql
has_unlimited_usage     20261014_01_unlimited_usage_flag.sql
free_plan_block_reason  20261027_03_usage_summary_free_usage_block.sql
is_free_plan_eligible   20261027_03_usage_summary_free_usage_block.sql
extra_usage_lots_take   20261007_04_stripe_plans_extra_usage.sql
ensure_usage_allowance  20261020_01_free_plan_gate_after_signup_policy.sql
usage_lock_and_roll     20261014_02_staff_unlimited_switch.sql
usage_take              20261007_04_stripe_plans_extra_usage.sql
deduct_credits          20261007_03_usage_rpcs_in_cents.sql
usage_summary           20261027_03_usage_summary_free_usage_block.sql
"

# The last CREATE [OR REPLACE] FUNCTION public.<name>( block in a file, up to its closing quote.
extract_function() {
  awk -v name="$1" '
    $0 ~ "^CREATE (OR REPLACE )?FUNCTION public\\." name "\\(" { buf = ""; inside = 1 }
    inside { buf = buf $0 "\n" }
    inside && /^(\$function\$|\$\$);[[:space:]]*$/ { last = buf; inside = 0 }
    END { if (last == "") exit 1; printf "%s", last }
  ' "$2"
}

export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
q() { "$PSQL" -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@"; }

"$PSQL" -X -q -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
trap '"$PSQL" -X -q -d postgres -c "DROP DATABASE IF EXISTS $DB" >/dev/null 2>&1 || true' EXIT

q -f "$HERE/schema.sql"
{
  echo "SET check_function_bodies = off;"
  echo "$FUNCTIONS" | while read -r name file; do
    [ -n "$name" ] || continue
    extract_function "$name" "$MIGRATIONS/$file" || { echo "No $name in $file" >&2; exit 1; }
  done
} | q

# One round: a controller holds an advisory lock while 5 reads and 1 charge (for TARGET) connect
# and queue behind it, then lets them all go at once. The reads are for the users given (TARGET
# five times, or OTHERS for the control). Prints "read <ms>" x5 and "charge <ms>".
round() {
  local out i=0; out=$(mktemp -d)
  q -c "SELECT pg_advisory_lock(1781)" -c "SELECT pg_sleep(2)" -c "SELECT pg_advisory_unlock(1781)" >/dev/null &
  sleep 0.5
  for reader in "$@"; do
    i=$((i + 1))
    q -c "SELECT pg_advisory_lock_shared(1781)" \
      -c "SELECT 'read ' || round(public.eng1781_timed(\$q\$SELECT * FROM public.usage_summary('$reader')\$q\$)::numeric, 1)" \
      | tail -1 >"$out/read$i" &
  done
  q -c "SELECT pg_advisory_lock_shared(1781)" \
    -c "SELECT 'charge ' || round(public.eng1781_timed(\$q\$SELECT public.deduct_credits('$TARGET', 1, 'ENG-1781 proof', NULL, gen_random_uuid())\$q\$)::numeric, 1)" \
    | tail -1 >"$out/charge" &
  wait
  cat "$out"/*
  rm -rf "$out"
  # Give the cents back so the weekly allowance never runs out across rounds.
  q -c "UPDATE public.usage_allowances SET used_cents = 0" >/dev/null
}

solo() {
  q -c "SELECT round(public.eng1781_timed(\$q\$$1\$q\$)::numeric, 1)"
}

# median and max of the numbers on stdin
stats() { sort -n | awk '{ v[NR] = $1 } END { printf "%s | %s", v[int((NR + 1) / 2)], v[NR] }'; }

# measure <accounts label> <reads-for label> <reader ids...>
measure() {
  local label=$1 readers=$2 reads charges read_solo charge_solo
  shift 2
  read_solo=$(solo "SELECT * FROM public.usage_summary('$TARGET')")
  charge_solo=$(solo "SELECT public.deduct_credits('$TARGET', 1, 'ENG-1781 proof', NULL, gen_random_uuid())")
  reads=$(mktemp); charges=$(mktemp)
  for _ in $(seq "$ROUNDS"); do
    round "$@" | while read -r kind ms; do
      if [ "$kind" = read ]; then echo "$ms" >>"$reads"; else echo "$ms" >>"$charges"; fi
    done
  done
  printf '| %s | %s | %s | %s | %s | %s |\n' "$label" "$readers" "$read_solo" "$charge_solo" \
    "$(stats <"$charges")" "$(stats <"$reads")"
  rm -f "$reads" "$charges"
}

echo
echo "5 balance reads + 1 charge, started together; $ROUNDS rounds; times in ms."
echo "\"same user\": the reads are for the user being charged. \"other users\" (control): they are not."
echo
echo "| Accounts | Reads for | Read alone | Charge alone | Charge in crowd, median | Charge in crowd, max | Read in crowd, median | Read in crowd, max |"
echo "| -- | -- | -- | -- | -- | -- | -- | -- |"

seeded=0
for n in $USERS; do
  q -c "DROP INDEX IF EXISTS auth.eng1781_inbox_idx" >/dev/null
  # Everyone else: confirmed accounts with distinct inboxes, created before and after 10 Oct.
  q -c "INSERT INTO auth.users (id, email, created_at, email_confirmed_at, raw_app_meta_data)
        SELECT gen_random_uuid(), 'user' || g || '@example.com',
               timestamptz '2026-09-01' + (g % 60) * interval '1 day', now(),
               jsonb_build_object('provider', 'email')
          FROM generate_series($seeded + 1, $n - 6) AS g" >/dev/null
  seeded=$((n - 6))
  # The users under test: Google sign-ups after 10 Oct, so the check reaches the inbox scan.
  for id in $TARGET $OTHERS; do
    q -c "INSERT INTO auth.users (id, email, created_at, email_confirmed_at, raw_app_meta_data)
          VALUES ('$id', 'proof.' || right('$id', 2) || '@gmail.com', '2026-10-20', now(), '{\"provider\": \"google\"}')
          ON CONFLICT (id) DO NOTHING" >/dev/null
    q -c "SELECT plan FROM public.usage_summary('$id')" | grep -qx free \
      || { echo "User $id did not get the free plan; the proof would not exercise the scan." >&2; exit 1; }
  done
  q -c "ANALYZE auth.users" >/dev/null

  measure "$n" "same user" $TARGET $TARGET $TARGET $TARGET $TARGET
  measure "$n" "other users" $OTHERS
  q -c "CREATE INDEX eng1781_inbox_idx ON auth.users (public.normalize_email_inbox(email))" \
    -c "ANALYZE auth.users" >/dev/null
  measure "$n + inbox index (#1 fix)" "same user" $TARGET $TARGET $TARGET $TARGET $TARGET
done
