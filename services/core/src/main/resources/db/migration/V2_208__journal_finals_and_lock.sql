-- journal (diploma, lane 3-1a): семестрова підсумкова, іспит, формула підсумкової й закриття відомості (J-03).
--
-- Підсумкова (SEMESTER_FINAL) — системний стовпець наприкінці семестру: її значення рахується під час читання за
-- формулою з КП, іспиту чи всіх оцінок (не зберігається); ручне значення — клітинка цього стовпця з оцінкою й
-- причиною, як у КП, а «на» в ній — студент не атестований. Іспит (EXAM) — стовпець, куди викладач ставить оцінки
-- іспиту; він є в журналі, коли формою контролю дисципліни в семестрі є іспит. Обидва не входять у середній бал.
ALTER TABLE journal_column DROP CONSTRAINT ck_journal_column_kind;
ALTER TABLE journal_column
    ADD CONSTRAINT ck_journal_column_kind
        CHECK (kind IN ('LESSON', 'CONTROL_PERIOD', 'MODULE', 'CONTROL', 'LAB', 'COURSE_PROJECT', 'OTHER',
                        'SEMESTER_FINAL', 'EXAM'));

-- одна підсумкова й один іспит на журнал
CREATE UNIQUE INDEX uq_journal_column_final ON journal_column (gradebook_id, kind)
    WHERE kind IN ('SEMESTER_FINAL', 'EXAM');

-- Формула підсумкової: типова коледжу (journal_final_setting, один рядок) і, за потреби, власна журналу
-- (final_formula). preset — як рахується семестрова частина: середнє КП, зважене КП (kp_weights: [{"number": 1,
-- "weight": 0.4}, …]) або середнє всіх оцінок. Коли форма контролю — іспит, підсумкова = (1 − exam_weight) ×
-- семестрова частина + exam_weight × іспит. Налаштування коледжу — окрема таблиця без зовнішніх ключів: її рядок не
-- залежить від журналів.
CREATE TABLE journal_final_setting
(
    id          uuid          NOT NULL,
    preset      varchar(16)   NOT NULL,
    kp_weights  jsonb         NOT NULL DEFAULT '[]',
    exam_weight numeric(4, 3) NOT NULL DEFAULT 0.5,
    rounding    varchar(8)    NOT NULL DEFAULT 'HALF_UP',
    updated_by  varchar(100),
    created_at  timestamptz   NOT NULL,
    updated_at  timestamptz   NOT NULL,
    version     bigint        NOT NULL DEFAULT 0,
    CONSTRAINT pk_journal_final_setting PRIMARY KEY (id),
    CONSTRAINT ck_journal_final_setting_single CHECK (id = 'b3000000-0000-4000-8000-000000000001'),
    CONSTRAINT ck_journal_final_setting_preset CHECK (preset IN ('KP_AVERAGE', 'KP_WEIGHTED', 'GRADES_AVERAGE')),
    CONSTRAINT ck_journal_final_setting_weights CHECK (jsonb_typeof(kp_weights) = 'array'),
    CONSTRAINT ck_journal_final_setting_exam_weight CHECK (exam_weight > 0 AND exam_weight <= 1),
    CONSTRAINT ck_journal_final_setting_rounding CHECK (rounding IN ('HALF_UP', 'FLOOR', 'CEIL'))
);

-- Типова формула коледжу (DEC-24): середнє КП, округлення HALF_UP; з іспитом — 0,5 семестру + 0,5 іспиту.
INSERT INTO journal_final_setting (id, preset, kp_weights, exam_weight, rounding, created_at, updated_at)
VALUES ('b3000000-0000-4000-8000-000000000001', 'KP_AVERAGE', '[]', 0.5, 'HALF_UP', now(), now());

-- Власна формула журналу. control_form (NULL — з навантаження) задає форму контролю, якщо навантаження її не знає
-- або каже інакше. Закриття відомості закріплює за журналом формулу й форму контролю, з якими рахувалися підсумкові
-- (pinned: ROW — рядок скопійовано з формули коледжу, CONTROL — до власної формули дописано форму контролю);
-- відкриття це знімає.
CREATE TABLE final_formula
(
    id           uuid          NOT NULL,
    gradebook_id uuid          NOT NULL,
    preset       varchar(16)   NOT NULL,
    kp_weights   jsonb         NOT NULL DEFAULT '[]',
    exam_weight  numeric(4, 3) NOT NULL DEFAULT 0.5,
    rounding     varchar(8)    NOT NULL DEFAULT 'HALF_UP',
    control_form varchar(16),
    pinned       varchar(8),
    updated_by   varchar(100),
    created_at   timestamptz   NOT NULL,
    updated_at   timestamptz   NOT NULL,
    version      bigint        NOT NULL DEFAULT 0,
    CONSTRAINT pk_final_formula PRIMARY KEY (id),
    CONSTRAINT fk_final_formula_gradebook FOREIGN KEY (gradebook_id) REFERENCES gradebook (id) ON DELETE CASCADE,
    CONSTRAINT uq_final_formula_gradebook UNIQUE (gradebook_id),
    CONSTRAINT ck_final_formula_preset CHECK (preset IN ('KP_AVERAGE', 'KP_WEIGHTED', 'GRADES_AVERAGE')),
    CONSTRAINT ck_final_formula_weights CHECK (jsonb_typeof(kp_weights) = 'array'),
    CONSTRAINT ck_final_formula_exam_weight CHECK (exam_weight > 0 AND exam_weight <= 1),
    CONSTRAINT ck_final_formula_rounding CHECK (rounding IN ('HALF_UP', 'FLOOR', 'CEIL')),
    CONSTRAINT ck_final_formula_pinned CHECK (pinned IS NULL OR pinned IN ('ROW', 'CONTROL')),
    CONSTRAINT ck_final_formula_control_form CHECK (control_form IS NULL OR control_form IN ('EXAM', 'CREDIT', 'NONE'))
);

