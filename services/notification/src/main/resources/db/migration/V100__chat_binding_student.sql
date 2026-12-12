-- особистий чат студента (диплом, лейн 1-4a): прив'язка STUDENT до облікового запису й студента контингенту.
-- Лише приватний чат, один активний чат на студента; група — та, у якій студент навчався в момент прив'язки
-- (оновлюється перевіркою перед кожним надсиланням). digest_enabled — ранковий розклад власної групи о 7:30.
ALTER TABLE chat_binding
    ADD COLUMN student_id uuid,
    ADD COLUMN account_id uuid;

ALTER TABLE chat_binding
    DROP CONSTRAINT ck_chat_binding_type,
    DROP CONSTRAINT ck_chat_binding_group,
    ADD CONSTRAINT ck_chat_binding_type
        CHECK (type IN ('GROUP_CHAT', 'TEACHER', 'ADMIN_CHAT', 'SUBSCRIBER', 'STUDENT')),
    ADD CONSTRAINT ck_chat_binding_group CHECK (type NOT IN ('GROUP_CHAT', 'SUBSCRIBER', 'STUDENT')
        OR (group_id IS NOT NULL AND group_code IS NOT NULL)),
    ADD CONSTRAINT ck_chat_binding_student CHECK (type <> 'STUDENT'
        OR (student_id IS NOT NULL AND account_id IS NOT NULL));

-- студент отримує персональні сповіщення лише в одному чаті
CREATE UNIQUE INDEX uq_chat_binding_student ON chat_binding (student_id) WHERE type = 'STUDENT';
-- маршрутизатор шукає чат адресата за обліковим записом
CREATE INDEX idx_chat_binding_account ON chat_binding (account_id) WHERE type = 'STUDENT';

ALTER TABLE binding_code
    ADD COLUMN student_id uuid,
    ADD COLUMN account_id uuid;

ALTER TABLE binding_code
    DROP CONSTRAINT ck_binding_code_type,
    DROP CONSTRAINT ck_binding_code_group,
    ADD CONSTRAINT ck_binding_code_type
        CHECK (type IN ('GROUP_CHAT', 'TEACHER', 'ADMIN_CHAT', 'SUBSCRIBER', 'STUDENT')),
    ADD CONSTRAINT ck_binding_code_group CHECK (type NOT IN ('GROUP_CHAT', 'SUBSCRIBER', 'STUDENT')
        OR (group_id IS NOT NULL AND group_code IS NOT NULL)),
    ADD CONSTRAINT ck_binding_code_student CHECK (type <> 'STUDENT'
        OR (student_id IS NOT NULL AND account_id IS NOT NULL));

ALTER TABLE outbound_message
    DROP CONSTRAINT ck_outbound_message_binding_type,
    ADD CONSTRAINT ck_outbound_message_binding_type CHECK (binding_type IS NULL
        OR binding_type IN ('GROUP_CHAT', 'TEACHER', 'ADMIN_CHAT', 'SUBSCRIBER', 'STUDENT'));
