package ua.vtc.rozklad.core.journal.internal;

import java.util.UUID;

/** A group and a discipline it studies in a semester (JPQL constructor expression). */
public record GroupDiscipline(UUID groupId, UUID disciplineId) {
}
