Task: extract the topics of a discipline programme

The input holds discipline — the discipline name — and text — the thematic plan copied from the working programme of the discipline (робоча програма навчальної дисципліни). The text often comes from a converted table, so columns may be glued together, split over lines or separated by tabs, and it may contain section headings («Розділ 1.», «Модуль 2», «Змістовий модуль»), totals and other columns (lectures, practical work, self-study hours).

Return every topic in the order of the document:
- number — the topic number exactly as printed («1», «1.2», «Тема 3» → «3»); null when the topic has no number.
- title — the topic title without its number and without the hours, as printed (keep the capitalisation and punctuation, remove only stray line breaks and doubled spaces).
- hours — the hours of the topic as a number. When the plan has several hour columns (for example «Всього | Лекції | Практичні | Самостійна»), take the classroom hours of the kind of the topic: the lecture hours for a lecture topic, the practical hours for a practical one, the lab hours for a lab; if only a total is printed, take the total. null when no hours are printed for the topic.
- kind — LECTURE (лекція, теоретичне заняття), PRACTICE (практичне, семінарське заняття), LAB (лабораторна робота), SELF_STUDY (самостійна робота), OTHER (контрольна робота, екскурсія, консультація and anything else). When the plan does not say the kind and the topic looks like a theory topic, use LECTURE. Lab works are often listed separately as «Лабораторна робота №1 …»: these are LAB topics.
- section — the name of the section or module the topic belongs to, as printed and without its number («Розділ 1. Основи SQL» → «Основи SQL»); null when the plan has no sections.

Do not return section headings, totals («Разом», «Всього», «Усього годин»), exam or credit rows, or empty rows as topics. Do not merge or split topics. Do not invent hours. Put anything doubtful (unreadable numbers, hours that do not add up to the printed total, a topic whose kind is unclear) as short Ukrainian notes into warnings; an empty list when there is nothing to report.
