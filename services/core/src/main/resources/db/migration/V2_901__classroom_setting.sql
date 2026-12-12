-- classroom: налаштування класів Google Classroom (I-01, DEC-31: власна таблиця модуля з версією, не coursework
-- settings). Один рядок. Шаблони назви й розділу з підстановками {discipline}, {disciplineShort}, {group},
-- {years}, {semester}; add_curator — додавати куратора групи співвикладачем. provider NULL — постачальник із
-- конфігурації (app.classroom.provider, на стенді FAKE); адміністратор може обрати DOMAIN або TEACHER.

CREATE TABLE classroom_setting
(
    id               uuid         NOT NULL,
    name_template    varchar(300) NOT NULL,
    section_template varchar(300) NOT NULL,
    add_curator      boolean      NOT NULL,
    provider         varchar(16),
    updated_by       varchar(100),
    created_at       timestamptz  NOT NULL,
    updated_at       timestamptz  NOT NULL,
    version          bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_classroom_setting PRIMARY KEY (id),
    CONSTRAINT ck_classroom_setting_single CHECK (id = 'c9000000-0000-4000-8000-000000000001'),
    CONSTRAINT ck_classroom_setting_provider CHECK (provider IS NULL OR provider IN ('FAKE', 'DOMAIN', 'TEACHER'))
);

INSERT INTO classroom_setting (id, name_template, section_template, add_curator, created_at, updated_at)
VALUES ('c9000000-0000-4000-8000-000000000001', '{discipline} · {group} · {years}', '{group}', true, now(), now());
