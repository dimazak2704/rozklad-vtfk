-- налаштування сповіщень облікового запису (диплом, лейн 0b-3a): головні перемикачі Telegram і пошти, тихі години
-- й лише відхилення від типових значень NotificationKind по каналах і режиму дайджесту:
-- {"ORDER_TEACHER": {"EMAIL": true}, "STUDENT_GRADES_DIGEST": {"TELEGRAM": false, "mode": "DAILY"}}.
-- Відтепер це єдине джерело й для листів: /api/notify/email/me читає та пише канал EMAIL тут.
CREATE TABLE notification_preference
(
    account_id          uuid        NOT NULL,
    telegram_enabled    boolean     NOT NULL DEFAULT true,
    email_enabled       boolean     NOT NULL DEFAULT true,
    overrides           jsonb       NOT NULL DEFAULT '{}'::jsonb,
    -- київський час; from > to — вікно через північ (типово 22:00–07:30, DEC-20)
    quiet_hours_enabled boolean     NOT NULL DEFAULT true,
    quiet_from          time        NOT NULL DEFAULT '22:00',
    quiet_to            time        NOT NULL DEFAULT '07:30',
    updated_at          timestamptz NOT NULL,
    version             bigint      NOT NULL DEFAULT 0,
    CONSTRAINT pk_notification_preference PRIMARY KEY (account_id),
    CONSTRAINT ck_notification_preference_overrides CHECK (jsonb_typeof(overrides) = 'object'),
    CONSTRAINT ck_notification_preference_quiet CHECK (quiet_from <> quiet_to)
);

-- перенесення налаштувань листів: головний перемикач, вибір видів (як канал EMAIL) і версія (відкрита сторінка
-- «Сповіщення» зберігає без 409). Таблиця email_preference лишається, але більше не пишеться.
INSERT INTO notification_preference (account_id, email_enabled, overrides, updated_at, version)
SELECT p.account_id,
       p.enabled,
       COALESCE((SELECT jsonb_object_agg(o.key, jsonb_build_object('EMAIL', o.value))
                 FROM jsonb_each(p.overrides) AS o
                 WHERE jsonb_typeof(o.value) = 'boolean'), '{}'::jsonb),
       p.updated_at,
       p.version
FROM email_preference p;

-- повідомлення, маршрутизовані ChannelRouter: вид сповіщення й адресат, щоб воркер перед надсиланням перевірив
-- прив'язку й обліковий запис ще раз (персональні дані — лише в особистий чат адресата, ROADMAP §5.6)
ALTER TABLE outbound_message
    ADD COLUMN notification_kind varchar(40),
    ADD COLUMN account_id        uuid;

ALTER TABLE outbound_message
    ADD CONSTRAINT ck_outbound_message_routed CHECK ((notification_kind IS NULL) = (account_id IS NULL)
        AND (notification_kind IS NULL OR binding_id IS NOT NULL));

ALTER TABLE outbound_message DROP CONSTRAINT ck_outbound_message_purpose;
ALTER TABLE outbound_message
    ADD CONSTRAINT ck_outbound_message_purpose CHECK (purpose IN ('ORDER_GROUP', 'ORDER_TEACHER', 'ORDER_ADMIN',
        'SUBSTITUTION_REQUEST', 'SUBSTITUTION_NOTICE', 'SUBSTITUTION_REMINDER', 'SUBSTITUTION_STATUS',
        'SUBSTITUTION_ADMIN', 'ABSENCE_ADMIN', 'GENERATION_ADMIN', 'DIGEST', 'TEST', 'NOTIFICATION'));
