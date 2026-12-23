-- остання пара заміни на кілька пар підряд; NULL — одна пара (усі рядки, записані до цієї міграції, і заміни на пару)
ALTER TABLE substitution_request ADD COLUMN pair_to integer;

ALTER TABLE substitution_request ADD CONSTRAINT ck_substitution_request_pair_to
    CHECK (pair_to IS NULL OR pair_to > pair);

-- чи лист не вдалося доставити, хоча він був потрібен (адресата відхилено, спроби чи час вичерпано): тоді наступний
-- лист про ту саму заміну пишемо як перший. false — усе інше, зокрема FAILED, бо лист став непотрібним
ALTER TABLE email_message ADD COLUMN undelivered boolean NOT NULL DEFAULT false;

ALTER TABLE email_message ADD CONSTRAINT ck_email_message_undelivered
    CHECK (NOT undelivered OR status = 'FAILED');

-- лист став непотрібним до надсилання (викладач уже відповів, заміну передано іншому): це не збій доставки
ALTER TABLE email_message DROP CONSTRAINT ck_email_message_status;
UPDATE email_message SET status = 'NOT_NEEDED' WHERE status = 'FAILED' AND last_error LIKE 'Неактуальне: замін%';
ALTER TABLE email_message ADD CONSTRAINT ck_email_message_status
    CHECK (status IN ('QUEUED', 'RETRYING', 'SENT', 'FAILED', 'SUPERSEDED', 'NOT_NEEDED'));
