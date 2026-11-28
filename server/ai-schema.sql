BEGIN;
ALTER TABLE farmers ADD COLUMN IF NOT EXISTS language_selected BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE farmers ADD COLUMN IF NOT EXISTS intro_sent BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE farmers ADD COLUMN IF NOT EXISTS onboarding_pending BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS ai_suggestions (
    id UUID PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id),
    actor TEXT NOT NULL,
    case_version INTEGER NOT NULL,
    source_text TEXT NOT NULL,
    result JSONB NOT NULL,
    evidence_id UUID REFERENCES evidence(id),
    source_id TEXT REFERENCES inbox(id),
    state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_suggestions_case ON ai_suggestions(case_id,created_at DESC);
ALTER TABLE inbox ADD COLUMN IF NOT EXISTS ai_plan JSONB;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS language TEXT;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS localized_body TEXT;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS localized_language TEXT;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS speech_requested BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS speech_path TEXT;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS media_id TEXT;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS text_message_id TEXT;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS speech_error TEXT;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS interactive_message_id TEXT;
COMMIT;
