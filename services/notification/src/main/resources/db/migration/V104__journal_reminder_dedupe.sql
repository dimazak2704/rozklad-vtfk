-- диплом, J-11 (лейн 3-3a): нагадування викладачу «пара минула, а присутність не позначено». Один рядок на колонку
-- журналу (пару групи чи підгрупи): нагадування про неї йде лише один раз, хоч робітник перевіряє що 5 хв і хоч
-- би скільки примірників сервісу працювало (вставка з ON CONFLICT). Дані студентів тут не зберігаються.
CREATE TABLE journal_reminder
(
    column_id   uuid        NOT NULL,
    teacher_id  uuid        NOT NULL,
    account_id  uuid        NOT NULL,
    slot_date   date        NOT NULL,
    pair        integer     NOT NULL,
    reminded_at timestamptz NOT NULL,
    CONSTRAINT pk_journal_reminder PRIMARY KEY (column_id),
    CONSTRAINT ck_journal_reminder_pair CHECK (pair BETWEEN 1 AND 12)
);

-- нічне прибирання старих рядків
CREATE INDEX idx_journal_reminder_date ON journal_reminder (slot_date);
