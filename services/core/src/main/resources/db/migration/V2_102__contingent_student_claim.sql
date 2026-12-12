-- contingent (диплом, S-02, ROADMAP §5.8): коди активації студентів. Код друкується на папірці з QR, тут лише його
-- SHA-256. account_id — обліковий запис, який створить вхід через Google (той самий id, що й student.account_id).
-- Один невідкликаний код на студента: новий код відкликає попередній (REPLACED). «Використано» знає лише auth (core
-- читає стан квитка через внутрішній API), тож тут немає used_at.
CREATE TABLE student_claim
(
    id            uuid         NOT NULL,
    student_id    uuid         NOT NULL,
    code_hash     bytea        NOT NULL,
    account_id    uuid         NOT NULL,
    expires_at    timestamptz  NOT NULL,
    revoked_at    timestamptz,
    revoke_reason varchar(16),
    revoked_by    varchar(100),
    created_by    varchar(100) NOT NULL,
    created_at    timestamptz  NOT NULL,
    updated_at    timestamptz  NOT NULL,
    version       bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_student_claim PRIMARY KEY (id),
    CONSTRAINT fk_student_claim_student FOREIGN KEY (student_id) REFERENCES student (id) ON DELETE CASCADE,
    CONSTRAINT uq_student_claim_code UNIQUE (code_hash),
    CONSTRAINT ck_student_claim_hash CHECK (octet_length(code_hash) = 32),
    CONSTRAINT ck_student_claim_reason CHECK (revoke_reason IS NULL OR revoke_reason IN ('ADMIN', 'REPLACED')),
    CONSTRAINT ck_student_claim_revoked CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
);

CREATE UNIQUE INDEX uq_student_claim_open ON student_claim (student_id) WHERE revoked_at IS NULL;
CREATE INDEX idx_student_claim_student ON student_claim (student_id, created_at DESC);
