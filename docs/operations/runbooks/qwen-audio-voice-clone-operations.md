# Qwen-Audio voice-clone operations

**Status: NO-GO — not released.** The live pilot, approved Qwen-Audio creation price, endpoint/output-host confirmation, and staging verification are outstanding. Do not enable new Qwen-Audio creation until the evidence record in [dashscope-qwen-audio-voice-cloning-pilot.md](../reference/dashscope-qwen-audio-voice-cloning-pilot.md) has a dated GO decision.

## Immediate creation rollback

Set the server-side environment variable for the affected Vercel deployment to:

```text
QWEN_AUDIO_VOICE_CLONING_ENABLED=false
```

Redeploy that environment and confirm the deployment has the new value. This changes **new
creation only**: `POST /api/voices` returns to the legacy `qwen_tts_legacy` adapter. Do
not remove the migration, delete Qwen-Audio rows, change bucket policy, or alter stored
adapter/model bindings as part of rollback.

Ready legacy and ready Qwen-Audio rows remain synthesizable because the server selects their
stored adapter. A false flag is therefore not a rollback of existing voices.

## Read-only pending-clone triage

Use a service-role SQL session or the restricted Supabase SQL console. Do not put private
sample paths, signed URLs, provider IDs, or raw provider errors in tickets or chat.

```sql
SELECT
  id,
  publisher_id,
  provider_adapter,
  status,
  provider_status,
  voice_clone_billing_id,
  created_at,
  updated_at
FROM public.cloned_voices
WHERE provider_adapter = 'qwen_audio'
  AND status = 'registering'
ORDER BY updated_at ASC, id ASC;
```

Interpret `provider_status` as follows:

| Status | Meaning | Operator action |
| --- | --- | --- |
| `deploying` | Provider is still preparing the voice. | Leave the reservation in place; let the refresh route or reaper poll. |
| `ok` | Provider accepted the voice. | Let the existing commit flow settle the reservation exactly once. |
| `rejected` | Provider rejected the sample. | Let the existing cleanup/release flow delete owned resources and release the reservation. |
| `unknown` or no confirmable status | Provider outcome is not safely known. | Preserve the reservation and follow reconciliation below. |

## Safe recovery: invoke the existing reaper

The scheduled `reap-stranded-tasks` job already runs every five minutes. Prefer waiting for
that job. For an authorised incident response, trigger the deployed endpoint once with the
environment's `CRON_SECRET`; never echo the secret, put it in shell history, or substitute a
production host while testing a non-production environment.

```bash
curl --fail-with-body \
  -H "Authorization: Bearer ${CRON_SECRET}" \
  "${PUBLIC_BASE_URL}/api/cron/reap-stranded-tasks"
```

Inspect the JSON counters and server logs, then re-run the read-only query. The reaper owns
the compare-and-set leases, provider-status polling, provider/sample cleanup, and ledger RPC
transitions. Do **not** issue ad-hoc `UPDATE` statements against `cloned_voices`,
`voice_clone_billing`, credits, or the service-only billing RPCs. A repeated manual call is
not a substitute for investigating a failed cleanup or reconciliation alert.

## Unconfirmed provider outcome and reconciliation

If DashScope cannot confirm a provider status, a request times out, or status polling fails:

1. Keep the clone reservation intact. Never mark it ready, debit it, refund it, delete it, or
   retry enrollment by hand.
2. Run the existing reaper once only if its normal interval is not appropriate for the
   incident. Its unknown-outcome path uses the existing reconciliation alert flow.
3. Check the `voice_clone_provider_reconciliation` alert and follow
   [voice-clone-provider-reconciliation.md](voice-clone-provider-reconciliation.md). That
   runbook uses the immutable billing identity and a service-only, token-claimed resolution;
   it is the only path for confirmed provider existence or absence.
4. Escalate to DashScope support with the restricted provider coordinates from the approved
   operator channel. Do not copy those coordinates into browser-visible systems, logs, or
   this runbook.

## Adapter and retirement rules

- Historical `qwen_tts_legacy` rows are permanent legacy records. Never automatically
  re-enrol, rebill, delete, or change their adapter/model to Qwen-Audio.
- After the legacy enrollment protocol retires, leave legacy rows readable and synthesizable
  through their stored adapter. Disable or remove only **new legacy creation** through a
  separately reviewed migration; do not bulk-convert historical rows.
- Qwen-Audio release rollback always means `QWEN_AUDIO_VOICE_CLONING_ENABLED=false` and
  preserves ready rows for both adapters. Schema and dual-adapter synthesis stay in place.

## Staging and production gates — not yet performed

Before enabling Qwen-Audio creation in any environment, record all of the following in the
pilot document:

1. A disposable consented pilot proves the Singapore registration protocol, a private signed
   URL fetch within its ten-minute lifetime, terminal status, synthesis output contract, and
   provider deletion.
2. The provider's actual registration and synthesis cost yields a named, dated whole-credit
   approval. The legacy two-credit price is not Qwen-Audio approval.
3. The approved endpoint and all provider output hosts are confirmed against the deployed
   network/CSP policy without widening private storage access.
4. In staging with the flag `false`, one new clone still uses the unchanged legacy request.
   With the flag `true`, one disposable Qwen-Audio clone reaches ready, synthesizes, and has
   exactly one final debit; then it is deleted.
5. Set the flag back to `false` and prove that new creation is legacy while ready voices of
   both stored adapters still synthesize. Confirm the private sample bucket policy is
   unchanged.

Run the focused test suite and `npm run build` before a production release. None of these
gates has been run by this migration task.
