-- journal: план тем (J-02, lane 2-1a). ROADMAP §6 assigned V2_206, but lesson_log is created by V2_213, so on a fresh
-- database V2_206 would run before the table exists: this migration takes the next free number of the journal range.
--
-- Пункт плану тем — тема з годинами одного виду занять. Пункти належать або журналу (план викладача, порядок — position),
-- або дисципліні (теми програми, які імпортер узяв з програми дисципліни; викладач копіює їх у свій план).
-- Увесь план журналу змінюється з gradebook.topic_plan_version (оптимістичне блокування цілого списку).
ALTER TABLE gradebook
    ADD COLUMN topic_plan_version bigint NOT NULL DEFAULT 0;

CREATE TABLE topic_plan_item
(
    id            uuid         NOT NULL,
    gradebook_id  uuid,
    discipline_id uuid,
    position      integer      NOT NULL,
    section       varchar(200),
    title         varchar(500) NOT NULL,
    lesson_kind   varchar(16)  NOT NULL,
    hours         integer      NOT NULL,
    source        varchar(16)  NOT NULL,
    created_at    timestamptz  NOT NULL,
    updated_at    timestamptz  NOT NULL,
    version       bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_topic_plan_item PRIMARY KEY (id),
    CONSTRAINT fk_topic_plan_item_gradebook FOREIGN KEY (gradebook_id) REFERENCES gradebook (id) ON DELETE CASCADE,
    CONSTRAINT fk_topic_plan_item_discipline FOREIGN KEY (discipline_id) REFERENCES discipline (id) ON DELETE CASCADE,
    CONSTRAINT ck_topic_plan_item_owner CHECK ((gradebook_id IS NULL) <> (discipline_id IS NULL)),
    CONSTRAINT ck_topic_plan_item_position CHECK (position >= 0),
    CONSTRAINT ck_topic_plan_item_title CHECK (btrim(title) <> ''),
    CONSTRAINT ck_topic_plan_item_section CHECK (section IS NULL OR btrim(section) <> ''),
    CONSTRAINT ck_topic_plan_item_kind CHECK (lesson_kind IN ('LECTURE', 'PRACTICE', 'LAB', 'SEMINAR', 'OTHER')),
    CONSTRAINT ck_topic_plan_item_hours CHECK (hours BETWEEN 1 AND 200),
    CONSTRAINT ck_topic_plan_item_source CHECK (source IN ('MANUAL', 'PASTE', 'PROGRAM'))
);

CREATE INDEX idx_topic_plan_item_gradebook ON topic_plan_item (gradebook_id, position) WHERE gradebook_id IS NOT NULL;
CREATE INDEX idx_topic_plan_item_discipline ON topic_plan_item (discipline_id, position) WHERE discipline_id IS NOT NULL;

-- запис про пару (V2_213) отримує пункт плану, який пройдено на цій парі; тема лишається текстом, який бачать у шапці.
-- Видалений з плану пункт не стирає тему пари, лише посилання.
ALTER TABLE lesson_log
    ADD COLUMN plan_item_id uuid,
    ADD CONSTRAINT fk_lesson_log_plan_item FOREIGN KEY (plan_item_id) REFERENCES topic_plan_item (id) ON DELETE SET NULL;

CREATE INDEX idx_lesson_log_plan_item ON lesson_log (plan_item_id);
