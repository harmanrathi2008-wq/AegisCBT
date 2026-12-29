-- ==============================================================================
-- HRTA — Unified Subjective Answer System Migration
-- Adds max_images & model_answer to questions, creates token revocation table
-- ==============================================================================

-- 1. Extend questions table to store maximum allowed handwritten uploads and grading rubric
ALTER TABLE questions 
  ADD COLUMN IF NOT EXISTS max_images INTEGER DEFAULT 5,
  ADD COLUMN IF NOT EXISTS model_answer TEXT;

-- 2. Optional: Add last_activity_at to exam_results for tracking
ALTER TABLE exam_results
  ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ DEFAULT NOW();

-- 3. Index for fast question retrieval by exam and question type
CREATE INDEX IF NOT EXISTS idx_questions_exam_subjective 
  ON questions(exam_id, question_type);

-- 4. Create short-lived QR upload session token revocations table
CREATE TABLE IF NOT EXISTS subjective_session_revocations (
  jti VARCHAR(64) PRIMARY KEY,
  attempt_id VARCHAR(64) NOT NULL,
  exam_id VARCHAR(64),
  student_id VARCHAR(64),
  revoked_at TIMESTAMPTZ DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

-- 5. Create performance indexes for instant session revocation checks
CREATE INDEX IF NOT EXISTS idx_subj_revocations_attempt 
  ON subjective_session_revocations(attempt_id);

CREATE INDEX IF NOT EXISTS idx_subj_revocations_jti 
  ON subjective_session_revocations(jti);

-- 6. Enable Row Level Security (RLS) on revocations table
ALTER TABLE subjective_session_revocations ENABLE ROW LEVEL SECURITY;

-- 7. Safe idempotent RLS policy creation
DO $$ 
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies 
        WHERE tablename = 'subjective_session_revocations' 
        AND policyname = 'Allow read access to subjective revocations'
    ) THEN
        DROP POLICY IF EXISTS "Allow read access to subjective revocations" ON subjective_session_revocations;
        CREATE POLICY "Allow read access to subjective revocations"
        ON subjective_session_revocations FOR SELECT
        USING (true);
    END IF;
END $$;

-- 8. Grant necessary permissions (strictly service_role; never anon)
GRANT ALL ON TABLE subjective_session_revocations TO postgres, service_role;
REVOKE ALL ON TABLE subjective_session_revocations FROM anon, authenticated;