-- Закриття відомості (DEC-23): викладач закриває, адміністратор відкриває з причиною. Поки відомість закрита,
-- клітинки, стовпці, формулу, шкалу й підгрупи журналу не змінити (409 FINALS_LOCKED); борги ліквідує перескладання.
ALTER TABLE gradebook
    ADD COLUMN closed_at         timestamptz,
    ADD COLUMN closed_by         varchar(100),
    ADD COLUMN closed_by_account uuid,
    ADD CONSTRAINT ck_gradebook_closed CHECK ((closed_at IS NULL) = (closed_by IS NULL));

CREATE INDEX idx_gradebook_closed ON gradebook (semester_id, group_id) WHERE closed_at IS NOT NULL;

-- Журнал закриттів і відкриттів: хто, коли, чому, з яким переліком перевірок і скільки боргів відкрито чи знято.
CREATE TABLE gradebook_close_log
(
    id                uuid         NOT NULL,
    gradebook_id      uuid         NOT NULL,
    action            varchar(8)   NOT NULL,
    at                timestamptz  NOT NULL,
    actor             varchar(100) NOT NULL,
    actor_account_id  uuid,
    reason            varchar(500),
    checklist         jsonb        NOT NULL DEFAULT '[]',
    debts_opened      integer      NOT NULL DEFAULT 0,
    debts_withdrawn   integer      NOT NULL DEFAULT 0,
    CONSTRAINT pk_gradebook_close_log PRIMARY KEY (id),
    CONSTRAINT fk_gradebook_close_log_gradebook FOREIGN KEY (gradebook_id) REFERENCES gradebook (id)
        ON DELETE CASCADE,
    CONSTRAINT ck_gradebook_close_log_action CHECK (action IN ('CLOSE', 'REOPEN')),
    CONSTRAINT ck_gradebook_close_log_reason CHECK (action <> 'REOPEN' OR (reason IS NOT NULL AND btrim(reason) <> ''))
);

CREATE INDEX idx_gradebook_close_log_gradebook ON gradebook_close_log (gradebook_id, at DESC);

-- перескладання записується в аудит журналу окремою дією
ALTER TABLE journal_entry_audit DROP CONSTRAINT ck_journal_entry_audit_op;
ALTER TABLE journal_entry_audit
    ADD CONSTRAINT ck_journal_entry_audit_op
        CHECK (op IN ('CREATE', 'UPDATE', 'DELETE', 'MOVE', 'DELETE_COLUMN', 'CONFIG', 'RETAKE'));

-- Наявні журнали отримують підсумкову наприкінці свого семестру, а ті, де в навантаженні є іспит, ще й іспит;
-- нові журнали — під час синхронізації стовпців (FinalsSync).
INSERT INTO journal_column (id, gradebook_id, kind, subgroup_number, title, short_title, anchor_date, position,
                            counts_in_average, created_at, updated_at, version)
SELECT gen_random_uuid(), g.id, 'SEMESTER_FINAL', 0, 'Підсумкова', 'Підс.', s.ends_on, 990, false, now(), now(), 0
FROM gradebook g
         JOIN semester s ON s.id = g.semester_id
WHERE NOT EXISTS (SELECT 1 FROM journal_column c WHERE c.gradebook_id = g.id AND c.kind = 'SEMESTER_FINAL');

INSERT INTO journal_column (id, gradebook_id, kind, subgroup_number, title, short_title, anchor_date, position,
                            counts_in_average, created_at, updated_at, version)
SELECT gen_random_uuid(), g.id, 'EXAM', 0, 'Іспит', 'Іспит', s.ends_on, 950, false, now(), now(), 0
FROM gradebook g
         JOIN semester s ON s.id = g.semester_id
WHERE EXISTS (SELECT 1 FROM load_item li
              WHERE li.semester_id = g.semester_id AND li.group_id = g.group_id
                AND li.discipline_id = g.discipline_id AND li.control_form = 'EXAM')
  AND NOT EXISTS (SELECT 1 FROM journal_column c WHERE c.gradebook_id = g.id AND c.kind = 'EXAM');

-- нові стовпці змінюють тіло читання журналів: нова ревізія
UPDATE gradebook SET revision = revision + 1;
