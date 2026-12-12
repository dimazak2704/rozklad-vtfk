-- journal: перенесення журналу з Google Sheets (A-01, лейн 3-5a). Один рядок на застосоване перенесення: хто й коли,
-- ревізія журналу після нього і дані для скасування цілком (cells: id клітинок журналу, значення до перенесення та
-- версія після нього; без імен студентів). metrics — лічильники для дослідження точності (без імен і значень).
-- Сам файл із Sheets у базу не потрапляє: між переглядом і застосуванням він живе лише в пам'яті.
CREATE TABLE journal_sheet_import
(
    id             uuid         NOT NULL,
    gradebook_id   uuid         NOT NULL,
    account_id     uuid         NOT NULL,
    actor          varchar(100) NOT NULL,
    applied_at     timestamptz  NOT NULL,
    revision_after bigint       NOT NULL,
    cell_count     integer      NOT NULL,
    cells          jsonb        NOT NULL,
    metrics        jsonb        NOT NULL,
    undone_at      timestamptz,
    undone_by      uuid,
    version        bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_journal_sheet_import PRIMARY KEY (id),
    CONSTRAINT fk_journal_sheet_import_gradebook FOREIGN KEY (gradebook_id) REFERENCES gradebook (id) ON DELETE CASCADE,
    CONSTRAINT ck_journal_sheet_import_cells CHECK (cell_count >= 0),
    CONSTRAINT ck_journal_sheet_import_undo CHECK ((undone_at IS NULL) = (undone_by IS NULL))
);

CREATE INDEX idx_journal_sheet_import_gradebook ON journal_sheet_import (gradebook_id, applied_at DESC);
