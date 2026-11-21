-- journal: що означає колір стовпця (OWNER-FEEDBACK §3, 1f-2: легенда показує колір, лише якщо викладач його пояснив).
-- Без кольору пояснення не зберігається (сервіс прибирає його разом із кольором).
ALTER TABLE journal_column
    ADD COLUMN colour_meaning varchar(100),
    ADD CONSTRAINT ck_journal_column_colour_meaning CHECK (colour_meaning IS NULL OR colour IS NOT NULL);
