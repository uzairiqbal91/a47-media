#!/usr/bin/env bash
# ENG-548 — give the STAGING smoke-test workspace a confirmed 600-800 word band.
#
# Without one the feature cannot be exercised on a preview at all: no band means no override to
# notice and `article_length: not_applicable` on every receipt. Staging holds one synthetic operator
# and no client data by design (docs/runbooks/preview-smoke-test.md), so nothing here touches a real
# client — and the aws-0 guard refuses anything that is not staging.
set -euo pipefail
DSN="$(grep -E '^SUPABASE_STAGING_DB_URL=' .env.local | head -1 | cut -d= -f2- | tr -d '"'"'"'')"
case "$DSN" in *aws-0-*) : ;; *) echo "REFUSING: not the staging cluster" >&2; exit 1 ;; esac

psql "$DSN" -v ON_ERROR_STOP=1 <<'SQL'
update lens_versions lv
   set writer_article_min_words = 600,
       writer_article_max_words = 800,
       writer_target_article_words = 700
  from lenses l, client_workspaces w
 where lv.lens_id = l.id
   and l.client_workspace_id = w.id
   and w.name = 'Preview Smoke Test'
   and lv.is_current
   and lv.lens_type = 'master';

select w.name,
       lv.writer_article_min_words as min,
       lv.writer_article_max_words as max,
       lv.writer_target_article_words as target
  from lens_versions lv
  join lenses l on l.id = lv.lens_id
  join client_workspaces w on w.id = l.client_workspace_id
 where w.name = 'Preview Smoke Test' and lv.is_current and lv.lens_type = 'master';
SQL
