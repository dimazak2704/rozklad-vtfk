-- journal: довідники позначок («н», «в», …) і міток (легенда кольорів). Позначка й мітка належать коледжу
-- (scope COLLEGE, owner_teacher_id NULL) або викладачеві (scope TEACHER). Код позначки й назва мітки унікальні без
-- урахування регістру у видимому наборі (коледж + власні викладача): індекс тримає унікальність у межах власника,
-- а сервіс під advisory-блокуванням не дає власному коду затінити код коледжу і навпаки (дизайн §11.6).
-- Колір — назва тону дизайн-системи, не hex.

CREATE TABLE journal_mark
(
    id               uuid         NOT NULL,
    scope            varchar(16)  NOT NULL,
    owner_teacher_id uuid,
    code             varchar(8)   NOT NULL,
    meaning          varchar(200) NOT NULL,
    absence          boolean      NOT NULL DEFAULT false,
    absence_hours    smallint,
    average_mode     varchar(8)   NOT NULL,
    numeric_value    numeric(4, 1),
    color_token      varchar(16),
    builtin          boolean      NOT NULL DEFAULT false,
    active           boolean      NOT NULL DEFAULT true,
    position         integer      NOT NULL DEFAULT 0,
    created_at       timestamptz  NOT NULL,
    updated_at       timestamptz  NOT NULL,
    version          bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_journal_mark PRIMARY KEY (id),
    CONSTRAINT fk_journal_mark_owner FOREIGN KEY (owner_teacher_id) REFERENCES teacher (id),
    CONSTRAINT ck_journal_mark_scope CHECK (scope IN ('COLLEGE', 'TEACHER')),
    CONSTRAINT ck_journal_mark_owner CHECK ((scope = 'COLLEGE') = (owner_teacher_id IS NULL)),
    CONSTRAINT ck_journal_mark_builtin CHECK (NOT builtin OR scope = 'COLLEGE'),
    CONSTRAINT ck_journal_mark_code CHECK (btrim(code) <> '' AND code !~ '\s'),
    CONSTRAINT ck_journal_mark_meaning CHECK (btrim(meaning) <> ''),
    CONSTRAINT ck_journal_mark_absence_hours
        CHECK (absence_hours IS NULL OR (absence AND absence_hours BETWEEN 1 AND 8)),
    CONSTRAINT ck_journal_mark_average_mode CHECK (average_mode IN ('IGNORE', 'ZERO', 'VALUE')),
    CONSTRAINT ck_journal_mark_numeric_value
        CHECK ((average_mode = 'VALUE') = (numeric_value IS NOT NULL)
            AND (numeric_value IS NULL OR numeric_value BETWEEN 0 AND 12)),
    CONSTRAINT ck_journal_mark_color
        CHECK (color_token IS NULL OR color_token IN ('neutral', 'accent', 'change', 'cancel', 'add', 'room', 'danger'))
);

CREATE UNIQUE INDEX uq_journal_mark_code ON journal_mark (scope, owner_teacher_id, lower(code)) NULLS NOT DISTINCT;
CREATE INDEX idx_journal_mark_owner ON journal_mark (owner_teacher_id);

-- Вбудовані позначки коледжу (дизайн §11.6, припущення до відповіді коледжу, §9): «н» — пропуск, рахує години пари,
-- у середньому не враховується; «в» — запізнення, не пропуск; «на» — не атестований, у середньому як 0.
-- «Н» і «н» — та сама позначка (унікальність без регістру). «з», «зк», «0» не вбудовані: їх задає викладач.
INSERT INTO journal_mark (id, scope, code, meaning, absence, average_mode, color_token, builtin, position,
                          created_at, updated_at)
VALUES ('b1000000-0000-4000-8000-000000000001', 'COLLEGE', 'н', 'Відсутній на парі', true, 'IGNORE', 'cancel', true,
        10, now(), now()),
       ('b1000000-0000-4000-8000-000000000002', 'COLLEGE', 'в', 'Запізнився на пару', false, 'IGNORE', 'change',
        true, 20, now(), now()),
       ('b1000000-0000-4000-8000-000000000003', 'COLLEGE', 'на', 'Не атестований', false, 'ZERO', 'danger', true, 30,
        now(), now());

-- Мітка: колір з обов'язковим поясненням (легенда завжди є). target — на що її ставлять: студент, клітинка, стовпець.
CREATE TABLE journal_label
(
    id               uuid         NOT NULL,
    scope            varchar(16)  NOT NULL,
    owner_teacher_id uuid,
    target           varchar(16)  NOT NULL,
    name             varchar(60)  NOT NULL,
    meaning          varchar(300) NOT NULL,
    color_token      varchar(16),
    active           boolean      NOT NULL DEFAULT true,
    position         integer      NOT NULL DEFAULT 0,
    created_at       timestamptz  NOT NULL,
    updated_at       timestamptz  NOT NULL,
    version          bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_journal_label PRIMARY KEY (id),
    CONSTRAINT fk_journal_label_owner FOREIGN KEY (owner_teacher_id) REFERENCES teacher (id),
    CONSTRAINT ck_journal_label_scope CHECK (scope IN ('COLLEGE', 'TEACHER')),
    CONSTRAINT ck_journal_label_owner CHECK ((scope = 'COLLEGE') = (owner_teacher_id IS NULL)),
    CONSTRAINT ck_journal_label_target CHECK (target IN ('STUDENT', 'CELL', 'COLUMN')),
    CONSTRAINT ck_journal_label_name CHECK (btrim(name) <> ''),
    CONSTRAINT ck_journal_label_meaning CHECK (btrim(meaning) <> ''),
    CONSTRAINT ck_journal_label_color
        CHECK (color_token IS NULL OR color_token IN ('neutral', 'accent', 'change', 'cancel', 'add', 'room', 'danger'))
);

CREATE UNIQUE INDEX uq_journal_label_name ON journal_label (scope, owner_teacher_id, lower(name)) NULLS NOT DISTINCT;
CREATE INDEX idx_journal_label_owner ON journal_label (owner_teacher_id);
