-- journal: мітка студента з датами (дизайн §3, мітки з target STUDENT). gradebook_id NULL — мітка стоїть у всіх
-- журналах групи group_id; інакше — лише в одному журналі. valid_to NULL — без кінця. Зміни пише аудит (CONFIG).
CREATE TABLE journal_student_label
(
    id           uuid        NOT NULL,
    student_id   uuid        NOT NULL,
    group_id     uuid        NOT NULL,
    label_id     uuid        NOT NULL,
    gradebook_id uuid,
    valid_from   date        NOT NULL,
    valid_to     date,
    created_at   timestamptz NOT NULL,
    updated_at   timestamptz NOT NULL,
    version      bigint      NOT NULL DEFAULT 0,
    CONSTRAINT pk_journal_student_label PRIMARY KEY (id),
    CONSTRAINT fk_journal_student_label_student FOREIGN KEY (student_id) REFERENCES student (id),
    CONSTRAINT fk_journal_student_label_group FOREIGN KEY (group_id) REFERENCES student_group (id),
    CONSTRAINT fk_journal_student_label_label FOREIGN KEY (label_id) REFERENCES journal_label (id),
    CONSTRAINT fk_journal_student_label_gradebook FOREIGN KEY (gradebook_id) REFERENCES gradebook (id),
    CONSTRAINT ck_journal_student_label_dates CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

CREATE INDEX idx_journal_student_label_group ON journal_student_label (group_id);
CREATE INDEX idx_journal_student_label_gradebook ON journal_student_label (gradebook_id);
CREATE INDEX idx_journal_student_label_student ON journal_student_label (student_id);
CREATE INDEX idx_journal_student_label_label ON journal_student_label (label_id);
