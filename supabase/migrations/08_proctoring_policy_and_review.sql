CREATE TABLE IF NOT EXISTS public.proctoring_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID REFERENCES public.exams(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT 'standard',
    policy JSONB NOT NULL DEFAULT '{
      "cameraRequired": true,
      "microphoneRequired": false,
      "mobilePhoneDetection": true,
      "multiplePersonDetection": true,
      "headsetDetection": true,
      "objectDetection": true,
      "facePresence": true,
      "attentionSignals": true,
      "fullscreenRequired": true,
      "tabMonitoring": true,
      "clipboardMonitoring": true,
      "audioSignals": false,
      "automaticAdminAlert": true,
      "humanReviewRequired": true,
      "dryRunEnabled": true,
      "reviewThreshold": 60
    }'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.proctoring_incidents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    exam_id UUID REFERENCES public.exams(id) ON DELETE CASCADE,
    student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
    incident_type TEXT NOT NULL,
    severity TEXT DEFAULT 'MEDIUM',
    confidence NUMERIC DEFAULT 0.0,
    duration_seconds NUMERIC DEFAULT 0,
    status TEXT DEFAULT 'pending_review',
    evidence JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.proctoring_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_id UUID REFERENCES public.proctoring_incidents(id) ON DELETE CASCADE,
    admin_id UUID REFERENCES public.admins(id) ON DELETE SET NULL,
    decision TEXT NOT NULL,
    reason TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.proctoring_model_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_name TEXT NOT NULL,
    model_version TEXT NOT NULL,
    detector_name TEXT NOT NULL,
    confidence_threshold NUMERIC DEFAULT 0.8,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_proctoring_policies_exam_id ON public.proctoring_policies(exam_id);
CREATE INDEX IF NOT EXISTS idx_proctoring_incidents_exam_student ON public.proctoring_incidents(exam_id, student_id);
CREATE INDEX IF NOT EXISTS idx_proctoring_reviews_incident_id ON public.proctoring_reviews(incident_id);
