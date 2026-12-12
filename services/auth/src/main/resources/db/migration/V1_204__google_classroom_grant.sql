-- Дозвіл викладача на Google Classroom (диплом, I-01, ROADMAP 3-8c). Викладач чи адміністратор окремо погоджується
-- в Google на classroom.courses і classroom.rosters; auth тримає лише refresh token, зашифрований AES-256-GCM ключем
-- з .env (GOOGLE_CLASSROOM_TOKEN_KEY). Core отримує через внутрішній API тільки короткий access token, ніколи
-- refresh token. «Відключити» і «Вийти з інших пристроїв» відкликають дозвіл у Google й видаляють рядок.
CREATE TABLE google_classroom_grant (
    account_id     uuid PRIMARY KEY REFERENCES account (id) ON DELETE CASCADE,
    google_subject varchar(255) NOT NULL,              -- sub облікового запису Google, що дав дозвіл
    google_email   varchar(320) NOT NULL,
    hosted_domain  varchar(255) NOT NULL,              -- hd: дозвіл дає лише обліковий запис Workspace
    scopes         varchar(2000) NOT NULL,             -- видані Google області через пробіл
    key_id         varchar(16)  NOT NULL,              -- який ключ зашифрував токен (ротація ключа)
    refresh_token  bytea        NOT NULL,              -- nonce (12 байт) + шифротекст із тегом GCM
    broken_at      timestamptz,                        -- Google відповів invalid_grant: треба підключити знову
    created_at     timestamptz  NOT NULL,
    updated_at     timestamptz  NOT NULL,
    version        bigint       NOT NULL DEFAULT 0,
    CONSTRAINT ck_google_classroom_grant_token CHECK (octet_length(refresh_token) BETWEEN 29 AND 8192),
    CONSTRAINT ck_google_classroom_grant_domain CHECK (hosted_domain = lower(hosted_domain)),
    CONSTRAINT ck_google_classroom_grant_version CHECK (version >= 0)
);
