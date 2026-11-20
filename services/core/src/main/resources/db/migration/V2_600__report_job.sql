-- reports: згенеровані документи (DEC-42). Файл зберігається в рядку як bytea (до 20 МБ), разом з параметрами,
-- на основі яких його побудовано, і ревізією даних; через 7 днів рядок видаляє ReportRetention.
-- source_file: DOCX/XLSX, з якого отримано PDF (для попереднього перегляду сторінок PDF-завдання).

CREATE TABLE report_job
(
    id                uuid         NOT NULL,
    kind              varchar(64)  NOT NULL,
    format            varchar(8)   NOT NULL,
    channel           varchar(16)  NOT NULL,
    status            varchar(16)  NOT NULL,
    requested_by      uuid         NOT NULL,
    requested_by_name varchar(100) NOT NULL,
    target_scope      varchar(16)  NOT NULL,
    target_id         uuid,
    params            jsonb        NOT NULL,
    data_revision     varchar(64),
    file_name         varchar(200),
    media_type        varchar(128),
    size_bytes        integer,
    page_count        integer,
    file              bytea,
    source_file       bytea,
    error_code        varchar(64),
    error_message     varchar(500),
    started_at        timestamptz,
    finished_at       timestamptz,
    expires_at        timestamptz  NOT NULL,
    created_at        timestamptz  NOT NULL,
    updated_at        timestamptz  NOT NULL,
    version           bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_report_job PRIMARY KEY (id),
    CONSTRAINT ck_report_job_kind CHECK (kind ~ '^[a-z][a-z0-9-]{1,63}$'),
    CONSTRAINT ck_report_job_format CHECK (format IN ('DOCX', 'XLSX', 'PDF')),
    CONSTRAINT ck_report_job_channel CHECK (channel IN ('ADMIN', 'STAFF', 'STUDENT')),
    CONSTRAINT ck_report_job_status CHECK (status IN ('PENDING', 'RUNNING', 'DONE', 'FAILED')),
    CONSTRAINT ck_report_job_target_scope CHECK (target_scope IN ('COLLEGE', 'GROUP', 'TEACHER', 'STUDENT')),
    CONSTRAINT ck_report_job_size CHECK (size_bytes IS NULL OR size_bytes BETWEEN 0 AND 20971520),
    CONSTRAINT ck_report_job_page_count CHECK (page_count IS NULL OR page_count >= 1),
    CONSTRAINT ck_report_job_done CHECK (status <> 'DONE'
        OR (file IS NOT NULL AND file_name IS NOT NULL AND media_type IS NOT NULL AND size_bytes IS NOT NULL)),
    CONSTRAINT ck_report_job_failed CHECK (status <> 'FAILED' OR error_code IS NOT NULL)
);

-- «мої завдання» і перевірка власника; прибирання за терміном; сторожа завислих завдань
CREATE INDEX idx_report_job_requested_by ON report_job (requested_by, created_at DESC);
CREATE INDEX idx_report_job_expires_at ON report_job (expires_at);
CREATE INDEX idx_report_job_active ON report_job (created_at) WHERE status IN ('PENDING', 'RUNNING');

-- PNG сторінок для попереднього перегляду: конвертація в notification коштує секунди, тож сторінку
-- рендерять один раз на завдання; рядки зникають разом із завданням.
CREATE TABLE report_job_page
(
    job_id     uuid        NOT NULL,
    page       integer     NOT NULL,
    png        bytea       NOT NULL,
    created_at timestamptz NOT NULL,
    CONSTRAINT pk_report_job_page PRIMARY KEY (job_id, page),
    CONSTRAINT fk_report_job_page_job FOREIGN KEY (job_id) REFERENCES report_job (id) ON DELETE CASCADE,
    CONSTRAINT ck_report_job_page_page CHECK (page >= 1)
);
