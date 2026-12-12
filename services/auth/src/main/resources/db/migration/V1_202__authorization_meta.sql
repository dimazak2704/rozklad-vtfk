-- Опис сесій входу для «Активні сеанси» (диплом, P-05). Сама сесія — рядок SPRING_SESSION; її id — секрет cookie,
-- тому назовні йде лише цей випадковий id, записаний в атрибут сесії під час входу. Сирий User-Agent і повна
-- IP-адреса не зберігаються: лише браузер, система і мережа (/24, /64). Рядки старші за абсолютний строк сесії
-- видаляє SignInSessionCleanup; завершення сесії видаляє її рядок одразу.
CREATE TABLE authorization_meta (
    id         uuid PRIMARY KEY,
    account_id uuid        NOT NULL REFERENCES account (id) ON DELETE CASCADE,
    method     varchar(20) NOT NULL CHECK (method IN ('PASSWORD', 'GOOGLE')),
    browser    varchar(40),
    os         varchar(40),
    ip_prefix  cidr,
    created_at timestamptz NOT NULL
);
CREATE INDEX ix_authorization_meta_account ON authorization_meta (account_id);
CREATE INDEX ix_authorization_meta_created ON authorization_meta (created_at);
