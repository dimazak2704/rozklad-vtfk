-- contingent: студенти, історія членства в групах, дати джерела фінансування.
-- Статус студента не зберігається: його виводять з історії членства (LEAVE / EXPEL закривають її).

CREATE TABLE student
(
    id             uuid         NOT NULL,
    last_name      varchar(100) NOT NULL,
    first_name     varchar(100) NOT NULL,
    middle_name    varchar(100),
    record_book_no varchar(32),
    email          varchar(254),
    account_id     uuid,
    needs_review   boolean      NOT NULL DEFAULT false,
    note           varchar(500),
    created_at     timestamptz  NOT NULL,
    updated_at     timestamptz  NOT NULL,
    version        bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_student PRIMARY KEY (id),
    CONSTRAINT uq_student_record_book_no UNIQUE (record_book_no),
    CONSTRAINT uq_student_account UNIQUE (account_id),
    CONSTRAINT ck_student_last_name CHECK (btrim(last_name) <> ''),
    CONSTRAINT ck_student_first_name CHECK (btrim(first_name) <> '')
);

CREATE UNIQUE INDEX uq_student_email ON student (lower(email));
CREATE INDEX idx_student_name ON student (last_name, first_name);

-- Періоди навчання в групі [valid_from, valid_to], обидві дати включно; valid_to NULL = досі в групі.
-- Перетини перевіряє сервіс під блокуванням рядка студента (SELECT … FOR UPDATE), як LessonRepository.lockGroupDay.
CREATE TABLE student_membership
(
    id            uuid        NOT NULL,
    student_id    uuid        NOT NULL,
    group_id      uuid        NOT NULL,
    valid_from    date        NOT NULL,
    valid_to      date,
    reason        varchar(16) NOT NULL,
    end_reason    varchar(16),
    order_ref     varchar(100),
    end_order_ref varchar(100),
    created_at    timestamptz NOT NULL,
    updated_at    timestamptz NOT NULL,
    version       bigint      NOT NULL DEFAULT 0,
    CONSTRAINT pk_student_membership PRIMARY KEY (id),
    CONSTRAINT fk_student_membership_student FOREIGN KEY (student_id) REFERENCES student (id) ON DELETE CASCADE,
    CONSTRAINT fk_student_membership_group FOREIGN KEY (group_id) REFERENCES student_group (id),
    CONSTRAINT ck_student_membership_dates CHECK (valid_to IS NULL OR valid_to >= valid_from),
    CONSTRAINT ck_student_membership_reason CHECK (reason IN ('ENROLL', 'TRANSFER', 'PROMOTION', 'RETURN')),
    CONSTRAINT ck_student_membership_end_reason
        CHECK (end_reason IS NULL OR end_reason IN ('TRANSFER', 'PROMOTION', 'LEAVE', 'EXPEL', 'GRADUATE')),
    CONSTRAINT ck_student_membership_end CHECK ((valid_to IS NULL) = (end_reason IS NULL))
);

CREATE INDEX idx_student_membership_group ON student_membership (group_id, valid_from);
CREATE INDEX idx_student_membership_student ON student_membership (student_id, valid_from);

-- Джерело фінансування діє з valid_from до наступного запису (переведення на контракт змінює базу рейтингу).
CREATE TABLE student_funding
(
    id         uuid        NOT NULL,
    student_id uuid        NOT NULL,
    funding    varchar(16) NOT NULL,
    valid_from date        NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    version    bigint      NOT NULL DEFAULT 0,
    CONSTRAINT pk_student_funding PRIMARY KEY (id),
    CONSTRAINT fk_student_funding_student FOREIGN KEY (student_id) REFERENCES student (id) ON DELETE CASCADE,
    CONSTRAINT uq_student_funding_from UNIQUE (student_id, valid_from),
    CONSTRAINT ck_student_funding CHECK (funding IN ('REGIONAL_ORDER', 'CONTRACT', 'OTHER'))
);
