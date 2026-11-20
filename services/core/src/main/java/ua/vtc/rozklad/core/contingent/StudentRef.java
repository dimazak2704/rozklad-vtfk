package ua.vtc.rozklad.core.contingent;

import java.util.Comparator;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;

/** A student for other modules and DTOs: id and name parts ({@code middleName} may be {@code null}). */
public record StudentRef(UUID id, String lastName, String firstName, String middleName) {

    /** Roster order: surname, first name, middle name in the Ukrainian alphabet, then id (namesakes stay stable). */
    public static final Comparator<StudentRef> ROSTER_ORDER = Comparator
            .comparing(StudentRef::lastName, UkrainianOrder.NATURAL)
            .thenComparing(StudentRef::firstName, UkrainianOrder.NATURAL)
            .thenComparing(StudentRef::middleName, UkrainianOrder.NATURAL)
            .thenComparing(StudentRef::id);

    public StudentRef {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(lastName, "lastName");
        Objects.requireNonNull(firstName, "firstName");
    }

    /** «Прізвище Ім'я По батькові». */
    public String fullName() {
        return middleName == null ? lastName + " " + firstName : lastName + " " + firstName + " " + middleName;
    }

    /** «Прізвище І. П.», the form of rosters and cell labels. */
    public String shortName() {
        StringBuilder out = new StringBuilder(lastName).append(' ').append(firstName.charAt(0)).append('.');
        if (middleName != null && !middleName.isEmpty()) {
            out.append(' ').append(middleName.charAt(0)).append('.');
        }
        return out.toString();
    }
}
