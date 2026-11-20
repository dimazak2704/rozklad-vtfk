-- journal: клітинки журналу, їхній аудит і застосовані дії клієнтів (дизайн §3, §11.8, §11.9).

-- Клітинка: оцінка, позначка («н», «в», …), коментар і мітка студента в стовпці. Оцінка й позначка можуть стояти
-- разом («5 в»). Порожня клітинка не зберігається. gradebook_id повторює журнал стовпця (стовпець не переходить в
-- інший журнал), щоб журнал читався одним запитом за індексом. Видалення стовпця, студента, позначки чи мітки з
-- записами відхиляє база (без каскаду): дані журналу не зникають мовчки.
CREATE TABLE journal_entry
(
    id              uuid         NOT NULL,
    gradebook_id    uuid         NOT NULL,
    column_id       uuid         NOT NULL,
    student_id      uuid         NOT NULL,
    grade           smallint,
    mark_id         uuid,
    comment         varchar(500),
    label_id        uuid,
    override_reason varchar(300),
    updated_by      varchar(100) NOT NULL,
    created_at      timestamptz  NOT NULL,
    updated_at      timestamptz  NOT NULL,
    version         bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_journal_entry PRIMARY KEY (id),
    CONSTRAINT fk_journal_entry_gradebook FOREIGN KEY (gradebook_id) REFERENCES gradebook (id),
    CONSTRAINT fk_journal_entry_column FOREIGN KEY (column_id) REFERENCES journal_column (id),
    CONSTRAINT fk_journal_entry_student FOREIGN KEY (student_id) REFERENCES student (id),
    CONSTRAINT fk_journal_entry_mark FOREIGN KEY (mark_id) REFERENCES journal_mark (id),
    CONSTRAINT fk_journal_entry_label FOREIGN KEY (label_id) REFERENCES journal_label (id),
    CONSTRAINT uq_journal_entry_cell UNIQUE (column_id, student_id),
    -- шкалу (типово 1..12, припущення §9) перевіряє сервіс; тут лише межі типу оцінки
    CONSTRAINT ck_journal_entry_grade CHECK (grade IS NULL OR grade BETWEEN 0 AND 12),
    CONSTRAINT ck_journal_entry_comment CHECK (comment IS NULL OR btrim(comment) <> ''),
    CONSTRAINT ck_journal_entry_value
        CHECK (grade IS NOT NULL OR mark_id IS NOT NULL OR comment IS NOT NULL OR label_id IS NOT NULL)
);

CREATE INDEX idx_journal_entry_gradebook ON journal_entry (gradebook_id);
CREATE INDEX idx_journal_entry_student ON journal_entry (student_id);
CREATE INDEX idx_journal_entry_mark ON journal_entry (mark_id);
CREATE INDEX idx_journal_entry_label ON journal_entry (label_id);

-- Аудит журналу (§11.9): лише додавання, без version і без зовнішніх ключів, тож рядки переживають видалення
-- клітинки, стовпця чи студента. Пише його сервіс у тій самій транзакції, що й зміну (не тригер, ARCHITECTURE §8).
-- before / after: значення клітинки {grade, markCode, comment, labelId, overrideReason}; для MOVE — слот стовпця,
-- для DELETE_COLUMN і CONFIG — стовпець або мітка студента.
CREATE TABLE journal_entry_audit
(
    id               uuid         NOT NULL,
    gradebook_id     uuid         NOT NULL,
    column_id        uuid,
    student_id       uuid,
    entry_id         uuid,
    at               timestamptz  NOT NULL,
    actor            varchar(100) NOT NULL,
    actor_account_id uuid,
    op               varchar(16)  NOT NULL,
    source           varchar(16),
    before           jsonb,
    after            jsonb,
    reason           varchar(500),
    client_op_id     uuid,
    CONSTRAINT pk_journal_entry_audit PRIMARY KEY (id),
    CONSTRAINT ck_journal_entry_audit_op
        CHECK (op IN ('CREATE', 'UPDATE', 'DELETE', 'MOVE', 'DELETE_COLUMN', 'CONFIG')),
    CONSTRAINT ck_journal_entry_audit_source CHECK (source IS NULL OR source IN ('GRID', 'PASTE', 'PHONE', 'OFFLINE_SYNC'))
);

CREATE INDEX idx_journal_entry_audit_gradebook ON journal_entry_audit (gradebook_id, at DESC);
CREATE INDEX idx_journal_entry_audit_cell ON journal_entry_audit (column_id, student_id, at DESC);

-- Застосована дія клієнта (§11.8): повтор того самого op_id від того самого облікового запису (офлайн-черга
-- телефону) отримує перший результат і нічого не пише вдруге. Зберігаються 30 днів (ClientOpRetention).
CREATE TABLE journal_client_op
(
    account_id   uuid        NOT NULL,
    op_id        uuid        NOT NULL,
    gradebook_id uuid        NOT NULL,
    applied_at   timestamptz NOT NULL,
    result       jsonb       NOT NULL,
    CONSTRAINT pk_journal_client_op PRIMARY KEY (account_id, op_id)
);

CREATE INDEX idx_journal_client_op_applied ON journal_client_op (applied_at);
