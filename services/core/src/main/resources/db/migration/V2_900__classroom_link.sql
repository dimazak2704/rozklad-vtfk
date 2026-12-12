-- classroom: зв'язок журналу з класом Google Classroom (I-01, DEC-44). Один клас на журнал (gradebook_id унікальний).
-- Система лише створює клас, додає співвикладача й читає код: курс у Google ніколи не змінюється й не видаляється,
-- «відв'язати» видаляє тільки цей рядок. alias — псевдонім проєкту p:rozklad-<gradebookId> для класу, створеного
-- системою (повторне створення знаходить той самий клас), NULL для прив'язаного наявного класу.
-- provider — хто створив зв'язок (FAKE — позначений «демо-Classroom» стенд). curator_state — що сталося з
-- куратором групи: ADDED (доданий співвикладачем), INVITED (надіслано запрошення), SKIPPED (вимкнено, немає
-- куратора чи пошти, куратор — сам викладач), FAILED (Google відмовив; клас усе одно створено).
-- semester_id, group_id, discipline_id — копія незмінних полів журналу: огляд адміністратора й коди групи читаються
-- без запитів до таблиць журналу.

CREATE TABLE classroom_link
(
    id               uuid          NOT NULL,
    gradebook_id     uuid          NOT NULL,
    semester_id      uuid          NOT NULL,
    group_id         uuid          NOT NULL,
    discipline_id    uuid          NOT NULL,
    course_id        varchar(64)   NOT NULL,
    alias            varchar(256),
    course_name      varchar(750)  NOT NULL,
    enrollment_code  varchar(32),
    alternate_link   varchar(2048),
    course_state     varchar(16)   NOT NULL,
    provider         varchar(16)   NOT NULL,
    owner_teacher_id uuid,
    owner_email      varchar(254),
    curator_state    varchar(16)   NOT NULL DEFAULT 'SKIPPED',
    created_by       varchar(100)  NOT NULL,
    created_at       timestamptz   NOT NULL,
    updated_at       timestamptz   NOT NULL,
    version          bigint        NOT NULL DEFAULT 0,
    CONSTRAINT pk_classroom_link PRIMARY KEY (id),
    CONSTRAINT uq_classroom_link_gradebook UNIQUE (gradebook_id),
    CONSTRAINT fk_classroom_link_gradebook FOREIGN KEY (gradebook_id) REFERENCES gradebook (id) ON DELETE CASCADE,
    CONSTRAINT fk_classroom_link_semester FOREIGN KEY (semester_id) REFERENCES semester (id) ON DELETE CASCADE,
    CONSTRAINT fk_classroom_link_group FOREIGN KEY (group_id) REFERENCES student_group (id) ON DELETE CASCADE,
    CONSTRAINT fk_classroom_link_discipline FOREIGN KEY (discipline_id) REFERENCES discipline (id) ON DELETE CASCADE,
    CONSTRAINT fk_classroom_link_owner FOREIGN KEY (owner_teacher_id) REFERENCES teacher (id) ON DELETE SET NULL,
    CONSTRAINT ck_classroom_link_state
        CHECK (course_state IN ('ACTIVE', 'ARCHIVED', 'PROVISIONED', 'DECLINED', 'SUSPENDED', 'UNKNOWN')),
    CONSTRAINT ck_classroom_link_provider CHECK (provider IN ('FAKE', 'DOMAIN', 'TEACHER')),
    CONSTRAINT ck_classroom_link_curator CHECK (curator_state IN ('ADDED', 'INVITED', 'SKIPPED', 'FAILED'))
);

CREATE INDEX idx_classroom_link_semester_group ON classroom_link (semester_id, group_id);
CREATE INDEX idx_classroom_link_owner ON classroom_link (owner_teacher_id);
CREATE INDEX idx_classroom_link_course ON classroom_link (course_id);
