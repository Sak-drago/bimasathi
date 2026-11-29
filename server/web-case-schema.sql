-- Additive bridge: browser reports use the existing cases/evidence/consent system.
ALTER TABLE access_tokens DROP CONSTRAINT IF EXISTS access_tokens_purpose_check;
ALTER TABLE access_tokens ADD CONSTRAINT access_tokens_purpose_check CHECK(purpose IN ('portal','capture','document','connect'));
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS text_parts JSONB NOT NULL DEFAULT '[]';
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS delivery_receipts JSONB NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS web_case_requests (
    request_id UUID PRIMARY KEY,
    principal TEXT NOT NULL,
    case_id TEXT NOT NULL REFERENCES cases(id),
    payload_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS web_evidence_requests (
    request_id UUID PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id),
    evidence_id UUID NOT NULL REFERENCES evidence(id),
    payload_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS web_case_drafts (
    draft_id UUID PRIMARY KEY,
    principal TEXT NOT NULL,
    case_id TEXT NOT NULL REFERENCES cases(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
