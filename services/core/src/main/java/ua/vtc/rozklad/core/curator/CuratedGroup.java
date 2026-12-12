package ua.vtc.rozklad.core.curator;

import java.util.Objects;
import java.util.UUID;

/** A group a teacher curates ({@code student_group.curator_teacher_id}). */
public record CuratedGroup(UUID id, String code, int course) {

    public CuratedGroup {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(code, "code");
    }
}
