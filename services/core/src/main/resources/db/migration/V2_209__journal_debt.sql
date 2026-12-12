-- journal (diploma, lane 3-1a): академічні борги (J-04, DEC-23). Борг відкриває закриття відомості дисципліни з
-- формою контролю «іспит» чи «залік» для студента, чия підсумкова незадовільна, «нз» або «на». Перескладання
-- додає нову оцінку (в аудит журналу) і, якщо вона задовільна, ліквідує борг; невдала спроба лишає борг відкритим.
-- Повторне закриття після відкриття відомості звіряє борги: відкритий борг студента, чия підсумкова тепер задовільна,
-- знімається; ліквідовані лишаються. Строк перескладання (due_date) задає куратор (JournalDebts.setDueDate).
CREATE TABLE journal_debt
(
    id                uuid         NOT NULL,
    gradebook_id      uuid         NOT NULL,
    student_id        uuid         NOT NULL,
    status            varchar(16)  NOT NULL DEFAULT 'OPEN',
    reason            varchar(16)  NOT NULL,
    grade_at_close    smallint,
    opened_at         timestamptz  NOT NULL,
    due_date          date,
    attempts          smallint     NOT NULL DEFAULT 0,
    last_attempt_grade smallint,
    liquidated_grade  smallint,
    liquidated_on     date,
    liquidated_at     timestamptz,
    liquidated_by     varchar(100),
    created_at        timestamptz  NOT NULL,
    updated_at        timestamptz  NOT NULL,
    version           bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_journal_debt PRIMARY KEY (id),
    CONSTRAINT fk_journal_debt_gradebook FOREIGN KEY (gradebook_id) REFERENCES gradebook (id),
    CONSTRAINT fk_journal_debt_student FOREIGN KEY (student_id) REFERENCES student (id),
    CONSTRAINT uq_journal_debt UNIQUE (gradebook_id, student_id),
    CONSTRAINT ck_journal_debt_status CHECK (status IN ('OPEN', 'LIQUIDATED')),
    CONSTRAINT ck_journal_debt_reason CHECK (reason IN ('UNSATISFACTORY', 'NOT_CREDITED', 'NOT_CERTIFIED')),
    CONSTRAINT ck_journal_debt_grades
        CHECK ((grade_at_close IS NULL OR grade_at_close BETWEEN 0 AND 100)
            AND (last_attempt_grade IS NULL OR last_attempt_grade BETWEEN 0 AND 100)
            AND (liquidated_grade IS NULL OR liquidated_grade BETWEEN 0 AND 100)),
    CONSTRAINT ck_journal_debt_attempts CHECK (attempts >= 0),
    CONSTRAINT ck_journal_debt_liquidated
        CHECK ((status = 'LIQUIDATED') = (liquidated_grade IS NOT NULL AND liquidated_on IS NOT NULL
            AND liquidated_at IS NOT NULL AND liquidated_by IS NOT NULL))
);

CREATE INDEX idx_journal_debt_student ON journal_debt (student_id);
CREATE INDEX idx_journal_debt_open ON journal_debt (gradebook_id) WHERE status = 'OPEN';
