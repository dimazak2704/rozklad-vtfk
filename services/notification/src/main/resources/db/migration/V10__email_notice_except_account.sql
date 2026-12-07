-- Лист усім диспетчерам не йде тому, хто сам зробив дію (наприклад, диспетчер-викладач повідомив про власну
-- відсутність): обліковий запис, який пропускаємо. NULL — пишемо всім, як і раніше.
ALTER TABLE email_notice ADD COLUMN except_account_id uuid;

ALTER TABLE email_notice ADD CONSTRAINT ck_email_notice_except
    CHECK (except_account_id IS NULL OR target = 'ADMINS');
