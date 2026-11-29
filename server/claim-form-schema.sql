ALTER TABLE farmers ADD COLUMN IF NOT EXISTS claim_profile JSONB NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS claim_forms (
 case_id TEXT PRIMARY KEY REFERENCES cases(id),
 template TEXT NOT NULL CHECK(template IN ('sbi','icici_lombard')),
 state JSONB NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS claim_form_pdfs (
 document_id UUID PRIMARY KEY REFERENCES case_documents(id),
 bytes BYTEA NOT NULL
);
CREATE INDEX IF NOT EXISTS farmer_identity_evidence ON evidence(case_id, created_at DESC)
 WHERE withdrawn_at IS NULL AND metadata->>'purpose' = 'identity';
