-- curator: особисті нотатки куратора про студента (C-05, DEC-22). Нотатка належить групі (group_id), а не
-- куратору: її бачать і змінюють поточний куратор групи та адміністратор; після зміни куратора нотатки лишаються
-- з групою. Вчителі-предметники групи нотаток не бачать. Текст особистий: ніколи не пишемо його в журнали подій.
-- version — оптимістичне блокування (If-Match).

CREATE TABLE curator_note
(
    id                uuid          NOT NULL,
    student_id        uuid          NOT NULL,
    group_id          uuid          NOT NULL,
    body              varchar(2000) NOT NULL,
    author_account_id uuid,
    created_by        varchar(100)  NOT NULL,
    updated_by        varchar(100)  NOT NULL,
    created_at        timestamptz   NOT NULL,
    updated_at        timestamptz   NOT NULL,
    version           bigint        NOT NULL DEFAULT 0,
    CONSTRAINT pk_curator_note PRIMARY KEY (id),
    CONSTRAINT fk_curator_note_student FOREIGN KEY (student_id) REFERENCES student (id) ON DELETE CASCADE,
    CONSTRAINT fk_curator_note_group FOREIGN KEY (group_id) REFERENCES student_group (id),
    CONSTRAINT ck_curator_note_body CHECK (btrim(body) <> '')
);

CREATE INDEX idx_curator_note_group_student ON curator_note (group_id, student_id, created_at DESC);
CREATE INDEX idx_curator_note_student ON curator_note (student_id);
