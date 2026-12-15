-- A whole-group lesson replaced by a discipline taught in subgroups (e.g. ЕУ → Ін.мова): subgroup 1 takes
-- new_teacher_id / new_room_id, subgroup 2 takes these. Both null for every other change.
ALTER TABLE change
    ADD COLUMN second_teacher_id uuid,
    ADD COLUMN second_room_id    uuid,
    ADD CONSTRAINT fk_change_second_teacher FOREIGN KEY (second_teacher_id) REFERENCES teacher (id),
    ADD CONSTRAINT fk_change_second_room FOREIGN KEY (second_room_id) REFERENCES room (id),
    ADD CONSTRAINT ck_change_second_room_needs_teacher CHECK (second_room_id IS NULL OR second_teacher_id IS NOT NULL);

CREATE INDEX idx_change_second_teacher ON change (second_teacher_id) WHERE second_teacher_id IS NOT NULL;
