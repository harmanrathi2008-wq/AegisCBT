-- ==============================================================================
-- Migration 28: Fix persistent_otps Schema & Automatic Cleanup Trigger
-- Eliminates error: column "is_used" does not exist
-- ==============================================================================

-- 1. Ensure all expected columns exist on persistent_otps
ALTER TABLE public.persistent_otps 
  ADD COLUMN IF NOT EXISTS is_used BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS recipient TEXT,
  ADD COLUMN IF NOT EXISTS purpose TEXT DEFAULT 'student_login',
  ADD COLUMN IF NOT EXISTS attempts INT DEFAULT 0,
  ADD COLUMN IF NOT EXISTS resend_count INT DEFAULT 0;

-- 2. Populate recipient from email for any legacy rows
UPDATE public.persistent_otps 
SET recipient = email 
WHERE recipient IS NULL AND email IS NOT NULL;

-- 3. Performance Indexes
CREATE INDEX IF NOT EXISTS idx_persistent_otps_recipient ON public.persistent_otps(recipient);
CREATE INDEX IF NOT EXISTS idx_persistent_otps_is_used ON public.persistent_otps(is_used);
CREATE INDEX IF NOT EXISTS idx_persistent_otps_purpose_recip ON public.persistent_otps(purpose, recipient);

-- 4. Clean & Safe Purge Trigger Function
CREATE OR REPLACE FUNCTION public.clean_expired_persistent_otps()
RETURNS TRIGGER AS $$
BEGIN
  -- Purge all expired OTPs across the table
  DELETE FROM public.persistent_otps 
  WHERE expires_at < NOW() OR is_used = true;
  
  -- Clean existing duplicate active OTPs for this recipient
  IF NEW.recipient IS NOT NULL THEN
    DELETE FROM public.persistent_otps 
    WHERE (recipient = NEW.recipient OR email = NEW.email)
      AND purpose = NEW.purpose 
      AND id != NEW.id;
  ELSE
    DELETE FROM public.persistent_otps 
    WHERE email = NEW.email
      AND purpose = NEW.purpose 
      AND id != NEW.id;
  END IF;
    
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 5. Rebind Trigger
DROP TRIGGER IF EXISTS trigger_clean_expired_otps ON public.persistent_otps;
CREATE TRIGGER trigger_clean_expired_otps
  AFTER INSERT OR UPDATE ON public.persistent_otps
  FOR EACH ROW
  EXECUTE FUNCTION public.clean_expired_persistent_otps();

-- 6. Ensure Permissions for service_role
GRANT ALL ON TABLE public.persistent_otps TO service_role;
