-- диплом, F-04: вхідні сповіщення в застосунку (центр сповіщень). Один рядок = одне повідомлення одному
-- обліковому запису (sub токена). Рядки старші за 90 днів видаляє нічне прибирання (InboxRetention).
CREATE TABLE inbox_item
(
    id         uuid          NOT NULL,
    account_id uuid          NOT NULL,
    -- назва NotificationKind (STUDENT_GRADES_DIGEST, DOCUMENT_READY, …)
    kind       varchar(40)   NOT NULL,
    title      varchar(200)  NOT NULL,
    body       varchar(2000),
    -- шлях усередині застосунку (/s/grades), ніколи не зовнішня адреса
    link       varchar(500),
    -- ідемпотентність: повторна доставка тієї самої події не створює другого рядка
    dedup_key  varchar(200)  NOT NULL,
    created_at timestamptz   NOT NULL,
    read_at    timestamptz,
    CONSTRAINT pk_inbox_item PRIMARY KEY (id),
    CONSTRAINT uq_inbox_item_account_dedup UNIQUE (account_id, dedup_key),
    CONSTRAINT ck_inbox_item_kind CHECK (kind ~ '^[A-Z][A-Z0-9_]*$'),
    CONSTRAINT ck_inbox_item_title CHECK (length(btrim(title)) > 0),
    CONSTRAINT ck_inbox_item_link CHECK (link IS NULL OR (link LIKE '/%' AND link NOT LIKE '//%')),
    CONSTRAINT ck_inbox_item_dedup_key CHECK (length(dedup_key) > 0)
);

-- сторінки «новіші спершу» з курсором (created_at, id)
CREATE INDEX idx_inbox_item_account_page ON inbox_item (account_id, created_at DESC, id DESC);
-- лічильник непрочитаних і «прочитати все»
CREATE INDEX idx_inbox_item_account_unread ON inbox_item (account_id) WHERE read_at IS NULL;
-- прибирання за віком
CREATE INDEX idx_inbox_item_created_at ON inbox_item (created_at);
