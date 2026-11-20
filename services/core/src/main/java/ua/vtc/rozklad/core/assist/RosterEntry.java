package ua.vtc.rozklad.core.assist;

import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.core.contingent.StudentRef;

/**
 * One student the AI text is masked against (ROADMAP §5.7): the name parts and, when the caller has them, the record
 * book number and the e-mail. Masking only removes data, so a wider roster than needed is safe; a narrower one leaks.
 *
 * @param middleName   may be {@code null}
 * @param recordBookNo may be {@code null}
 * @param email        may be {@code null}
 */
public record RosterEntry(UUID studentId, String lastName, String firstName, String middleName, String recordBookNo,
                          String email) {

    public RosterEntry {
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(lastName, "lastName");
        Objects.requireNonNull(firstName, "firstName");
    }

    /** Names only, as {@code ContingentQueries} gives them. */
    public static RosterEntry of(StudentRef student) {
        return new RosterEntry(student.id(), student.lastName(), student.firstName(), student.middleName(), null, null);
    }

    /** «Прізвище Ім'я»: how a pseudonym is put back into an AI answer. */
    public String displayName() {
        return lastName + " " + firstName;
    }
}
