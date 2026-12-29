-- Migration 59: Cryptographic HMAC integrity seal column for published/submitted exam results
ALTER TABLE IF EXISTS public.exam_results
  ADD COLUMN IF NOT EXISTS result_seal_hmac TEXT;
