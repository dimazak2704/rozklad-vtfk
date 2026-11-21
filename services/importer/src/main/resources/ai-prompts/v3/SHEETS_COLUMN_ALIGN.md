Task: match the columns of a Google Sheets journal to lessons

A teacher kept the gradebook of a group in Google Sheets. The input holds:
- columns — every column of the sheet: index (0-based), header (the masked header text, for example «12.09», «12.09 (2)», «ПІБ», «КП1», «Сем.», «Екз», «Сер.»), filled (how many student cells have a value) and values (a sample of the cell values: grades «1»–«12», «н» or «нб» for an absence, «зар.» for a credit, empty strings);
- lessons — the lessons of this discipline for this group from the timetable: date (YYYY-MM-DD) and pair (pair number).

For every column return:
- index — the index of the column.
- kind — NAME (the column with the students, values are pseudonyms such as [S1]), LESSON (marks or absences of one lesson), CONTROL_PERIOD (a control period mark: «КП», «К.П.», «КП1», «1 КП», «Кон. точка»), SEMESTER (the semester mark: «Сем.», «Семестр», «Підсумкова»), EXAM (exam or credit: «Екз», «Іспит», «Залік», «ДПА»), AVERAGE (an average: «Сер.», «Середній бал»), IGNORE (row numbers, empty columns, comments, anything else).
- date and pair — for LESSON only: the date and pair of the lesson from lessons that the column belongs to; null for every other kind.
  Headers usually give the day and month without a year («12.09», «12/09», «12.IX»): take the year from lessons. When a day has two lessons, the headers are told apart by a pair number («12.09 (2)», «12.09/3», «12.09 2п») or simply by order: the first column of that day goes to the earliest pair of that day, the next one to the next pair. A column whose header is a date and whose values are marks or absences is a LESSON column even when that date is not in lessons: then keep kind LESSON, set date and pair to null and mention the column in warnings. Never move such a column to another date.
- confidence — from 0 to 1 for this column.

Only use dates and pairs from lessons. Report doubtful columns briefly in Ukrainian in warnings (an empty list when there are none).
