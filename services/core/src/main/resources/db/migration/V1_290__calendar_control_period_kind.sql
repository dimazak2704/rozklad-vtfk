-- calendar (diploma, lane 1-1a): контрольний період (КП) як вид календарного періоду (PHASE-1-JOURNAL §11.7).
-- КП — період з ефектом INFO: пари не змінює, а лише позначає проміжок, оцінки якого журнал зводить у стовпець КП.
-- КП не потрапляє ні в примітки дня на сайті й у боті, ні в примітки розпоряджень: public_note = false.

ALTER TABLE period_kind
    ADD COLUMN public_note boolean NOT NULL DEFAULT true;

-- Вбудований вид із фіксованим id: на нього посилається журнал (PeriodKind.CONTROL_PERIOD_ID). Без шаблону
-- примітки, бо примітки цей вид не має. Код «КП» зайнятий власним видом диспетчера — тоді вбудований вид
-- отримує код «КПР» (код вбудованого виду не змінюється, а журнал шукає вид за id, не за кодом).
INSERT INTO period_kind (id, code, name, effect, color, aliases, note_template, builtin, active, position,
                         public_note, created_at, updated_at, version)
SELECT 'a1000000-0000-4000-8000-000000000016',
       CASE WHEN EXISTS (SELECT 1 FROM period_kind WHERE lower(code) = lower('КП')) THEN 'КПР' ELSE 'КП' END,
       'Контрольний період', 'INFO', NULL, '{}', NULL, true, true, 160, false, now(), now(), 0
WHERE NOT EXISTS (SELECT 1 FROM period_kind WHERE id = 'a1000000-0000-4000-8000-000000000016');

-- вид без приміток не має й шаблону примітки (перевіряє також сервіс)
ALTER TABLE period_kind
    ADD CONSTRAINT ck_period_kind_note_template CHECK (public_note OR note_template IS NULL);

-- періоди виду читаються за семестром і видом (стовпці КП журналу)
CREATE INDEX idx_calendar_period_semester_kind ON calendar_period (semester_id, kind_id);
