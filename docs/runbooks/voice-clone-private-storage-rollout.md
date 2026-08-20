# Voice clone private-storage rollout

This is a two-phase expand/contract rollout. Keep the legacy source objects until the rollback window expires. Do not combine application deployment, security finalization, and source deletion.

## Phase 1: freeze, copy, and deploy dual-read

1. Apply public migrations through `20260820000000_voice_clone_residual_hardening.sql`, then apply `supabase/infrastructure/20260818_ensure_voice_clone_samples_bucket.sql`. Stop unless this probe returns exactly one private 10 MiB bucket:

   ```sql
   SELECT id, public, file_size_limit
   FROM storage.buckets
   WHERE id = 'voice-clone-samples'
     AND public = false
     AND file_size_limit = 10485760;
   ```

2. Enable the API maintenance gate for clone creation/deletion and apply `supabase/infrastructure/20260820_freeze_voice_clone_writes.sql`. This database grant freeze is mandatory: an API-only gate does not stop an authenticated browser from writing `cloned_voices` directly. Keep reads and service-role application traffic available. Stop unless both probes return zero:

   ```sql
   SELECT count(*) AS active_mutations
   FROM public.cloned_voices
   WHERE status IN ('registering', 'deleting');

   SELECT has_table_privilege('authenticated', 'public.cloned_voices', 'INSERT')::int
        + has_table_privilege('authenticated', 'public.cloned_voices', 'UPDATE')::int
        + has_table_privilege('authenticated', 'public.cloned_voices', 'DELETE')::int
     AS authenticated_write_privileges;
   ```

3. Prepare and apply one immutable manifest. Store the file and command output in the restricted deployment record. The manifest binds every clone ID, owner ID, source/destination coordinate, byte length, content type, and object SHA-256. Any owner/path mismatch, missing row, malformed coordinate, checksum mismatch, generic Storage error, or count mismatch stops the rollout.

   ```bash
   npx tsx scripts/migrate-voice-clone-samples.ts --manifest ./voice-clone-samples.manifest.json
   npx tsx scripts/migrate-voice-clone-samples.ts --manifest ./voice-clone-samples.manifest.json --apply
   npx tsx scripts/migrate-voice-clone-samples.ts --manifest ./voice-clone-samples.manifest.json --apply
   ```

   The second apply must copy zero and verify every entry. Do not run `--delete-source` in this phase.

4. Deploy the dual-read/private-write application while both write freezes remain. Verify clone listing and signed sample playback from both buckets, stock/clone selection, generation, and safe retry. Then require zero legacy-bound rows:

   ```sql
   SELECT count(*) AS legacy_rows
   FROM public.cloned_voices
   WHERE ref_audio_path IS NOT NULL
     AND ref_audio_bucket <> 'voice-clone-samples';
   ```

5. Apply `supabase/infrastructure/20260818_finalize_voice_clone_security.sql`. It locks the table, repeats the bucket/migration/quiescence gates, removes legacy browser policies, and revokes all clone-table access from `PUBLIC`, `anon`, and `authenticated`. Remove the API maintenance gate, run one end-to-end clone canary, and begin a seven-day rollback window. Keep every legacy source object intact for all seven days.

## Phase 2: cleanup after rollback expiry

After seven complete days with healthy billing, reconciliation, signed playback, and clone-generation probes, obtain explicit deletion authority and run:

```bash
npx tsx scripts/migrate-voice-clone-samples.ts --manifest ./voice-clone-samples.manifest.json --delete-source
npx tsx scripts/migrate-voice-clone-samples.ts --manifest ./voice-clone-samples.manifest.json --delete-source
```

The first pass must delete no more than the manifest entry count; the second must delete zero. Each entry is re-bound to its current clone owner/path and its private destination is checksum-verified immediately before deleting the exact manifest source coordinate.

## Stop conditions

Stop with maintenance enabled for any non-zero gate, missing or changed row, ownership/path mismatch, manifest-integrity failure, checksum mismatch, provider/billing reconciliation row, unexpected Storage response, failed canary, or privilege probe that differs from the expected state. Never edit a row or delete an object merely to make a gate pass.

## Rollback

Before finalization, redeploy the prior application, run `supabase/infrastructure/20260820_restore_voice_clone_writes.sql`, verify the four owner-scoped table policies and three owner-path Storage policies still exist, then remove the API maintenance gate. No object restoration is needed because legacy sources were retained.

After finalization but before source cleanup, keep maintenance active and roll forward when possible. If the incident commander explicitly chooses legacy rollback, restore the reviewed owner-scoped grants/policies and deploy the prior application; object restoration is still unnecessary.

After source cleanup, legacy rollback additionally requires restoration from the immutable manifest. With explicit authority, run the restoration twice; the second pass must restore zero and verify every entry:

```bash
npx tsx scripts/migrate-voice-clone-samples.ts --manifest ./voice-clone-samples.manifest.json --restore-source
npx tsx scripts/migrate-voice-clone-samples.ts --manifest ./voice-clone-samples.manifest.json --restore-source
```

The command copies each checksum-verified private destination back to its exact legacy coordinate with `upsert: false`, then verifies byte length and SHA-256. Restore grants/policies in one reviewed transaction, deploy the prior application, and run a legacy playback canary before reopening writes.
