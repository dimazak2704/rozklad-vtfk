-- диплом, S-07 (лейн 2-4a): заміни з опублікованого розпорядження, про які треба сказати студентам. Рядок
-- пишеться в транзакції обробки order.published (тексти рядка розпорядження, без даних студентів); робітник
-- питає core, кого зі студентів зачіпає заміна (підгрупа на дату), і кладе кожному сповіщення
-- STUDENT_SUBSTITUTION у вхідні та в особистий чат. Повтор події нічого не дублює (unique order + change).
CREATE TABLE student_substitution_push
(
    id              uuid         NOT NULL,
    order_id        uuid         NOT NULL,
    change_id       uuid         NOT NULL,
    lesson_date     date         NOT NULL,
    group_code      varchar(40),
    title           varchar(200) NOT NULL,
    html            varchar(4000) NOT NULL,
    status          varchar(16)  NOT NULL,
    attempts        integer      NOT NULL DEFAULT 0,
    next_attempt_at timestamptz  NOT NULL,
    recipients      integer,
    created_at      timestamptz  NOT NULL,
    done_at         timestamptz,
    CONSTRAINT pk_student_substitution_push PRIMARY KEY (id),
    CONSTRAINT uq_student_substitution_push UNIQUE (order_id, change_id),
    CONSTRAINT ck_student_substitution_push_status CHECK (status IN ('PENDING', 'DONE', 'FAILED', 'SKIPPED')),
    CONSTRAINT ck_student_substitution_push_attempts CHECK (attempts >= 0)
);

CREATE INDEX idx_student_substitution_push_due ON student_substitution_push (next_attempt_at)
    WHERE status = 'PENDING';
CREATE INDEX idx_student_substitution_push_created ON student_substitution_push (created_at);
