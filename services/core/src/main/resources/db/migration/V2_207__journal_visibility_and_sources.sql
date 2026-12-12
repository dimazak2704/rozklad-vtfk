-- journal: що бачить студент (ROADMAP 1-9, DEC-14, DEC-16) і нові джерела запису в аудиті.
--
-- journal_mark.excused: позначка пропуску з поважної причини («нп» тощо). Лише для позначок пропуску: години
-- такої позначки рахуються пропуском, але поважним (куратор додає ще свої довідки, DEC-14).
-- journal_label.visible_to_student: мітку бачить студент у своєму журналі; типово ні (DEC-16).
-- journal_entry.comment_public: коментар клітинки бачить студент; типово ні (DEC-16). Без коментаря прапорець не
-- зберігається.
-- journal_entry_audit.source: IMPORT (міграція журналу з Sheets, 3-5a), AI_ASSISTED (значення з підказки ШІ).
ALTER TABLE journal_mark
    ADD COLUMN excused boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT ck_journal_mark_excused CHECK (NOT excused OR absence);

ALTER TABLE journal_label
    ADD COLUMN visible_to_student boolean NOT NULL DEFAULT false;

ALTER TABLE journal_entry
    ADD COLUMN comment_public boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT ck_journal_entry_comment_public CHECK (NOT comment_public OR comment IS NOT NULL);

ALTER TABLE journal_entry_audit
    DROP CONSTRAINT ck_journal_entry_audit_source,
    ADD CONSTRAINT ck_journal_entry_audit_source
        CHECK (source IS NULL OR source IN ('GRID', 'PASTE', 'PHONE', 'OFFLINE_SYNC', 'IMPORT', 'AI_ASSISTED'));
