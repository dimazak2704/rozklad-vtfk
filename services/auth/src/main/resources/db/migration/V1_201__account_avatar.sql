-- Фото облікових записів (диплом, P-02, ROADMAP §5.5, DEC-08). Джерело — claim picture з ID token Google; auth
-- завантажує його лише з *.googleusercontent.com (без жодних облікових даних), перекодовує в JPEG до 256 px без
-- метаданих (EXIF теж) і віддає за адресою /auth/avatars/{id}?v&sig з HMAC. version змінюється з кожною зміною
-- фото чи видимості, тож стара підписана адреса перестає працювати. Рядок може існувати без фото: «приховати»
-- або запам'ятоване джерело (стандартний силует Google, видалене фото).
CREATE TABLE account_avatar (
    account_id  uuid PRIMARY KEY REFERENCES account (id) ON DELETE CASCADE,
    image       bytea,                              -- JPEG; NULL = фото немає
    source_hash bytea,                              -- SHA-256 адреси picture, з якої взято (чи свідомо не взято) фото
    hidden      boolean     NOT NULL DEFAULT false, -- «Приховати моє фото»: не показувати нікому
    version     bigint      NOT NULL DEFAULT 0,
    fetched_at  timestamptz,
    updated_at  timestamptz NOT NULL,
    CONSTRAINT ck_account_avatar_image CHECK (image IS NULL OR octet_length(image) BETWEEN 1 AND 262144),
    CONSTRAINT ck_account_avatar_source CHECK (source_hash IS NULL OR octet_length(source_hash) = 32),
    CONSTRAINT ck_account_avatar_version CHECK (version >= 0)
);
