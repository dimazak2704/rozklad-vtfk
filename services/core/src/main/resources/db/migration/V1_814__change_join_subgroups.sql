-- A pair taught in subgroups replaced by one whole-group pair of another discipline (order №49 of 05.11.2026:
-- 3КІ2, pair 1, Ін.мова «Крисак Л./Харченко О.» → ТМС, Довгань). A REPLACE_DISCIPLINE of one subgroup's lesson
-- (original_lesson_id) names the other subgroup's lesson at the same pair in swap_lesson_id: both are cancelled
-- and one whole-group lesson (subgroup_number 0) takes their place. Such a change does not split the pair.
ALTER TABLE change DROP CONSTRAINT ck_change_swap;
ALTER TABLE change ADD CONSTRAINT ck_change_swap CHECK (swap_lesson_id IS NULL
    OR (kind IN ('SWAP', 'MERGE_SUBGROUPS', 'REPLACE_DISCIPLINE') AND pair_from = pair_to));

ALTER TABLE change ADD CONSTRAINT ck_change_join_subgroups CHECK (kind <> 'REPLACE_DISCIPLINE'
    OR swap_lesson_id IS NULL OR (subgroup_number = 0 AND second_teacher_id IS NULL));
