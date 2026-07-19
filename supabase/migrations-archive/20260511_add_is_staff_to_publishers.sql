-- Add is_staff flag to publishers table.
-- Staff users gain access to internal-only surfaces such as /dashboard/clients
-- (the Clients section + House Lens pipeline). All new sign-ups default to
-- false; existing users remain false until explicitly promoted by an admin
-- via the SQL editor / service-role connection.

ALTER TABLE publishers
  ADD COLUMN IF NOT EXISTS is_staff boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN publishers.is_staff IS
  'When true, the user is an A47 staff member and can access internal-only '
  'surfaces such as /dashboard/clients (Clients section + House Lens pipeline). '
  'Defaults to false. Only service_role can flip this column — a BEFORE UPDATE '
  'trigger blocks the authenticated role.';

-- Prevent authenticated users from modifying their own is_staff flag.
-- Only service_role (admin) can update this column.
CREATE OR REPLACE FUNCTION prevent_self_update_is_staff()
RETURNS TRIGGER AS $$
BEGIN
  -- Allow if the value isn't changing
  IF OLD.is_staff = NEW.is_staff THEN
    RETURN NEW;
  END IF;
  -- Block if called by an authenticated user (not service_role)
  IF current_setting('request.jwt.claim.role', true) = 'authenticated' THEN
    RAISE EXCEPTION 'Cannot modify is_staff';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_protect_is_staff ON publishers;
CREATE TRIGGER trg_protect_is_staff
  BEFORE UPDATE ON publishers
  FOR EACH ROW
  EXECUTE FUNCTION prevent_self_update_is_staff();

-- SQL helper: is_staff(uid) — returns true iff the given publisher row has
-- is_staff = true. Returns false for unknown uuids. STABLE so PostgREST /
-- RLS policies can safely call it per row.
CREATE OR REPLACE FUNCTION is_staff(uid uuid)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE((SELECT is_staff FROM publishers WHERE id = uid), false)
$$;
