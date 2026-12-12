-- Статистика блокування (LoginAttempts.stats) виконується для кожної спроби входу, тож її вартість не має рости
-- разом із журналом. Часткові індекси містять лише невдачі (чи лише успіхи): відмови LOCKED/THROTTLED, яких
-- скрипт нагенерує скільки завгодно, запити статистики більше не читають.
-- Індекси створюються на ще невеликій таблиці; statement_timeout ролі auth (application.yml) тут не потрібен.
SET LOCAL statement_timeout = 0;

-- спроба з мережі зі списку shared-networks (NAT коледжу): SHA-256 сесії браузера до входу; NULL — інші мережі
ALTER TABLE login_attempt ADD COLUMN browser_hash bytea;

-- невдачі за ключем (логін, мережа): key_failures і last_failure
CREATE INDEX ix_login_attempt_key_failures ON login_attempt (identifier_hash, ip_prefix, occurred_at DESC)
    WHERE outcome IN ('BAD_CREDENTIALS', 'DISABLED', 'REVOKED') AND device_hash IS NULL;
-- останній успіх за ключем (last_success)
CREATE INDEX ix_login_attempt_key_success ON login_attempt (identifier_hash, ip_prefix, occurred_at DESC)
    WHERE outcome = 'SUCCESS';
-- невдачі логіна з усіх мереж (identifier_failures, глобальні ворота)
CREATE INDEX ix_login_attempt_identifier_failures ON login_attempt (identifier_hash, occurred_at DESC)
    WHERE outcome IN ('BAD_CREDENTIALS', 'DISABLED', 'REVOKED') AND device_hash IS NULL;
-- ті самі невдачі за обліковим записом: логін і e-mail одного акаунта мають один бюджет спроб
CREATE INDEX ix_login_attempt_account_failures ON login_attempt (account_id, occurred_at DESC)
    WHERE outcome IN ('BAD_CREDENTIALS', 'DISABLED', 'REVOKED') AND device_hash IS NULL AND account_id IS NOT NULL;
-- різні логіни, що не ввійшли з мережі (network_identifiers)
CREATE INDEX ix_login_attempt_network_failures ON login_attempt (ip_prefix, occurred_at DESC)
    WHERE method = 'PASSWORD' AND outcome IN ('BAD_CREDENTIALS', 'DISABLED', 'REVOKED') AND device_hash IS NULL;
