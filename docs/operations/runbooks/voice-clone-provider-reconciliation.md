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
   dedupe UUID happens to equal the clone ID is not proof. Never release or refund a
   `reconciliation_required` outcome through a generic billing RPC.
4. Claim the exact unresolved row with `claim_voice_clone_reconciliations`. Its lease is independent
   from alert delivery, so a delivered alert remains resolvable. Keep the returned `claim_token`; a stale
   or wrong token, owner, clone ID, or resolution is rejected atomically.
5. If the provider confirms a voice exists, call the service-only
   `resolve_voice_clone_reconciliation(clone_id, publisher_id, 'success', claim_token,
   provider_voice_id, provider_model, false)`. It atomically converts the five-credit reservation to a
   charge, makes the clone ready, and appends `reconciliation_resolved_success`. If the provider confirms
   absence, first delete only the owned `${publisher_id}/...` sample, then call the same RPC with
   `'absence'`, null provider coordinates, and `cleanup_complete = true`; it releases the reservation and
   appends `reconciliation_resolved_absence`. Replaying the same token and decision is idempotent.

The existing `reap-stranded-tasks` cron claims delivery from
`voice_clone_billing.reconciliation_delivery_state`, independently of the clone's failed lifecycle row.
Failed alert delivery returns the billing row to `pending`; an expired `leased` claim is reclaimable
after five minutes, including a crash immediately after the provider-timeout transition. Sample-upload
claims use the same five-minute lease rule, which is longer than the route's lifetime. The
post-provider/pre-coordinate-persistence crash window cannot be made fully idempotent until DashScope
offers a supported deterministic-name lookup or create idempotency key, so an unknown outcome remains
held for human reconciliation and is never auto-refunded.
