-- journal (diploma, lane 1-1a): стовпці контрольних періодів (КП) і їхній розрахунок (PHASE-1-JOURNAL §11.7).
-- Стовпець CONTROL_PERIOD створює синхронізація журналу з періоду виду «Контрольний період» календаря: він стоїть
-- наприкінці періоду, а його значення рахується під час читання з оцінок періоду (не зберігається). Ручне значення
-- (override) — клітинка journal_entry цього стовпця з оцінкою й override_reason.

-- Стовпець КП, чийого періоду в календарі вже немає (або період більше не стосується групи), лишається лише для
-- читання так само, як стовпець пари, якої вже немає в розкладі: стан ORPHANED.
ALTER TABLE journal_column DROP CONSTRAINT ck_journal_column_orphan;
ALTER TABLE journal_column
    ADD CONSTRAINT ck_journal_column_orphan CHECK (state <> 'ORPHANED' OR kind IN ('LESSON', 'CONTROL_PERIOD'));

-- Налаштування розрахунку одного стовпця КП. period_id — м'яке посилання на calendar_period (без FK): видалений
-- чи звужений період лишає стовпець «відʼєднаним» (detached) лише для читання, з останніми межами. number — порядок
-- КП групи в семестрі (КП1, КП2, …) за початком періоду.
CREATE TABLE control_period_config
(
    column_id    uuid         NOT NULL,
    gradebook_id uuid         NOT NULL,
    period_id    uuid         NOT NULL,
    number       smallint     NOT NULL,
    period_title varchar(300) NOT NULL,
    starts_on    date         NOT NULL,
    ends_on      date         NOT NULL,
    detached     boolean      NOT NULL DEFAULT false,
    source_mode  varchar(16)  NOT NULL DEFAULT 'PERIOD_AUTO',
    include_kinds text[]      NOT NULL DEFAULT '{LESSON,MODULE,CONTROL,LAB,COURSE_PROJECT,OTHER}',
    rounding     varchar(8)   NOT NULL DEFAULT 'HALF_UP',
    decimals     smallint     NOT NULL DEFAULT 0,
    min_grades   smallint     NOT NULL DEFAULT 1,
    created_at   timestamptz  NOT NULL,
    updated_at   timestamptz  NOT NULL,
    version      bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_control_period_config PRIMARY KEY (column_id),
    CONSTRAINT fk_control_period_config_column FOREIGN KEY (column_id) REFERENCES journal_column (id)
        ON DELETE CASCADE,
    CONSTRAINT fk_control_period_config_gradebook FOREIGN KEY (gradebook_id) REFERENCES gradebook (id)
        ON DELETE CASCADE,
    CONSTRAINT uq_control_period_config_period UNIQUE (gradebook_id, period_id),
    CONSTRAINT ck_control_period_config_number CHECK (number BETWEEN 1 AND 99),
    CONSTRAINT ck_control_period_config_dates CHECK (ends_on >= starts_on),
    CONSTRAINT ck_control_period_config_mode CHECK (source_mode IN ('PERIOD_AUTO', 'EXPLICIT')),
    CONSTRAINT ck_control_period_config_kinds
        CHECK (include_kinds <@ ARRAY ['LESSON','MODULE','CONTROL','LAB','COURSE_PROJECT','OTHER']::text[]),
    CONSTRAINT ck_control_period_config_rounding CHECK (rounding IN ('HALF_UP', 'FLOOR', 'CEIL')),
    CONSTRAINT ck_control_period_config_decimals CHECK (decimals IN (0, 1)),
    CONSTRAINT ck_control_period_config_min_grades CHECK (min_grades BETWEEN 1 AND 50)
);

CREATE INDEX idx_control_period_config_gradebook ON control_period_config (gradebook_id);

-- Стовпці, які викладач позначив сам: included = true додає стовпець (у PERIOD_AUTO — поза періодом чи видом,
-- у EXPLICIT — це весь перелік), included = false прибирає його з PERIOD_AUTO. Стовпець-джерело зник — рядок теж.
CREATE TABLE control_period_source
(
    column_id        uuid    NOT NULL,
    source_column_id uuid    NOT NULL,
    included         boolean NOT NULL,
    CONSTRAINT pk_control_period_source PRIMARY KEY (column_id, source_column_id),
    CONSTRAINT fk_control_period_source_config FOREIGN KEY (column_id) REFERENCES control_period_config (column_id)
        ON DELETE CASCADE,
    CONSTRAINT fk_control_period_source_column FOREIGN KEY (source_column_id) REFERENCES journal_column (id)
        ON DELETE CASCADE,
    CONSTRAINT ck_control_period_source_self CHECK (column_id <> source_column_id)
);

CREATE INDEX idx_control_period_source_column ON control_period_source (source_column_id);
