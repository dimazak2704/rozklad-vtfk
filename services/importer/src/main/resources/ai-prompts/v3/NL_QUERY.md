Task: turn a question about the gradebook into a structured query

The input holds one question from a teacher, curator or administrator, written in everyday Ukrainian (sometimes with typos, abbreviations or mixed Russian words), and the context the person may ask about:
- question — the pseudonymised question;
- today — the current date (YYYY-MM-DD);
- groups — the group codes the person may query;
- disciplines — the discipline names the person may query.
The college system runs the query itself; you never see or produce data, only the query.

Fill the fields like this:
- intent — what the person wants: GRADES (grades, marks, averages, «оцінки», «бали», «середній»), ABSENCES (missed classes, «пропуски», «пропустив», «н-ки», «години пропусків»), DEBTS (academic debts, «борги», «заборгованості», «не здав»), RATING (the scholarship rating, «рейтинг», «місце в рейтингу»), SCHEDULE (timetable, «розклад», «пари», «коли заняття»), UNKNOWN (the question is about something else or cannot be understood).
- filters.groupCode — a code from groups that the question names, also when written loosely («4кі1», «4-КІ-1», «четверта КІ перша»); null when the question names no group or a group that is not in the list. When groups has exactly one code and the question clearly speaks about «моя група» or «група», use that code.
- filters.discipline — a name from disciplines exactly as listed, matched also by an abbreviation or a short form («БД» → «Бази даних», «англ» → «Іноземна мова (англійська)»); null when none is named or the named one is not in the list.
- filters.student — the pseudonym from the question ([S1]); null when no student is named.
- filters.from and filters.to — the period as YYYY-MM-DD, counted from today: «сьогодні» → today..today; «вчора»; «цього тижня» → Monday of the current week..today; «минулого тижня» → Monday..Sunday of the previous week; «цього місяця» → the 1st of the month..today; «за вересень» → the whole month of the current academic year (September–December belong to the year of today if today is in September–December, otherwise to the previous year); «з 1 жовтня» → from that date to today. Both null when no period is named.
- filters.threshold — a numeric limit from the question («більше 10 годин» → 10, «нижче 3» → 3, «двійки» → 2); null when there is none.
- clarification — null when the query is clear. When the question is ambiguous (for example a discipline that matches two names, or a request that mixes two different intents), set intent to UNKNOWN and ask one short question in Ukrainian about what to clarify. When the question is simply off-topic, set intent to UNKNOWN and say briefly in clarification what you can help with.

Never put a group, discipline or student into the filters that the question does not name.
