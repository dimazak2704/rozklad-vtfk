-- окреме повідомлення викладачу, що заміну, на яку він розраховував, скасовано чи передано іншому: правка старого
-- повідомлення в Telegram не дає сповіщення
ALTER TABLE outbound_message DROP CONSTRAINT ck_outbound_message_purpose;
ALTER TABLE outbound_message
    ADD CONSTRAINT ck_outbound_message_purpose CHECK (purpose IN ('ORDER_GROUP', 'ORDER_TEACHER', 'ORDER_ADMIN',
        'SUBSTITUTION_REQUEST', 'SUBSTITUTION_NOTICE', 'SUBSTITUTION_REMINDER', 'SUBSTITUTION_STATUS',
        'SUBSTITUTION_WITHDRAWN', 'SUBSTITUTION_ADMIN', 'ABSENCE_ADMIN', 'GENERATION_ADMIN', 'DIGEST', 'TEST'));
