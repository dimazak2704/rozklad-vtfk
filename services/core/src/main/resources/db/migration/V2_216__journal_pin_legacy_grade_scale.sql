-- journal: журнали, оцінки яких поставлено до V2_211 за кодовою типовою шкалою 1..12, лишаються у своїй шкалі
-- (OWNER-FEEDBACK D-F1). V2_211 зробила типовою шкалою коледжу FIVE, і журнал без власної шкали з оцінками 6..12
-- опинився б у 5-бальній шкалі. Тут він отримує власну шкалу так само, як сервіс закріплює її при зміні типової:
-- TWELVE, або HUNDRED, якщо є оцінка понад 12. Журнали, чиї оцінки вміщуються в успадковану шкалу, не змінюються
-- (за самими оцінками 1..5 не видно, за якою шкалою їх ставили).
UPDATE gradebook g
SET grade_scale = CASE WHEN top.grade > 12 THEN 'HUNDRED' ELSE 'TWELVE' END,
    version     = g.version + 1,
    revision    = g.revision + 1
FROM (SELECT e.gradebook_id, max(e.grade) AS grade
      FROM journal_entry e
      WHERE e.grade IS NOT NULL
      GROUP BY e.gradebook_id) top
WHERE top.gradebook_id = g.id
  AND g.grade_scale IS NULL
  AND top.grade > CASE coalesce((SELECT ds.grade_scale FROM discipline_grade_scale ds
                                 WHERE ds.discipline_id = g.discipline_id),
                                (SELECT js.default_grade_scale FROM journal_setting js))
                      WHEN 'FIVE' THEN 5
                      WHEN 'TWELVE' THEN 12
                      ELSE 100
                  END;
