-- journal: колір усього стовпця, як заливка стовпця в Sheets (OWNER-FEEDBACK §1.4). Назва тону палітри дизайн-системи
-- (не hex); перелік допустимих назв тримає сервіс (ColumnColours), тут лише форма назви. NULL — без кольору.
ALTER TABLE journal_column
    ADD COLUMN colour varchar(16),
    ADD CONSTRAINT ck_journal_column_colour CHECK (colour IS NULL OR colour ~ '^[a-z][a-z0-9-]{1,15}$');
