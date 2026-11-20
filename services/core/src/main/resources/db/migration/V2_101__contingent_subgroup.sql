-- contingent: підгрупа студента в семестрі, для однієї дисципліни (discipline_id) або типова для всіх
-- поділених дисциплін (discipline_id NULL). Історія зберігається: перехід посеред семестру закриває рядок
-- (valid_to) і відкриває новий. valid_to NULL = до кінця семестру. Перетини перевіряє сервіс під блокуванням
-- рядка студента. Номер підгрупи, а не FK (як у load і timetable); catalog питає SubgroupUsage перед видаленням.
CREATE TABLE student_subgroup
(
    id              uuid        NOT NULL,
    student_id      uuid        NOT NULL,
    semester_id     uuid        NOT NULL,
    group_id        uuid        NOT NULL,
    discipline_id   uuid,
    subgroup_number integer     NOT NULL,
    valid_from      date        NOT NULL,
    valid_to        date,
    created_at      timestamptz NOT NULL,
    updated_at      timestamptz NOT NULL,
    version         bigint      NOT NULL DEFAULT 0,
    CONSTRAINT pk_student_subgroup PRIMARY KEY (id),
    CONSTRAINT fk_student_subgroup_student FOREIGN KEY (student_id) REFERENCES student (id) ON DELETE CASCADE,
    CONSTRAINT fk_student_subgroup_semester FOREIGN KEY (semester_id) REFERENCES semester (id),
    CONSTRAINT fk_student_subgroup_group FOREIGN KEY (group_id) REFERENCES student_group (id),
    CONSTRAINT fk_student_subgroup_discipline FOREIGN KEY (discipline_id) REFERENCES discipline (id),
    CONSTRAINT ck_student_subgroup_number CHECK (subgroup_number >= 1),
    CONSTRAINT ck_student_subgroup_dates CHECK (valid_to IS NULL OR valid_to >= valid_from)
);

CREATE INDEX idx_student_subgroup_group ON student_subgroup (group_id, semester_id);
CREATE INDEX idx_student_subgroup_student ON student_subgroup (student_id, semester_id);
CREATE INDEX idx_student_subgroup_discipline ON student_subgroup (discipline_id);
