-- Loss reports from the farmer voice chat and the operator voice desk (dummy/demo data only).
CREATE TABLE IF NOT EXISTS voice_reports (
    ref TEXT PRIMARY KEY,
    source TEXT NOT NULL CHECK (source IN ('chat', 'operator', 'demo')),
    farmer_name TEXT,
    phone TEXT,
    crop TEXT,
    cause TEXT,
    loss_at TIMESTAMPTZ,
    area_acres NUMERIC(8,2),
    area_said TEXT,
    damage_pct INTEGER CHECK (damage_pct BETWEEN 0 AND 100),
    village TEXT,
    photos INTEGER NOT NULL DEFAULT 0,
    lang TEXT,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS voice_reports_loss_at ON voice_reports (loss_at);
