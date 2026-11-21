-- journal: перегляд інших журналів групи (OWNER-FEEDBACK D-F2). Викладач, що веде групу в семестрі (будь-яка
-- дисципліна), відкриває всі журнали цієї групи того семестру лише для читання. Налаштування коледжу, типово увімкнене.
ALTER TABLE journal_setting
    ADD COLUMN teachers_see_group_journals boolean NOT NULL DEFAULT true;
