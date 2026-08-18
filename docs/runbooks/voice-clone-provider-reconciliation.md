# Voice clone provider reconciliation

Use this runbook for `voice_clone_provider_reconciliation` alerts. The alert dedupe key is the
deterministic DashScope `preferred_name`; its context also contains the clone ID, publisher ID,
lifecycle marker, known provider voice ID, and the required action.

1. Load the `cloned_voices` row with a service credential and confirm the alert's clone ID,
   publisher ID, preferred name, status, provider ID, private sample path, and credit fields.
2. Check DashScope for the deterministic preferred name. The provider has no supported lookup-by-name
   API today, so this is an operator-console/provider-support step; do not call enrollment again while
   `error_message = 'provider_registration_started'`.
3. Check `credit_transactions` for the clone ID as `dedupe_id` and amount `-5` before changing billing
   state. If a debit exists and the clone cannot become ready, use the idempotent clone refund RPC.
4. If a provider voice exists, either persist its returned voice ID and resume the fenced lifecycle or
   delete it. Delete the owned `${publisher_id}/...` private sample only after the row durably records a
   terminal cleanup state.
5. If no provider voice exists, move the clone to a controlled failed state and delete its owned sample.
   Resolve the alert only after provider, storage, row lifecycle, and ledger agree.

The existing `reap-stranded-tasks` cron now detects stale provider-attempt markers and emits this alert
without waiting for another POST. Task 3 overlaps only by consuming the exported lifecycle markers to
reconcile ledger/provider/storage state and perform cleanup; it should reuse this detection surface
rather than add a second scan. The cron leases rows through `provider_reconciliation_alerting`, moves
successful deliveries to `provider_reconciliation_alerted`, and returns failed deliveries to the attempt
marker; an expired alerting lease is reclaimable after five minutes. Sample-upload claims use the same
five-minute lease rule, which is longer than the route's lifetime. The post-provider/pre-coordinate-persistence crash window cannot be made
fully idempotent until DashScope offers a supported deterministic-name lookup or create idempotency key.
