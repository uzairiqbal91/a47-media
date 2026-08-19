# Voice clone provider reconciliation

Use this runbook for `voice_clone_provider_reconciliation` alerts. The alert dedupe key is the
deterministic DashScope `preferred_name`; its context also contains the clone ID, publisher ID,
lifecycle marker, known provider voice ID, and the required action.

1. Load the `cloned_voices` row with a service credential and confirm the alert's clone ID,
   publisher ID, preferred name, status, provider ID, private sample path, and credit fields.
2. Check DashScope for the deterministic preferred name. The provider has no supported lookup-by-name
   API today, so this is an operator-console/provider-support step; do not call enrollment again while
   `error_message = 'provider_registration_started'`.
3. Treat `cloned_voices.voice_clone_billing_id` as the only billing identity. Load that exact
   `voice_clone_billing` row and its immutable `voice_clone_billing_events`; a generic transaction whose
   dedupe UUID happens to equal the clone ID is not proof. If the authoritative status is `charged`
   and the clone cannot remain usable, use the idempotent clone refund RPC. A `reserved` outcome may be
   released only after a definite provider rejection and complete cleanup. Never release or refund a
   `reconciliation_required` outcome automatically.
4. If a provider voice exists, either persist its returned voice ID and resume the fenced lifecycle or
   delete it. Delete the owned `${publisher_id}/...` private sample only after the row durably records a
   terminal cleanup state.
5. If no provider voice exists, move the clone to a controlled failed state and delete its owned sample.
   Resolve the alert only after provider, storage, row lifecycle, and ledger agree.

The existing `reap-stranded-tasks` cron claims delivery from
`voice_clone_billing.reconciliation_delivery_state`, independently of the clone's failed lifecycle row.
Failed alert delivery returns the billing row to `pending`; an expired `leased` claim is reclaimable
after five minutes, including a crash immediately after the provider-timeout transition. Sample-upload
claims use the same five-minute lease rule, which is longer than the route's lifetime. The
post-provider/pre-coordinate-persistence crash window cannot be made fully idempotent until DashScope
offers a supported deterministic-name lookup or create idempotency key, so an unknown outcome remains
held for human reconciliation and is never auto-refunded.
