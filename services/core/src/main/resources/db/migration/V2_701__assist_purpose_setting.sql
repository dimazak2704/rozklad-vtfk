-- assist: перемикачі цілей ШІ (DEC-31, власна таблиця модуля, не coursework settings). Значення за замовчуванням
-- DEC-10: увімкнено лише цілі, вхід яких не містить даних студентів; демо-сід стенду вмикає всі.

CREATE TABLE assist_purpose_setting
(
    purpose    varchar(40)  NOT NULL,
    enabled    boolean      NOT NULL,
    updated_at timestamptz  NOT NULL,
    updated_by varchar(100),
    version    bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_assist_purpose_setting PRIMARY KEY (purpose),
    CONSTRAINT ck_assist_purpose_setting_purpose
        CHECK (purpose IN ('STUDENT_LIST_LAYOUT', 'PROGRAM_TOPICS', 'SHEETS_COLUMN_ALIGN', 'REPORT_INTENT', 'NL_QUERY',
                       'GROUP_SUMMARY', 'TEXT_DRAFT', 'PED_COUNCIL_NARRATIVE'))
);

INSERT INTO assist_purpose_setting (purpose, enabled, updated_at)
VALUES ('STUDENT_LIST_LAYOUT', true, now()),
       ('PROGRAM_TOPICS', true, now()),
       ('SHEETS_COLUMN_ALIGN', true, now()),
       ('REPORT_INTENT', true, now()),
       ('NL_QUERY', false, now()),
       ('GROUP_SUMMARY', false, now()),
       ('TEXT_DRAFT', false, now()),
       ('PED_COUNCIL_NARRATIVE', false, now());
