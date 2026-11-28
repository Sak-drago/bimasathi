BEGIN;
CREATE TABLE IF NOT EXISTS operators (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
 organization TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','supervisor','operator','readonly')),
 password_hash TEXT NOT NULL, verified BOOLEAN NOT NULL DEFAULT false, disabled BOOLEAN NOT NULL DEFAULT false,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE operator_sessions ADD COLUMN IF NOT EXISTS operator_id TEXT REFERENCES operators(id);
ALTER TABLE cases ADD COLUMN IF NOT EXISTS assigned_operator TEXT REFERENCES operators(id);
ALTER TABLE cases ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS chat_state JSONB NOT NULL DEFAULT '{}';
ALTER TABLE farmers ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{"reminders":false,"weather":false,"community":false,"retainProfile":false,"discreet":false,"quietStart":20,"quietEnd":8}';
ALTER TABLE evidence ALTER COLUMN source_id DROP NOT NULL;
ALTER TABLE evidence ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}';
ALTER TABLE evidence ADD COLUMN IF NOT EXISTS analysis JSONB NOT NULL DEFAULT '{}';
ALTER TABLE evidence ADD COLUMN IF NOT EXISTS uploaded_by TEXT NOT NULL DEFAULT '';
ALTER TABLE evidence ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ;
ALTER TABLE audit_events ALTER COLUMN source_id DROP NOT NULL;
ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS actor TEXT;
ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS previous_hash TEXT;
ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS entry_hash TEXT;
ALTER TABLE outbox ALTER COLUMN source_id DROP NOT NULL;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS dedupe_key TEXT UNIQUE;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS case_id TEXT REFERENCES cases(id);
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS payload JSONB;
ALTER TABLE case_revisions ALTER COLUMN source_id DROP NOT NULL;
CREATE TABLE IF NOT EXISTS case_fields (
 case_id TEXT NOT NULL REFERENCES cases(id), key TEXT NOT NULL, value JSONB,
 source_type TEXT NOT NULL, source_text TEXT NOT NULL DEFAULT '', source_id TEXT,
 entered_by TEXT NOT NULL, confirmed_by TEXT, confirmed_at TIMESTAMPTZ,
 PRIMARY KEY(case_id,key)
);
CREATE TABLE IF NOT EXISTS case_events (
 id UUID PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id), kind TEXT NOT NULL,
 description TEXT NOT NULL, details JSONB NOT NULL DEFAULT '{}', source TEXT NOT NULL,
 source_at TIMESTAMPTZ NOT NULL, verified BOOLEAN NOT NULL DEFAULT false,
 proof_id UUID REFERENCES evidence(id), actor TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS events_case ON case_events(case_id,created_at);
CREATE TABLE IF NOT EXISTS case_tasks (
 id UUID PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id), kind TEXT NOT NULL,
 title TEXT NOT NULL, basis TEXT NOT NULL, due_at TIMESTAMPTZ, next_reminder_at TIMESTAMPTZ,
 state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','done','cancelled')),
 owner_id TEXT REFERENCES operators(id), created_by TEXT NOT NULL,
 notified_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), completed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS case_documents (
 id UUID PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id), kind TEXT NOT NULL,
 title TEXT NOT NULL, content TEXT NOT NULL, revision INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','approved','superseded')),
 source_evidence UUID REFERENCES evidence(id), created_by TEXT NOT NULL,
 case_version INTEGER NOT NULL, approved_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(case_id,kind,revision)
);
CREATE TABLE IF NOT EXISTS case_consents (
 id UUID PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id), kind TEXT NOT NULL CHECK(kind IN ('helper','operator')),
 grantee TEXT NOT NULL, requested_by TEXT NOT NULL, scopes JSONB NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','denied','revoked')),
 expires_at TIMESTAMPTZ NOT NULL, decided_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE case_documents ADD COLUMN IF NOT EXISTS material_hash TEXT;
CREATE INDEX IF NOT EXISTS consents_access ON case_consents(case_id,grantee,state,expires_at);
CREATE TABLE IF NOT EXISTS action_proposals (
 id UUID PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id), actor TEXT NOT NULL,
 action TEXT NOT NULL, payload JSONB NOT NULL, summary TEXT NOT NULL, case_version INTEGER NOT NULL,
 expires_at TIMESTAMPTZ NOT NULL DEFAULT now()+interval '15 minutes', committed_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS access_tokens (
 token_hash TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES cases(id),
 purpose TEXT NOT NULL CHECK(purpose IN ('portal','capture','document')), principal TEXT NOT NULL,
 resource_id TEXT, expires_at TIMESTAMPTZ NOT NULL, revoked_at TIMESTAMPTZ,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS field_rules (
 id UUID PRIMARY KEY, title TEXT NOT NULL, scheme TEXT NOT NULL, state TEXT NOT NULL,
 season TEXT NOT NULL, crop TEXT NOT NULL, peril TEXT NOT NULL, stage TEXT NOT NULL,
 hours INTEGER CHECK(hours>0 AND hours<=8760), route TEXT NOT NULL, source_url TEXT NOT NULL,
 source_passage TEXT NOT NULL, effective_from DATE NOT NULL, effective_to DATE NOT NULL,
 verified_by TEXT NOT NULL REFERENCES operators(id), created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS incidents (
 id UUID PRIMARY KEY, title TEXT NOT NULL, region TEXT NOT NULL, event_date DATE NOT NULL,
 source_url TEXT NOT NULL, description TEXT NOT NULL, created_by TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS incident_cases (
 incident_id UUID NOT NULL REFERENCES incidents(id), case_id TEXT NOT NULL REFERENCES cases(id),
 PRIMARY KEY(incident_id,case_id)
);
CREATE TABLE IF NOT EXISTS message_batches (
 id UUID PRIMARY KEY, created_by TEXT NOT NULL, items JSONB NOT NULL,
 state TEXT NOT NULL DEFAULT 'preview', created_at TIMESTAMPTZ NOT NULL DEFAULT now(), approved_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS command_receipts (
 id UUID PRIMARY KEY, actor TEXT NOT NULL, instruction TEXT NOT NULL,
 result JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMIT;
