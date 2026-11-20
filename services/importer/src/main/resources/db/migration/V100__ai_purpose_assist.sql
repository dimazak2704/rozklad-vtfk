-- diploma 0b-5a: AI help for core (masked payloads) and the provider of every call.
-- New purposes are pre-added for every later lane; the provider tells real calls from the labelled demo
-- answers of the stand (cost 0) and from test fakes.

ALTER TABLE ai_usage DROP CONSTRAINT ck_ai_usage_purpose;
ALTER TABLE ai_usage ADD CONSTRAINT ck_ai_usage_purpose CHECK (purpose IN
    ('ORDER_DOCUMENT', 'CURRICULUM', 'PROGRAM_HOURS', 'ABSENCE_TEXT',
     'STUDENT_LIST_LAYOUT', 'PROGRAM_TOPICS', 'SHEETS_COLUMN_ALIGN', 'NL_QUERY', 'REPORT_INTENT', 'GROUP_SUMMARY',
     'TEXT_DRAFT', 'PED_COUNCIL_NARRATIVE'));

-- rows written before this migration came from the real provider or from test fakes; both count as anthropic
ALTER TABLE ai_usage ADD COLUMN provider varchar(16) NOT NULL DEFAULT 'anthropic';
ALTER TABLE ai_usage ADD CONSTRAINT ck_ai_usage_provider CHECK (provider IN ('anthropic', 'demo', 'fake'));

-- the per-purpose daily cap counts today's calls of one purpose; the date-only index is its prefix
CREATE INDEX idx_ai_usage_date_purpose ON ai_usage (usage_date, purpose);
DROP INDEX idx_ai_usage_date;
