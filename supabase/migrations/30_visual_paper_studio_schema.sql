-- ============================================================
-- HRTA Migration 30: Visual Paper Studio Storage & Schema
-- ============================================================

-- 1. Exams Table: Source PDF Cloudinary Link & Studio Resume State
ALTER TABLE public.exams 
ADD COLUMN IF NOT EXISTS source_pdf_url TEXT DEFAULT NULL;

ALTER TABLE public.exams 
ADD COLUMN IF NOT EXISTS source_pdf_state JSONB DEFAULT NULL;

-- 2. Questions Table: Cropped Question Photo, Solution & Order Index
ALTER TABLE public.questions 
ADD COLUMN IF NOT EXISTS image_url TEXT DEFAULT NULL;

ALTER TABLE public.questions 
ADD COLUMN IF NOT EXISTS solution TEXT DEFAULT NULL;

ALTER TABLE public.questions 
ADD COLUMN IF NOT EXISTS order_index INT DEFAULT 0;

-- 3. Fast Indexing for question sequence rendering
CREATE INDEX IF NOT EXISTS idx_questions_exam_order 
ON public.questions(exam_id, order_index);
