-- curator: довідки (поважні причини пропусків), які вносить куратор групи або адміністратор (C-03, DEC-14).
-- Пропуск поважний, якщо в клітинки є позначка «поважна» АБО дата пропуску входить у довідку студента.
-- Довідка належить студентові (діє в будь-якій його групі), а змінювати її може куратор групи, у якій її внесли
-- (group_id). Дати включно. Перетин довідок одного студента перевіряє сервіс під блокуванням рядка студента
-- (SELECT … FOR UPDATE), як членство в contingent. Примітку (note) ніколи не пишемо в журнали подій.

CREATE TABLE curator_excuse
(
    id         uuid         NOT NULL,
    student_id uuid         NOT NULL,
    group_id   uuid         NOT NULL,
    date_from  date         NOT NULL,
    date_to    date         NOT NULL,
    reason     varchar(16)  NOT NULL,
    note       varchar(500),
    created_by varchar(100) NOT NULL,
    updated_by varchar(100) NOT NULL,
    created_at timestamptz  NOT NULL,
    updated_at timestamptz  NOT NULL,
    version    bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_curator_excuse PRIMARY KEY (id),
    CONSTRAINT fk_curator_excuse_student FOREIGN KEY (student_id) REFERENCES student (id) ON DELETE CASCADE,
    CONSTRAINT fk_curator_excuse_group FOREIGN KEY (group_id) REFERENCES student_group (id),
    CONSTRAINT ck_curator_excuse_dates CHECK (date_to >= date_from AND date_to - date_from <= 366),
    CONSTRAINT ck_curator_excuse_reason CHECK (reason IN ('MEDICAL', 'FAMILY', 'OFFICIAL', 'OTHER')),
    CONSTRAINT ck_curator_excuse_note CHECK (note IS NULL OR btrim(note) <> '')
);

CREATE INDEX idx_curator_excuse_student ON curator_excuse (student_id, date_from);
CREATE INDEX idx_curator_excuse_group ON curator_excuse (group_id, date_from);
