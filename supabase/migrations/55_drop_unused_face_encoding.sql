-- ==============================================================================
-- MIGRATION 55: DROP UNUSED `students.face_encoding` COLUMN
-- ==============================================================================
-- Removes legacy dead column `face_encoding JSONB` declared in Migration 05.
-- AegisCBT stores only live snapshot references for human invigilator review
-- and does not extract, store, or match facial biometric templates/encodings.
-- ==============================================================================

ALTER TABLE IF EXISTS public.students
  DROP COLUMN IF EXISTS face_encoding;
