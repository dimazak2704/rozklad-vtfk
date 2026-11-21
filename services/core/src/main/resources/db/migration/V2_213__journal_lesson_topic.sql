-- journal: запис про пару (OWNER-FEEDBACK D-F3). Поки що лише тема пари (вільний текст ≤ 500); 2-1a додасть до цієї
-- таблиці вид, години й тему програми, нової таблиці не буде. Один рядок на стовпець LESSON; рядок має version
-- (PUT з оптимістичним блокуванням). Тема йде разом зі стовпцем: перенесення пари її зберігає, видалення стовпця
-- (пари немає і записів немає) видаляє й тему (лише записи роблять стовпець «з даними», PHASE-1 §11.5).
CREATE TABLE lesson_log
(
    id           uuid         NOT NULL,
    gradebook_id uuid         NOT NULL,
    column_id    uuid         NOT NULL,
    topic        varchar(500),
    updated_by   varchar(100) NOT NULL,
    created_at   timestamptz  NOT NULL,
    updated_at   timestamptz  NOT NULL,
    version      bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_lesson_log PRIMARY KEY (id),
    CONSTRAINT uq_lesson_log_column UNIQUE (column_id),
    CONSTRAINT fk_lesson_log_gradebook FOREIGN KEY (gradebook_id) REFERENCES gradebook (id) ON DELETE CASCADE,
    CONSTRAINT fk_lesson_log_column FOREIGN KEY (column_id) REFERENCES journal_column (id) ON DELETE CASCADE,
    CONSTRAINT ck_lesson_log_topic CHECK (topic IS NULL OR btrim(topic) <> '')
);

CREATE INDEX idx_lesson_log_gradebook ON lesson_log (gradebook_id);
