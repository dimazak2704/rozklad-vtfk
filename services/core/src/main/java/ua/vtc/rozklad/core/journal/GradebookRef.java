package ua.vtc.rozklad.core.journal;

import java.util.Objects;
import java.util.UUID;

/**
 * A gradebook for other modules: ids only (no names; a module that shows one reads the catalog itself).
 *
 * @param revision grows with every change of the gradebook (cells, columns, the column sync)
 */
public record GradebookRef(UUID id, UUID semesterId, UUID groupId, UUID disciplineId, long revision) {

    public GradebookRef {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(semesterId, "semesterId");
        Objects.requireNonNull(groupId, "groupId");
        Objects.requireNonNull(disciplineId, "disciplineId");
    }
}
