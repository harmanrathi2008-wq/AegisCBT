-- ==============================================================================
-- HRTA SHIELD MIGRATION 27: STUDENT APPLICATIONS & DIRECT EXAM ACCESS PATCH
-- Run this in Supabase Dashboard -> SQL Editor
-- ==============================================================================

-- 1. Ensure direct access and bypass columns exist on personal_assignments
ALTER TABLE IF EXISTS public.personal_assignments 
  ADD COLUMN IF NOT EXISTS direct_access BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS bypass_secret_code BOOLEAN DEFAULT false;

-- 2. Ensure direct access column exists on exam_late_requests
ALTER TABLE IF EXISTS public.exam_late_requests 
  ADD COLUMN IF NOT EXISTS direct_access BOOLEAN DEFAULT false;

-- 3. Ensure student_applications has assigned_batch_id and created_student_id
DO $$ 
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'student_applications' AND column_name = 'assigned_batch_id'
  ) THEN
    ALTER TABLE public.student_applications ADD COLUMN assigned_batch_id UUID REFERENCES public.batches(id) ON DELETE SET NULL;
  END IF;
  
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'student_applications' AND column_name = 'created_student_id'
  ) THEN
    ALTER TABLE public.student_applications ADD COLUMN created_student_id UUID REFERENCES public.students(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 4. Automatic cleanup trigger for persistent_otps:
-- Automatically purges expired OTPs whenever a new OTP is inserted or updated
CREATE OR REPLACE FUNCTION public.clean_expired_persistent_otps()
RETURNS TRIGGER AS $$
BEGIN
  -- Delete all expired OTPs across the table
  DELETE FROM public.persistent_otps 
  WHERE expires_at < NOW();
  
  -- Delete any prior OTPs for the same recipient and purpose so only 1 active exists
  DELETE FROM public.persistent_otps 
  WHERE recipient = NEW.recipient 
    AND purpose = NEW.purpose 
    AND id != NEW.id;
    
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trigger_clean_expired_otps ON public.persistent_otps;
CREATE TRIGGER trigger_clean_expired_otps
  AFTER INSERT OR UPDATE ON public.persistent_otps
  FOR EACH ROW
  EXECUTE FUNCTION public.clean_expired_persistent_otps();

-- 5. Grant necessary permissions to service_role
GRANT ALL ON TABLE public.student_applications TO service_role;
GRANT ALL ON TABLE public.personal_assignments TO service_role;
GRANT ALL ON TABLE public.exam_late_requests TO service_role;
