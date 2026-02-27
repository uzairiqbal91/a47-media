---
title: "n8n Webhook 404 - Incorrect Table Name (content_runs vs runs)"
category: database-issues
severity: critical
components:
  - /src/app/api/webhook/n8n-images/route.ts
symptoms:
  - "Carousel graphic generation fails with 404 error"
  - "Console shows: POST /api/webhook/n8n-images 404"
  - "Error response: {success: false, error: 'Run not found'}"
tags:
  - database
  - webhook
  - table-schema
  - n8n-integration
  - supabase
stack: Next.js 14, Supabase, n8n
date_solved: 2026-02-27
---

# n8n Webhook 404 - Incorrect Table Name (content_runs vs runs)

## Problem

Carousel graphic generation failed for all users. When Step 6 triggered the n8n webhook, the console showed:

```
POST http://localhost:3000/api/webhook/n8n-images 404 (Not Found)
[n8n Webhook] API failed: 404 {success: false, error: 'Run not found'}
```

The text content generation route (`/api/runs/[id]/content`) worked fine, but the separate webhook proxy route for n8n image generation always returned "Run not found".

## Investigation

1. Checked the webhook route at `/src/app/api/webhook/n8n-images/route.ts`
2. Found the ownership verification query on line 35 references `.from('content_runs')`
3. Queried `information_schema.tables` in Supabase -- no table named `content_runs` exists
4. Confirmed the actual table is named `runs` (used correctly in all other routes)
5. Supabase returns empty results for non-existent tables rather than throwing errors, so the query silently failed and the code treated it as "not found"

## Root Cause

The webhook route queried a non-existent table `content_runs` instead of the correct `runs` table. Because Supabase doesn't throw errors for queries against non-existent tables (it returns empty results), the ownership check always failed silently, returning a 404 to every request.

```typescript
// BEFORE (broken) - line 35
const { data: run } = await supabase
  .from('content_runs')  // table doesn't exist
  .select('id')
  .eq('id', payload.runId)
  .eq('publisher_id', user.id)
  .single()
```

## Solution

One-line fix -- change the table name from `content_runs` to `runs`:

```typescript
// AFTER (fixed) - line 35
const { data: run } = await supabase
  .from('runs')  // correct table name
  .select('id')
  .eq('id', payload.runId)
  .eq('publisher_id', user.id)
  .single()
```

## Prevention

- **Use generated TypeScript types**: `npx supabase gen types typescript` catches table name typos at build time
- **Store table names as constants**: Prevents copy-paste typos across routes
- **Check Supabase error field**: Always check `result.error` alongside `result.data` -- don't treat empty results as the only failure mode
- **Integration tests**: Query against a seeded database in CI -- a spike in 404s from specific endpoints signals schema mismatches

## Related

- [Publishers table column mismatch](../logic-errors/publishers-table-column-mismatch-silent-failure.md) -- same pattern of silent Supabase query failures
- [Wizard backend schema mismatch](../integration-issues/wizard-backend-schema-mismatch-and-execution-flow.md) -- schema-first development patterns
- [N8N Integration docs](/docs/N8N-INTEGRATION.md) -- full n8n webhook architecture reference
