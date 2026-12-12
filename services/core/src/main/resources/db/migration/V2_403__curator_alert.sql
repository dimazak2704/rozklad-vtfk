-- curator: сповіщення куратора про поріг пропусків (C-07, лейн 3-3a). AlertEvaluator після кожної зміни журналу
-- групи і щоночі порівнює години без поважної причини з порогами curator_rule_set і записує рядок, коли студент
-- уперше досяг порогу в цьому періоді. Один рядок на (студент, семестр, вид, поріг, період): повторно про той самий
-- поріг не повідомляємо. period_key — 'SEMESTER' або місяць 'YYYY-MM' (коли пороги рахуються помісячно).
-- notification забирає непідтверджені рядки (GET /api/internal/notify/curator/digests) і підтверджує доставку
-- (POST …/alerts/ack, acked_at). Непідтверджений рядок, умова якого вже не виконується (оцінку виправили, внесли
-- довідку), AlertEvaluator видаляє, тож куратор не отримує хибного сигналу. Імен тут немає — лише id.

CREATE TABLE curator_alert
(
    id             uuid        NOT NULL,
    student_id     uuid        NOT NULL,
    group_id       uuid        NOT NULL,
    semester_id    uuid        NOT NULL,
    kind           varchar(32) NOT NULL,
    threshold      integer     NOT NULL,
    period_key     varchar(8)  NOT NULL,
    level          varchar(16) NOT NULL,
    measured_hours integer     NOT NULL,
    raised_at      timestamptz NOT NULL,
    acked_at       timestamptz,
    CONSTRAINT pk_curator_alert PRIMARY KEY (id),
    CONSTRAINT fk_curator_alert_student FOREIGN KEY (student_id) REFERENCES student (id) ON DELETE CASCADE,
    CONSTRAINT fk_curator_alert_group FOREIGN KEY (group_id) REFERENCES student_group (id) ON DELETE CASCADE,
    CONSTRAINT fk_curator_alert_semester FOREIGN KEY (semester_id) REFERENCES semester (id) ON DELETE CASCADE,
    CONSTRAINT uq_curator_alert UNIQUE (student_id, semester_id, kind, threshold, period_key),
    CONSTRAINT ck_curator_alert_kind CHECK (kind IN ('ABSENCES')),
    CONSTRAINT ck_curator_alert_level CHECK (level IN ('WARN', 'CRITICAL')),
    CONSTRAINT ck_curator_alert_threshold CHECK (threshold >= 1 AND measured_hours >= threshold),
    CONSTRAINT ck_curator_alert_period CHECK (period_key = 'SEMESTER' OR period_key ~ '^[0-9]{4}-[0-9]{2}$')
);

-- notification читає лише непідтверджені
CREATE INDEX idx_curator_alert_pending ON curator_alert (group_id, raised_at) WHERE acked_at IS NULL;
