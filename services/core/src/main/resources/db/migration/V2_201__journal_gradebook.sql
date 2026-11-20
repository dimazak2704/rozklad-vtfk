-- journal: один журнал на семестр × групу × дисципліну (дизайн §11.1); підгрупа — у стовпці, не в журналі.
-- Власника не зберігаємо: його визначають під час запиту з навантаження й розкладу (§11.2).
-- revision зростає з кожною зміною журналу (ETag), synced_at — коли синхронізація востаннє змінила його стовпці.
CREATE TABLE gradebook
(
    id            uuid        NOT NULL,
    semester_id   uuid        NOT NULL,
    group_id      uuid        NOT NULL,
    discipline_id uuid        NOT NULL,
    revision      bigint      NOT NULL DEFAULT 0,
    synced_at     timestamptz,
    created_at    timestamptz NOT NULL,
    updated_at    timestamptz NOT NULL,
    version       bigint      NOT NULL DEFAULT 0,
    CONSTRAINT pk_gradebook PRIMARY KEY (id),
    CONSTRAINT fk_gradebook_semester FOREIGN KEY (semester_id) REFERENCES semester (id),
    CONSTRAINT fk_gradebook_group FOREIGN KEY (group_id) REFERENCES student_group (id),
    CONSTRAINT fk_gradebook_discipline FOREIGN KEY (discipline_id) REFERENCES discipline (id),
    CONSTRAINT uq_gradebook UNIQUE (semester_id, group_id, discipline_id)
);

CREATE INDEX idx_gradebook_group ON gradebook (group_id, semester_id);
CREATE INDEX idx_gradebook_discipline ON gradebook (discipline_id);

-- Стовпець журналу. LESSON — пара розкладу (слот: дата, пара, підгрупа; 0 = уся група), її синхронізує ColumnSync
-- зі знімком заняття (походження, вид, викладач, онлайн, зміна). Заняття видаляє нова публікація розкладу:
-- посилання стає NULL, а стовпець знову прив'язується за слотом. ORPHANED — пари вже немає, але є записи;
-- HIDDEN — викладач сховав стовпець. Решта видів — власні стовпці викладача з назвою.
CREATE TABLE journal_column
(
    id                uuid        NOT NULL,
    gradebook_id      uuid        NOT NULL,
    kind              varchar(16) NOT NULL,
    subgroup_number   integer     NOT NULL DEFAULT 0,
    slot_date         date,
    slot_pair         integer,
    lesson_id         uuid,
    lesson_origin     varchar(16),
    lesson_kind       varchar(16),
    teacher_id        uuid,
    online            boolean,
    change_id         uuid,
    state             varchar(16) NOT NULL DEFAULT 'ACTIVE',
    moved_from_date   date,
    moved_from_pair   integer,
    title             varchar(100),
    short_title       varchar(20),
    anchor_date       date,
    position          integer     NOT NULL DEFAULT 0,
    label_id          uuid,
    counts_in_average boolean     NOT NULL DEFAULT true,
    created_at        timestamptz NOT NULL,
    updated_at        timestamptz NOT NULL,
    version           bigint      NOT NULL DEFAULT 0,
    CONSTRAINT pk_journal_column PRIMARY KEY (id),
    CONSTRAINT fk_journal_column_gradebook FOREIGN KEY (gradebook_id) REFERENCES gradebook (id) ON DELETE CASCADE,
    CONSTRAINT fk_journal_column_lesson FOREIGN KEY (lesson_id) REFERENCES lesson (id) ON DELETE SET NULL,
    CONSTRAINT fk_journal_column_teacher FOREIGN KEY (teacher_id) REFERENCES teacher (id),
    CONSTRAINT fk_journal_column_label FOREIGN KEY (label_id) REFERENCES journal_label (id),
    CONSTRAINT ck_journal_column_kind
        CHECK (kind IN ('LESSON', 'CONTROL_PERIOD', 'MODULE', 'CONTROL', 'LAB', 'COURSE_PROJECT', 'OTHER')),
    CONSTRAINT ck_journal_column_state CHECK (state IN ('ACTIVE', 'ORPHANED', 'HIDDEN')),
    CONSTRAINT ck_journal_column_orphan CHECK (state <> 'ORPHANED' OR kind = 'LESSON'),
    CONSTRAINT ck_journal_column_subgroup CHECK (subgroup_number >= 0),
    CONSTRAINT ck_journal_column_pair CHECK (slot_pair IS NULL OR slot_pair BETWEEN 1 AND 8),
    CONSTRAINT ck_journal_column_slot
        CHECK ((kind = 'LESSON') = (slot_date IS NOT NULL AND slot_pair IS NOT NULL AND lesson_origin IS NOT NULL
            AND lesson_kind IS NOT NULL AND online IS NOT NULL)),
    CONSTRAINT ck_journal_column_title CHECK (kind = 'LESSON' OR (title IS NOT NULL AND btrim(title) <> '')),
    CONSTRAINT ck_journal_column_moved_from
        CHECK ((moved_from_date IS NULL) = (moved_from_pair IS NULL) AND (moved_from_date IS NULL OR kind = 'LESSON'))
);

-- одна пара — один стовпець у журналі для кожної підгрупи
CREATE UNIQUE INDEX uq_journal_column_slot ON journal_column (gradebook_id, slot_date, slot_pair, subgroup_number)
    WHERE kind = 'LESSON';
CREATE INDEX idx_journal_column_gradebook ON journal_column (gradebook_id, kind);
CREATE INDEX idx_journal_column_lesson ON journal_column (lesson_id);
CREATE INDEX idx_journal_column_teacher ON journal_column (teacher_id);
CREATE INDEX idx_journal_column_label ON journal_column (label_id);
