-- cabinet (lane 2-3b): позначки «переглянуто» кабінету студента і токен його особистого календаря (ICS).
--
-- cabinet_seen: коли студент востаннє відкривав розділ кабінету (розклад, оцінки, пропуски). Від цього моменту
-- рахуються «нові» заміни, оцінки й пропуски. Позначка лише зростає (seen_at = GREATEST), тож дві вкладки
-- не затирають одна одну; version росте з кожною зміною.
CREATE TABLE cabinet_seen
(
    student_id uuid        NOT NULL,
    area       varchar(16) NOT NULL,
    seen_at    timestamptz NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    version    bigint      NOT NULL DEFAULT 0,
    CONSTRAINT pk_cabinet_seen PRIMARY KEY (student_id, area),
    CONSTRAINT fk_cabinet_seen_student FOREIGN KEY (student_id) REFERENCES student (id) ON DELETE CASCADE,
    CONSTRAINT ck_cabinet_seen_area CHECK (area IN ('SCHEDULE', 'GRADES', 'ABSENCES'))
);

-- cabinet_feed_token: один активний токен календаря на студента. Сам токен не зберігається: лише SHA-256 у hex,
-- тож витік бази не дає адрес підписок. Новий токен (POST /api/student/me/calendar-token) замінює рядок,
-- і стара адреса одразу перестає працювати (404).
CREATE TABLE cabinet_feed_token
(
    id         uuid        NOT NULL,
    student_id uuid        NOT NULL,
    token_hash varchar(64) NOT NULL,
    created_at timestamptz NOT NULL,
    updated_at timestamptz NOT NULL,
    version    bigint      NOT NULL DEFAULT 0,
    CONSTRAINT pk_cabinet_feed_token PRIMARY KEY (id),
    CONSTRAINT fk_cabinet_feed_token_student FOREIGN KEY (student_id) REFERENCES student (id) ON DELETE CASCADE,
    CONSTRAINT uq_cabinet_feed_token_student UNIQUE (student_id),
    CONSTRAINT uq_cabinet_feed_token_hash UNIQUE (token_hash),
    CONSTRAINT ck_cabinet_feed_token_hash CHECK (token_hash ~ '^[0-9a-f]{64}$')
);
