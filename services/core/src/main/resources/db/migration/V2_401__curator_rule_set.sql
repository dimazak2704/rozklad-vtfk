-- curator: прозорий набір правил куратора (C-06, DEC-20, DEC-31) — один рядок з версією, власна таблиця модуля
-- (не coursework settings). Пороги пропусків без поважної причини: 20 і 40 годин за семестр; threshold_scope —
-- за який проміжок рахувати години для порогів (SEMESTER — від початку семестру, MONTH — найгірший місяць).
-- Параметри ризику читає RiskRules (2-5a): скільки двійок / «на» / заборгованостей робить студента «у ризику»,
-- середній бал (у 5-бальній після переведення) нижче якого — ризик, і з якого рівня пропусків.

CREATE TABLE curator_rule_set
(
    id                     uuid         NOT NULL,
    absence_warn_hours     integer      NOT NULL,
    absence_critical_hours integer      NOT NULL,
    threshold_scope        varchar(16)  NOT NULL,
    risk_twos_min          integer      NOT NULL,
    risk_not_certified_min integer      NOT NULL,
    risk_average_below     numeric(3, 2) NOT NULL,
    risk_absence_level     varchar(16)  NOT NULL,
    risk_debts_min         integer      NOT NULL,
    updated_by             varchar(100),
    created_at             timestamptz  NOT NULL,
    updated_at             timestamptz  NOT NULL,
    version                bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_curator_rule_set PRIMARY KEY (id),
    CONSTRAINT ck_curator_rule_set_single CHECK (id = 'c4000000-0000-4000-8000-000000000001'),
    CONSTRAINT ck_curator_rule_set_thresholds
        CHECK (absence_warn_hours >= 1 AND absence_critical_hours > absence_warn_hours
            AND absence_critical_hours <= 1000),
    CONSTRAINT ck_curator_rule_set_scope CHECK (threshold_scope IN ('SEMESTER', 'MONTH')),
    CONSTRAINT ck_curator_rule_set_twos CHECK (risk_twos_min BETWEEN 1 AND 100),
    CONSTRAINT ck_curator_rule_set_not_certified CHECK (risk_not_certified_min BETWEEN 1 AND 100),
    CONSTRAINT ck_curator_rule_set_average CHECK (risk_average_below BETWEEN 1.00 AND 5.00),
    CONSTRAINT ck_curator_rule_set_absence_level CHECK (risk_absence_level IN ('WARN', 'CRITICAL')),
    CONSTRAINT ck_curator_rule_set_debts CHECK (risk_debts_min BETWEEN 1 AND 50)
);

INSERT INTO curator_rule_set (id, absence_warn_hours, absence_critical_hours, threshold_scope, risk_twos_min,
                              risk_not_certified_min, risk_average_below, risk_absence_level, risk_debts_min,
                              created_at, updated_at)
VALUES ('c4000000-0000-4000-8000-000000000001', 20, 40, 'SEMESTER', 2, 1, 3.00, 'WARN', 1, now(), now());
