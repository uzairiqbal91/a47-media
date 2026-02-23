---
status: pending
priority: p1
issue_id: "027"
tags: [code-review, security, wizard-overhaul]
dependencies: []
---

# Missing Auth Checks on Angles and Images API Routes

## Problem Statement

The wizard overhaul plan identifies missing auth checks on 3 routes (`/content`, `/storyboard`, `/content/refine`) but misses 2 additional routes that also lack authentication:

1. `/api/runs/[id]/angles/route.ts` — No `getUser()`, no ownership check. Triggers AI generation.
2. `/api/runs/[id]/content/images/route.ts` — No `getUser()`, no ownership check. Writes arbitrary URLs to DB.

These are credit-consuming endpoints that should not be accessible without authentication.

## Findings

- **Source**: Security Sentinel
- `/api/runs/[id]/angles/route.ts`: Zero authentication. Accepts runId from URL, performs AI generation + artifact insertion.
- `/api/runs/[id]/content/images/route.ts`: Zero authentication. Accepts arbitrary `imageUrls` from request body, writes to `content_outputs.generated_image_urls`. No URL validation.
- RLS on `runs` table provides implicit protection (SELECT fails without valid session), but defense-in-depth requires explicit checks.
- Credit deduction in content route uses `createServiceClient()` which bypasses RLS.

## Proposed Solutions

Add to all 5 routes:
```typescript
const supabase = await createClient()
const { data: { user }, error: authError } = await supabase.auth.getUser()
if (authError || !user) {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
// Add to run query:
.eq('publisher_id', user.id)
```

Additionally for images route: validate URLs match Supabase storage hostname.

- **Effort**: Small (20 lines per route, 5 routes)

## Acceptance Criteria

- [ ] All 5 `/api/runs/[id]/*` routes have `getUser()` + ownership check
- [ ] Images route validates URL hostnames
- [ ] Plan pre-implementation checklist updated to include all 5 routes

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-02-23 | Created from /workflows:review | Plan's security checklist was incomplete — 2 routes missed |
