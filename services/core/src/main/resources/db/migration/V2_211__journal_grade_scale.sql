-- journal: шкала оцінювання на журнал (OWNER-FEEDBACK D-F1). Шкала журналу — його власна (gradebook.grade_scale),
-- інакше типова шкала дисципліни (discipline_grade_scale), інакше типова шкала коледжу (journal_setting). FIVE —
-- 1..5, TWELVE — 1..12 (шкільний компонент), HUNDRED — 0..100. Середні, КП і підсумки рахуються у шкалі журналу;
-- для рейтингу оцінку інших шкал переводять у 5-бальну за таблицею налаштувань (rating_conversion), не кодом.

-- Налаштування журналу коледжу: один рядок (DEC-31: модуль тримає свої налаштування з version, не в settings).
CREATE TABLE journal_setting
(
    id                  uuid         NOT NULL,
    default_grade_scale varchar(16)  NOT NULL,
    rating_conversion   jsonb        NOT NULL,
    updated_by          varchar(100),
    created_at          timestamptz  NOT NULL,
    updated_at          timestamptz  NOT NULL,
    version             bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_journal_setting PRIMARY KEY (id),
    CONSTRAINT ck_journal_setting_single CHECK (id = 'b2000000-0000-4000-8000-000000000001'),
    CONSTRAINT ck_journal_setting_scale CHECK (default_grade_scale IN ('FIVE', 'TWELVE', 'HUNDRED')),
    CONSTRAINT ck_journal_setting_conversion CHECK (jsonb_typeof(rating_conversion) = 'object')
);

-- Типова таблиця переведення в 5-бальну (припущення до відповіді коледжу, ROADMAP §11): 1–3 → 2, 4–6 → 3,
-- 7–9 → 4, 10–12 → 5; для 100-бальної — національна шкала 0–59 → 2, 60–74 → 3, 75–89 → 4, 90–100 → 5.
INSERT INTO journal_setting (id, default_grade_scale, rating_conversion, created_at, updated_at)
VALUES ('b2000000-0000-4000-8000-000000000001', 'FIVE',
        '{"twelve": [{"from": 1, "to": 3, "value": 2}, {"from": 4, "to": 6, "value": 3},
                     {"from": 7, "to": 9, "value": 4}, {"from": 10, "to": 12, "value": 5}],
          "hundred": [{"from": 0, "to": 59, "value": 2}, {"from": 60, "to": 74, "value": 3},
                      {"from": 75, "to": 89, "value": 4}, {"from": 90, "to": 100, "value": 5}]}',
        now(), now());

-- Типова шкала дисципліни (задає адміністратор); немає рядка — шкала коледжу.
CREATE TABLE discipline_grade_scale
(
    discipline_id uuid        NOT NULL,
    grade_scale   varchar(16) NOT NULL,
    updated_by    varchar(100),
    created_at    timestamptz NOT NULL,
    updated_at    timestamptz NOT NULL,
    version       bigint      NOT NULL DEFAULT 0,
    CONSTRAINT pk_discipline_grade_scale PRIMARY KEY (discipline_id),
    CONSTRAINT fk_discipline_grade_scale_discipline FOREIGN KEY (discipline_id) REFERENCES discipline (id)
        ON DELETE CASCADE,
    CONSTRAINT ck_discipline_grade_scale CHECK (grade_scale IN ('FIVE', 'TWELVE', 'HUNDRED'))
);

-- Власна шкала журналу; NULL — успадковує дисципліну й коледж. Коли адміністратор змінює типову шкалу, журнали з
-- оцінками, що її успадковували, отримують тут свою колишню шкалу: оцінки не опиняються в чужій шкалі.
ALTER TABLE gradebook
    ADD COLUMN grade_scale varchar(16),
    ADD CONSTRAINT ck_gradebook_grade_scale CHECK (grade_scale IS NULL OR grade_scale IN ('FIVE', 'TWELVE', 'HUNDRED'));

-- межі типу оцінки тепер 0..100 (HUNDRED); шкалу журналу перевіряє сервіс
ALTER TABLE journal_entry
    DROP CONSTRAINT ck_journal_entry_grade,
    ADD CONSTRAINT ck_journal_entry_grade CHECK (grade IS NULL OR grade BETWEEN 0 AND 100);
