-- assist: збережені відповіді ШІ (диплом, ROADMAP §5.7). Лише замаскований вихід (псевдоніми [S1], без імен)
-- і відповідність псевдонім → id студента; живуть 7 днів (AssistSuggestionRetention).

CREATE TABLE assist_suggestion
(
    id               uuid         NOT NULL,
    purpose          varchar(40)  NOT NULL,
    owner_account_id uuid,
    scope_key        varchar(200),
    source           varchar(8)   NOT NULL,
    output           jsonb        NOT NULL,
    pseudonyms       jsonb        NOT NULL DEFAULT '{}'::jsonb,
    created_at       timestamptz  NOT NULL,
    expires_at       timestamptz  NOT NULL,
    CONSTRAINT pk_assist_suggestion PRIMARY KEY (id),
    CONSTRAINT ck_assist_suggestion_purpose
        CHECK (purpose IN ('STUDENT_LIST_LAYOUT', 'PROGRAM_TOPICS', 'SHEETS_COLUMN_ALIGN', 'REPORT_INTENT', 'NL_QUERY',
                       'GROUP_SUMMARY', 'TEXT_DRAFT', 'PED_COUNCIL_NARRATIVE')),
    CONSTRAINT ck_assist_suggestion_source CHECK (source IN ('LIVE', 'DEMO')),
    CONSTRAINT ck_assist_suggestion_expiry CHECK (expires_at > created_at),
    CONSTRAINT ck_assist_suggestion_scope_key CHECK (scope_key IS NULL OR btrim(scope_key) <> '')
);

CREATE INDEX idx_assist_suggestion_expires ON assist_suggestion (expires_at);
CREATE INDEX idx_assist_suggestion_scope ON assist_suggestion (purpose, scope_key, created_at DESC)
    WHERE scope_key IS NOT NULL;
