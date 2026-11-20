-- reports: підписанти документів за видом звіту («Заступник директора з навчальної роботи ____ І. Прізвище»).
-- Список одного виду змінюють цілком (PUT зі version набору, 409 на застарілу версію), тому версія живе в
-- report_signatory_set, а report_signatory — його упорядкований вміст (position від 1).

CREATE TABLE report_signatory_set
(
    kind       varchar(64)  NOT NULL,
    created_at timestamptz  NOT NULL,
    updated_at timestamptz  NOT NULL,
    updated_by varchar(100) NOT NULL,
    version    bigint       NOT NULL DEFAULT 0,
    CONSTRAINT pk_report_signatory_set PRIMARY KEY (kind),
    CONSTRAINT ck_report_signatory_set_kind CHECK (kind ~ '^[a-z][a-z0-9-]{1,63}$')
);

CREATE TABLE report_signatory
(
    kind      varchar(64)  NOT NULL,
    position  integer      NOT NULL,
    title     varchar(200) NOT NULL,
    full_name varchar(200),
    CONSTRAINT pk_report_signatory PRIMARY KEY (kind, position),
    CONSTRAINT fk_report_signatory_set FOREIGN KEY (kind) REFERENCES report_signatory_set (kind) ON DELETE CASCADE,
    CONSTRAINT ck_report_signatory_position CHECK (position >= 1),
    CONSTRAINT ck_report_signatory_title CHECK (btrim(title) <> '')
);
