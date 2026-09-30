# ENG-885: Local Testing for External User Allowlist

## Prerequisites

1. Migration applied: `supabase/migrations/20260928_01_external_workspace_allowlist.sql`
2. Local Supabase running: `npm run supabase:start` or equivalent
3. Test user account created and logged in

## Quick Setup

### 1. Verify Migration Applied

```bash
psql $DATABASE_URL -c "SELECT EXISTS (
  SELECT FROM information_schema.tables 
  WHERE table_schema = 'public' 
  AND table_name = 'external_workspace_allowlist'
) as table_exists;"
```

Should return `table_exists | t`.

### 2. Get Test User Email and Workspace ID

```sql
-- Get user email (logged in as "Taza Khabar")
SELECT id, email FROM auth.users ORDER BY created_at DESC LIMIT 5;

-- Get workspace ID
SELECT id, name, created_by FROM public.client_workspaces ORDER BY created_at DESC LIMIT 5;
```

### 3. Insert Allowlist Entry

**Important**: Email is normalized (lowercase + trimmed) via CHECK constraint, so insert exactly as shown:

```sql
-- Replace with actual values from step 2
INSERT INTO public.external_workspace_allowlist (email, workspace_id, notes)
VALUES (
  'taza@example.com',  -- Use LOWERCASE email from auth.users
  'workspace-uuid-here',  -- From client_workspaces.id
  'Local testing - ENG-885'
)
ON CONFLICT (email, workspace_id) DO NOTHING;
```

### 4. Verify Allowlist Entry

```sql
-- Check the RPC works (should return workspace_id)
SELECT * FROM public.get_allowlisted_workspaces('taza@example.com');

-- Check raw table
SELECT email, workspace_id, created_at 
FROM public.external_workspace_allowlist 
WHERE email = 'taza@example.com';
```

### 5. Test in Browser

1. Restart dev server if needed: `npm run dev`
2. Log in as the external user ("Taza Khabar")
3. Navigate to `/dashboard`
4. **Expected**: Mission Control link should appear in sidebar navigation
5. Click Mission Control → should see only the allowlisted workspace(s)

## Troubleshooting

### Mission Control Not Showing

**Check 1**: Verify user email matches allowlist

```sql
-- Compare emails (must match exactly, case-insensitive)
SELECT 
  u.email as user_email,
  a.email as allowlist_email,
  a.workspace_id
FROM auth.users u
LEFT JOIN external_workspace_allowlist a ON LOWER(TRIM(u.email)) = a.email
WHERE u.id = 'user-id-here';
```

**Check 2**: Verify RPC permissions

`get_allowlisted_workspaces` and `is_workspace_allowlisted` are `SECURITY DEFINER` and take any email. EXECUTE is `service_role` only. `anon` and `authenticated` must get permission denied. Run the lookup as `service_role` (the app’s server client), not with the public key.

```sql
SET ROLE anon;
SELECT * FROM public.get_allowlisted_workspaces('test@example.com'); -- permission denied
RESET ROLE;

SET ROLE service_role;
SELECT * FROM public.get_allowlisted_workspaces('test@example.com');
RESET ROLE;
```

**Check 3**: Verify user is NOT staff

```sql
SELECT is_staff FROM public.publishers WHERE id = 'user-id-here';
-- Should return false for external users
```

If `is_staff = true`, the user is staff and doesn't need the allowlist.

### Do not probe the allowlist from the browser

Do not call `get_allowlisted_workspaces` from the browser or from `createClient()` (the anon key). The dashboard layout’s `supabase` client is that key. Server code loads the allowlist through `createServiceClient()` in `listStaffClientWorkspaces` and `resolveWorkspaceActor`.

## Quick SQL Script for Common Case

```sql
-- One-liner to allowlist current user for their own workspace
-- (Assumes user created a workspace and you want to test external access)
WITH current_user AS (
  SELECT id, email FROM auth.users WHERE email = 'taza@example.com'
),
user_workspace AS (
  SELECT id FROM client_workspaces WHERE created_by = (SELECT id FROM current_user) LIMIT 1
)
INSERT INTO external_workspace_allowlist (email, workspace_id, notes)
SELECT 
  (SELECT email FROM current_user),
  (SELECT id FROM user_workspace),
  'Auto-allowlisted for testing'
WHERE EXISTS (SELECT 1 FROM user_workspace)
ON CONFLICT (email, workspace_id) DO NOTHING;
```

## Cleanup

Remove test allowlist entries:

```sql
DELETE FROM public.external_workspace_allowlist 
WHERE notes LIKE '%testing%' OR notes LIKE '%ENG-885%';
```
