-- rating: формула рейтингу як налаштування коледжу (R-01, DEC-13, DEC-31: власна таблиця модуля з version).
-- Один рядок; config — RatingScheme у jsonb. Оцінки 12- і 100-бальних журналів спершу переводяться у 5-бальну за
-- таблицею налаштувань журналу (journal_setting.rating_conversion, OWNER-FEEDBACK D-F1), тому окремого
-- «максимуму шкали» тут немає: максимум — 5.
CREATE TABLE rating_scheme
(
    id         uuid         NOT NULL,
    config     jsonb        NOT NULL,
    updated_by varchar(100),
    created_at timestamptz  NOT NULL,
    updated_at timestamptz  NOT NULL,
    version    bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_rating_scheme PRIMARY KEY (id),
    CONSTRAINT ck_rating_scheme_single CHECK (id = 'b3000000-0000-4000-8000-000000000001'),
    CONSTRAINT ck_rating_scheme_config CHECK (jsonb_typeof(config) = 'object')
);

-- Типова формула (бачення диплома, DEC-13; уточнюється з коледжем, ROADMAP §11 п. 7): успішність до 90,
-- додаткові до 10, разом до 100; «на» = 0 з коефіцієнтом у знаменнику; «зар» не враховується; допуск — регіональне
-- замовлення без «на», двійок і пропущених підсумків; ліміти 40% і 10% (входять у 40%), округлення вниз,
-- від усіх студентів регіонального замовлення; рівні бали — за успішністю, потім за всіма додатковими.
INSERT INTO rating_scheme (id, config, created_at, updated_at)
VALUES ('b3000000-0000-4000-8000-000000000001',
        '{"academicMax": 90, "extraCap": 10, "totalCap": 100, "notCertified": "ZERO", "credit": "EXCLUDE",
          "admission": {"fundings": ["REGIONAL_ORDER"], "excludeNotCertified": true, "excludeUnsatisfactory": true,
                        "excludeMissing": true},
          "limits": {"scholarshipPercent": 40, "specialPercent": 10, "specialInsideScholarship": true,
                     "rounding": "FLOOR", "base": "ELIGIBLE"},
          "tieBreak": ["ACADEMIC", "EXTRA_RAW"], "decimals": 2}',
        now(), now());
