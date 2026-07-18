-- Prevent authenticated users from modifying their own full_platform_access flag.
-- Only service_role (admin) can update this column.
CREATE OR REPLACE FUNCTION prevent_self_update_full_platform_access()
RETURNS TRIGGER AS $$
BEGIN
  -- Allow if the value isn't changing
  IF OLD.full_platform_access = NEW.full_platform_access THEN
    RETURN NEW;
  END IF;
  -- Block if called by an authenticated user (not service_role)
  IF current_setting('request.jwt.claim.role', true) = 'authenticated' THEN
    RAISE EXCEPTION 'Cannot modify full_platform_access';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_protect_full_platform_access
  BEFORE UPDATE ON publishers
  FOR EACH ROW
  EXECUTE FUNCTION prevent_self_update_full_platform_access();
