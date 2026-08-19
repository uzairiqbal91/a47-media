# Voice clone private-storage rollout

This is an expand/migrate/contract rollout. Do not combine the phases: the additive phase keeps the
old application usable, while the finalizer deliberately removes the old browser write surface.

## Phase 1: expand (rollback remains open)

1. Apply every public migration through
   `20260818000600_voice_clone_billing_ledger.sql`. A fresh replay must pass before promotion.
   These migrations add compatible defaults; they do not revoke the legacy `cloned_voices` grants.
2. Apply `supabase/infrastructure/20260818_ensure_voice_clone_samples_bucket.sql` through the
   infrastructure lane. Confirm `voice-clone-samples.public = false` and its 10 MiB limit. This file
   is additive and intentionally leaves the three legacy `voice-samples` policies in place.
3. Start a maintenance window at the ingress: reject `POST /api/voices` and
   `DELETE /api/voices/*`, but leave reads available. Wait until this query returns zero:

   ```sql
   SELECT count(*)
   FROM public.cloned_voices
   WHERE status IN ('registering', 'deleting');
   ```

   Keep this write freeze through Phase 3. It is what makes the manifest a complete snapshot; do not
   rely on offset pagination or a best-effort second scan.

## Phase 2: migrate the frozen sample set

Use one protected local manifest path for all three commands. The prepare command creates the file
with exclusive-create semantics, so it refuses to overwrite an earlier snapshot.

```bash
npx tsx scripts/migrate-voice-clone-samples.ts --manifest ./voice-clone-samples.manifest.json
npx tsx scripts/migrate-voice-clone-samples.ts --manifest ./voice-clone-samples.manifest.json --apply
npx tsx scripts/migrate-voice-clone-samples.ts --manifest ./voice-clone-samples.manifest.json --delete-source
```

Archive the manifest and command output in the restricted deployment record. Record the printed
`manifestId`, entry count, copied/verified count, and deleted count. `--apply` must consume the exact
manifest produced by prepare; it verifies SHA-256 and byte length, refuses to overwrite a mismatched
destination, and safely resumes when the destination already matches. `--delete-source` verifies the
private destination (and any remaining source) from the same manifest, so it still works if a database
row was deleted after copying.

Run `--apply` and `--delete-source` again with the same manifest. The second apply must copy zero and
verify every entry; the second deletion must delete zero. Then require both database gates:

```sql
SELECT count(*) AS legacy_rows
FROM public.cloned_voices
WHERE ref_audio_path IS NOT NULL
  AND ref_audio_bucket <> 'voice-clone-samples';

SELECT count(*) AS active_mutations
FROM public.cloned_voices
WHERE status IN ('registering', 'deleting');
```

Both values must be zero. A count mismatch, manifest-integrity error, checksum mismatch, generic
storage 404, missing bucket, or gateway error stops the rollout. Never delete a source manually to
make a gate pass.

## Phase 3: deploy and contract

1. Deploy the new application while the write freeze remains. It reads both `voice-samples` and
   `voice-clone-samples`, but every new clone write targets the private bucket and all clone-table
   mutations use service credentials.
2. Exercise stock selection, script editing, clone listing/signing, and generation retry. The write
   freeze means the smoke test must not create or delete a clone yet.
3. Re-run both SQL gates above. Apply
   `supabase/infrastructure/20260818_finalize_voice_clone_security.sql`. Its atomic gate takes an
   exclusive clone-table lock, verifies the private bucket and quiescence, then drops legacy storage
   and table policies and revokes `PUBLIC`, `anon`, and `authenticated` access.
4. Verify browser roles have no `cloned_voices` privileges, service role retains access, and all
   voice-clone billing RPCs are service-only. Only then remove the ingress write freeze and complete a
   single end-to-end clone canary.

## Rollback

Before the finalizer, rollback is: keep the write freeze, redeploy the previous application, verify
the legacy grants/policies still exist, then remove the freeze. The compatible column defaults let the
previous app continue using `voice-samples`.

Do not deploy the previous application after the finalizer. That would restore code that depends on
browser grants and public sample storage. Keep maintenance active and roll forward with the current
application. If an incident commander explicitly chooses a legacy rollback, treat it as a separate
security migration: restore the four owner-scoped table policies, table grants, and three
owner-path-scoped storage policies in one reviewed transaction, copy every private-only sample back to
the legacy bucket, verify it, and only then deploy the old application. Reapply the complete migrate
and finalizer sequence before reopening normal traffic; restored direct writes are never an acceptable
steady state.
