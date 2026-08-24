# News research posture schema pre-deploy gate

The application unconditionally writes and reads `public.news.research_posture`. Vercel does not apply Supabase migrations, so application deployment is blocked until an authorized database operator applies `supabase/migrations/20260812_news_research_posture.sql` and proves the live schema is ready.

## Release checklist

- [ ] Apply `20260812_news_research_posture.sql` to the target Supabase project before merging or pushing application code to the auto-deploying branch.
- [ ] Set `A47_TARGET_DATABASE_URL` to a direct Postgres connection string for that exact target.
- [ ] Run the read-only catalog probe:

  ```bash
  psql "$A47_TARGET_DATABASE_URL" --set=ON_ERROR_STOP=1 --file=scripts/compliance/news-research-posture-predeploy.sql
  ```

- [ ] Require exit code `0` and the notice `PASS: public.news.research_posture schema dependency is ready`.
- [ ] Record the target project reference, UTC timestamp, operator, command, and complete output in the release evidence.
- [ ] Only then release the application commit that reads/writes the column.

## Hard release block

Do not deploy when the probe fails, credentials are unavailable, the target cannot be identified, or evidence is missing. A migration file in Git or a migration-history row is not proof of live schema state; the probe reads `information_schema.columns` and `pg_constraint` directly.

The required live contract is:

- `public.news.research_posture` exists as nullable `text`;
- validated CHECK constraint `news_research_posture_check` exists;
- the constraint permits only `NULL`, `evergreen`, or `current_news`.

This runbook does not authorize applying the migration. Application rollback comes first if deployment order is violated; the nullable column can remain safely in place.
