Task: recognise the layout of a group list table

The input describes an Excel or CSV file with a list of the students of one group: sheets — each with its name and its first rows as arrays of cells. Cell values are masked: student names are replaced by pseudonyms ([S1], [S2], …), record book numbers by [RECORD_BOOK], e-mails by [EMAIL], phones by [PHONE], other long numbers by [NUMBER]. A cell with a full name «surname first name patronymic» becomes one pseudonym; when the name is split over several columns, each part becomes the same pseudonym of that student or a placeholder such as [NAME]. The college system applies your layout to the real file, so be exact about rows and column indexes.

Fill the fields like this:
- sheet — the name of the sheet that holds the list; null when the file has only one sheet.
- headerRow — the 1-based number of the row with column titles («№», «ПІБ», «Прізвище», «Ім'я», «По батькові», «№ залікової книжки», «Телефон», «Підгрупа», «Дата народження», «Форма навчання», «Примітка»); null when there is no header row.
- firstDataRow — the 1-based number of the first row with a student. Title rows such as «Список студентів групи 4КІ1» and empty rows above the header do not count.
- lastDataRow — the 1-based number of the last student row when the list is followed by other rows (signatures, «Куратор», totals, notes); null when the students go to the end of the shown rows.
- columns — one entry per column that has a role, with index (0-based) and role:
  FULL_NAME — the whole name in one cell; LAST_NAME, FIRST_NAME, MIDDLE_NAME — parts of the name in separate columns; RECORD_BOOK — record book number; EMAIL; PHONE; SUBGROUP — subgroup number (1 or 2); BIRTH_DATE; FUNDING — budget or contract («бюджет», «контракт», «б», «к», «держзамовлення»); NOTE — a free note; ROW_NUMBER — the running number; IGNORE — anything else, including empty columns. Decide by the header and by the values together; when there is no header, decide by the values alone.
- nameOrder — the order of the parts inside FULL_NAME. The names are masked, so decide by the header text and the convention:
  - a header «ПІБ», «П.І.Б.», «Прізвище, ім'я, по батькові», «Прізвище та ім'я», «Студент», «Здобувач освіти», or no header at all → LAST_FIRST_MIDDLE (the usual order in Ukrainian lists);
  - a header that starts with the first name: «Ім'я та прізвище», «Ім'я Прізвище» → FIRST_LAST; «Ім'я, по батькові, прізвище» → FIRST_MIDDLE_LAST;
  - UNKNOWN only when there is no FULL_NAME column (the name is split over LAST_NAME, FIRST_NAME, MIDDLE_NAME).
- confidence — from 0 to 1, how sure you are of the whole layout.
- warnings — short Ukrainian notes about anything doubtful (two candidate sheets, merged cells, a column whose role is unclear); an empty list when everything is clear.
