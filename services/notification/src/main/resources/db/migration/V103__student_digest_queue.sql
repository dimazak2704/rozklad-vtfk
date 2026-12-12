-- диплом, S-07 (лейн 2-4a): черга дайджестів «Нові оцінки» для студентів. Один рядок на студента. Подія
-- journal.entries.changed (лише id, DEC-09) відкриває або продовжує пакет: since — найраніший момент правки,
-- due_at — коли надсилати (30 хв після останньої правки або 19:00 для DAILY, кінець тиші). Оцінки тут не
-- зберігаються: значення беруться з core в момент надсилання, тож виправлена чи видалена оцінка йде у
-- фінальному стані або не йде зовсім.
CREATE TABLE student_digest_queue
(
    student_id     uuid        NOT NULL,
    -- чи є ненадісланий пакет
    pending        boolean     NOT NULL,
    -- нижня межа пакета (момент найранішої правки) і момент останньої правки
    since          timestamptz,
    last_change_at timestamptz,
    due_at         timestamptz,
    -- до якого моменту зміни вже потрапили в надіслані дайджести (щоб не повторювати їх)
    sent_until     timestamptz,
    attempts       integer     NOT NULL DEFAULT 0,
    updated_at     timestamptz NOT NULL,
    CONSTRAINT pk_student_digest_queue PRIMARY KEY (student_id),
    CONSTRAINT ck_student_digest_queue_pending CHECK (NOT pending
        OR (since IS NOT NULL AND last_change_at IS NOT NULL AND due_at IS NOT NULL)),
    CONSTRAINT ck_student_digest_queue_attempts CHECK (attempts >= 0)
);

-- робітник бере пакети, час яких настав
CREATE INDEX idx_student_digest_queue_due ON student_digest_queue (due_at) WHERE pending;
