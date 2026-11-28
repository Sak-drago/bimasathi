-- All application data is stored in our own PostgreSQL instance.
BEGIN;
CREATE TABLE IF NOT EXISTS farmers (
    phone TEXT PRIMARY KEY,
    display_name TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'hi',
    bot_active_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS cases (
    id TEXT PRIMARY KEY,
    farmer_phone TEXT NOT NULL REFERENCES farmers(phone),
    status TEXT NOT NULL DEFAULT 'Draft',
    step TEXT NOT NULL DEFAULT 'story',
    fields JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS cases_farmer ON cases(farmer_phone, created_at DESC);
ALTER TABLE farmers ADD COLUMN IF NOT EXISTS active_case_id TEXT REFERENCES cases(id);
CREATE TABLE IF NOT EXISTS inbox (
    id TEXT PRIMARY KEY,
    sender TEXT NOT NULL REFERENCES farmers(phone),
    payload JSONB NOT NULL,
    transcript TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','done','failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_at TIMESTAMPTZ,
    error_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS inbox_pending ON inbox(status, available_at, created_at);
ALTER TABLE inbox ADD COLUMN IF NOT EXISTS voice_error_code TEXT;
CREATE TABLE IF NOT EXISTS outbox (
    id BIGSERIAL PRIMARY KEY,
    source_id TEXT NOT NULL UNIQUE REFERENCES inbox(id),
    recipient TEXT NOT NULL REFERENCES farmers(phone),
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','sent','failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_at TIMESTAMPTZ,
    meta_message_id TEXT UNIQUE,
    delivery_status TEXT,
    error_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox(status, available_at);
CREATE TABLE IF NOT EXISTS evidence (
    id UUID PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id),
    source_id TEXT NOT NULL UNIQUE REFERENCES inbox(id),
    mime_type TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_events (
    id BIGSERIAL PRIMARY KEY,
    case_id TEXT REFERENCES cases(id),
    source_id TEXT NOT NULL REFERENCES inbox(id),
    action TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(source_id, action)
);
CREATE TABLE IF NOT EXISTS operator_sessions (
    token_hash TEXT PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS case_revisions (
    id BIGSERIAL PRIMARY KEY,
    case_id TEXT NOT NULL REFERENCES cases(id),
    source_id TEXT NOT NULL UNIQUE REFERENCES inbox(id),
    previous_fields JSONB NOT NULL,
    previous_step TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    undone_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS revisions_case ON case_revisions(case_id,id DESC);
COMMIT;
