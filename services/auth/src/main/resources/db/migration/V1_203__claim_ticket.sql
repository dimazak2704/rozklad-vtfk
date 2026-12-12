-- Коди активації студентів (диплом, S-02, ROADMAP §5.8, DEC-34). Core видає код на папірці й реєструє тут лише
-- його SHA-256 разом з наперед вибраним id облікового запису. Студент вводить код на /claim, auth тримає квиток у
-- сесії й після входу через Google створює (або прив'язує) обліковий запис STUDENT з цим id. Auth ніколи не кличе
-- core: стан «використано» core читає звідси через внутрішній API.
CREATE TABLE claim_ticket (
    id           uuid PRIMARY KEY,                   -- = id коду в core (student_claim.id)
    code_hash    bytea        NOT NULL,              -- SHA-256 нормалізованого коду; самого коду тут немає
    account_id   uuid         NOT NULL,              -- обліковий запис, який створить або прив'яже вхід
    display_name varchar(200) NOT NULL,              -- ім'я для нового облікового запису
    student_hint varchar(120) NOT NULL,              -- «Прізвище І.» для підтвердження «Ви — …?»
    group_code   varchar(32),
    email_domain varchar(255),                       -- NULL = лише загальне правило домену для студентів
    expires_at   timestamptz  NOT NULL,
    revoked_at   timestamptz,
    used_at      timestamptz,
    created_at   timestamptz  NOT NULL,
    created_by   varchar(100) NOT NULL,
    CONSTRAINT uq_claim_ticket_code UNIQUE (code_hash),
    CONSTRAINT ck_claim_ticket_hash CHECK (octet_length(code_hash) = 32),
    CONSTRAINT ck_claim_ticket_domain CHECK (email_domain IS NULL OR email_domain = lower(email_domain)),
    CONSTRAINT ck_claim_ticket_final CHECK (revoked_at IS NULL OR used_at IS NULL)
);
-- один відкритий код на обліковий запис: реєстрація нового відкликає попередні в тій самій транзакції
CREATE UNIQUE INDEX uq_claim_ticket_open_account ON claim_ticket (account_id)
    WHERE revoked_at IS NULL AND used_at IS NULL;
CREATE INDEX ix_claim_ticket_expires ON claim_ticket (expires_at);

-- Спроби коду в журналі входу: метод CLAIM рахує невдалі коди для обмеження перебору (ClaimThrottle), а вхід через
-- Google з кодом пише свої відмови (CLAIM_INVALID, CLAIM_CONFLICT). Лічильники блокування пароля їх не бачать.
ALTER TABLE login_attempt DROP CONSTRAINT login_attempt_method_check;
ALTER TABLE login_attempt ADD CONSTRAINT login_attempt_method_check
    CHECK (method IN ('PASSWORD', 'GOOGLE', 'PASSWORD_CHANGE', 'PASSWORD_SET', 'CLAIM'));
ALTER TABLE login_attempt DROP CONSTRAINT login_attempt_outcome_check;
ALTER TABLE login_attempt ADD CONSTRAINT login_attempt_outcome_check
    CHECK (outcome IN ('SUCCESS', 'BAD_CREDENTIALS', 'LOCKED', 'THROTTLED', 'DISABLED', 'REVOKED', 'NOT_ALLOWED',
                       'DOMAIN_MISMATCH', 'EMAIL_UNVERIFIED', 'IDENTITY_CONFLICT', 'PROVIDER_ERROR', 'CLAIM_STARTED',
                       'CLAIM_INVALID', 'CLAIM_CONFLICT'));
CREATE INDEX ix_login_attempt_claim ON login_attempt (ip_prefix, occurred_at DESC) WHERE method = 'CLAIM';
