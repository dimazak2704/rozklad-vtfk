-- rating: додаткові бали (R-03). Каталог видів досягнень (налаштування коледжу з version на весь список, DEC-31),
-- заявки студентів із доказом (фото або PDF до 5 МБ, без EXIF) і рішення куратора групи.
-- Офіційний перелік досягнень і хто погоджує — питання до коледжу (ROADMAP §11 п. 7): міграція каталог не заповнює,
-- демо-види додає крок демо-даних.

-- Один рядок: версія всього каталогу (PUT списку з version) і скільки днів після кінця семестру приймаються заявки.
CREATE TABLE rating_extra_catalogue
(
    id                uuid         NOT NULL,
    claim_window_days integer      NOT NULL DEFAULT 14,
    updated_by        varchar(100),
    created_at        timestamptz  NOT NULL,
    updated_at        timestamptz  NOT NULL,
    version           bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_rating_extra_catalogue PRIMARY KEY (id),
    CONSTRAINT ck_rating_extra_catalogue_single CHECK (id = 'b3000000-0000-4000-8000-000000000002'),
    CONSTRAINT ck_rating_extra_catalogue_window CHECK (claim_window_days BETWEEN 0 AND 180)
);

INSERT INTO rating_extra_catalogue (id, created_at, updated_at)
VALUES ('b3000000-0000-4000-8000-000000000002', now(), now());

-- Вид досягнення. Не видаляється (на нього посилаються заявки): прибраний зі списку стає неактивним.
CREATE TABLE rating_extra_type
(
    id                uuid          NOT NULL,
    name              varchar(200)  NOT NULL,
    description       varchar(500),
    points            numeric(5, 2) NOT NULL,
    evidence_required boolean       NOT NULL DEFAULT true,
    active            boolean       NOT NULL DEFAULT true,
    position          integer       NOT NULL,
    created_at        timestamptz   NOT NULL,
    updated_at        timestamptz   NOT NULL,
    version           bigint        NOT NULL DEFAULT 0,
    CONSTRAINT pk_rating_extra_type PRIMARY KEY (id),
    CONSTRAINT ck_rating_extra_type_name CHECK (btrim(name) <> ''),
    CONSTRAINT ck_rating_extra_type_points CHECK (points > 0 AND points <= 100)
);

CREATE UNIQUE INDEX uq_rating_extra_type_active_name ON rating_extra_type (lower(name)) WHERE active;

-- Заявка студента. Бали копіюються з виду в момент подання (зміна каталогу старих заявок не чіпає).
-- Семестр — той, у який припадає дата досягнення; група — та, у якій студент навчається в день подання
-- (її куратор погоджує). Відхилена заявка має причину.
CREATE TABLE rating_extra_claim
(
    id                  uuid          NOT NULL,
    student_id          uuid          NOT NULL,
    group_id            uuid          NOT NULL,
    semester_id         uuid          NOT NULL,
    type_id             uuid          NOT NULL,
    points              numeric(5, 2) NOT NULL,
    title               varchar(300)  NOT NULL,
    achieved_on         date          NOT NULL,
    status              varchar(16)   NOT NULL,
    decision_note       varchar(500),
    decided_by          varchar(100),
    decided_by_account  uuid,
    decided_at          timestamptz,
    created_at          timestamptz   NOT NULL,
    updated_at          timestamptz   NOT NULL,
    version             bigint        NOT NULL DEFAULT 0,
    CONSTRAINT pk_rating_extra_claim PRIMARY KEY (id),
    CONSTRAINT fk_rating_extra_claim_student FOREIGN KEY (student_id) REFERENCES student (id) ON DELETE CASCADE,
    CONSTRAINT fk_rating_extra_claim_group FOREIGN KEY (group_id) REFERENCES student_group (id),
    CONSTRAINT fk_rating_extra_claim_semester FOREIGN KEY (semester_id) REFERENCES semester (id) ON DELETE CASCADE,
    CONSTRAINT fk_rating_extra_claim_type FOREIGN KEY (type_id) REFERENCES rating_extra_type (id),
    CONSTRAINT ck_rating_extra_claim_status CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED')),
    CONSTRAINT ck_rating_extra_claim_points CHECK (points > 0 AND points <= 100),
    CONSTRAINT ck_rating_extra_claim_title CHECK (btrim(title) <> ''),
    CONSTRAINT ck_rating_extra_claim_decided CHECK ((status = 'SUBMITTED') = (decided_at IS NULL)),
    CONSTRAINT ck_rating_extra_claim_reason CHECK (status <> 'REJECTED' OR decision_note IS NOT NULL)
);

-- прогноз і «мої заявки»: заявки студента за семестр
CREATE INDEX idx_rating_extra_claim_student ON rating_extra_claim (student_id, semester_id);
-- черга куратора: заявки груп за станом, новіші першими
CREATE INDEX idx_rating_extra_claim_group ON rating_extra_claim (group_id, status, created_at DESC);
CREATE INDEX idx_rating_extra_claim_type ON rating_extra_claim (type_id);

-- Доказ заявки: один файл, уже очищений (зображення перемальовано без метаданих, PDF перевірено за сигнатурою).
CREATE TABLE rating_extra_evidence
(
    claim_id     uuid         NOT NULL,
    content_type varchar(64)  NOT NULL,
    file_name    varchar(200) NOT NULL,
    size_bytes   integer      NOT NULL,
    content      bytea        NOT NULL,
    created_at   timestamptz  NOT NULL,
    CONSTRAINT pk_rating_extra_evidence PRIMARY KEY (claim_id),
    CONSTRAINT fk_rating_extra_evidence_claim FOREIGN KEY (claim_id) REFERENCES rating_extra_claim (id)
        ON DELETE CASCADE,
    CONSTRAINT ck_rating_extra_evidence_type CHECK (content_type IN ('image/jpeg', 'image/png', 'application/pdf')),
    CONSTRAINT ck_rating_extra_evidence_size CHECK (size_bytes > 0 AND size_bytes <= 5242880)
);
