package ua.vtc.rozklad.core.journal.internal;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalColumn;

/**
 * A gradebook as the caller may see it, resolved per request ({@link JournalAccess}): the gradebook's facts, the
 * caller's role and teacher, the owners and the stamp of everything around the gradebook that its read depends on.
 *
 * @param teacherId the caller's teacher ({@code null} for an account without one)
 * @param actor     who the audit names: the teacher's short name, otherwise «Адміністратор»
 * @param owners    teachers of the load items of the gradebook and the scheduled (not substitute) teachers of its
 *                  ACTIVE LESSON columns (§11.2)
 * @param split     the load splits the discipline into subgroups
 * @param stamp     changes whenever memberships, subgroups, students, dictionaries or student labels touching the
 *                  gradebook change (part of the ETag, §11.4)
 * @param substituteSince the oldest pair date a substitute still has access to (§11.2: its access ends
 *                  {@code app.journal.substitute-access-days} after the pair)
 */
public record GradebookAccess(UUID gradebookId, UUID semesterId, LocalDate semesterStart, LocalDate semesterEnd,
                              UUID bellProfileId, GroupRef group, UUID curatorTeacherId, DisciplineRef discipline,
                              long revision, GradebookRole role, UUID accountId, UUID teacherId, String actor,
                              List<UUID> owners, boolean split, List<Integer> groupSubgroups, String stamp,
                              LocalDate substituteSince) {

    public static final String ADMIN_ACTOR = "Адміністратор";

    public GradebookAccess {
        owners = List.copyOf(owners);
        groupSubgroups = List.copyOf(groupSubgroups);
    }

    /**
     * The role of a caller (design §11.2), most capable first: OWNER; ADMIN (reads everything, writes with a
     * reason); SUBSTITUTE (its own pairs); CURATOR (reads). Empty: the gradebook is not the caller's.
     */
    public static Optional<GradebookRole> roleOf(boolean owner, boolean admin, boolean substitute, boolean curator) {
        if (owner) {
            return Optional.of(GradebookRole.OWNER);
        }
        if (admin) {
            return Optional.of(GradebookRole.ADMIN);
        }
        if (substitute) {
            return Optional.of(GradebookRole.SUBSTITUTE);
        }
        return curator ? Optional.of(GradebookRole.CURATOR) : Optional.empty();
    }

    public UUID groupId() {
        return group.id();
    }

    public UUID disciplineId() {
        return discipline.id();
    }

    /** A column the caller teaches as a substitute: made by a change, taught by the caller. */
    public boolean ownsAsSubstitute(JournalColumn column) {
        return teacherId != null && column.fromChange() && teacherId.equals(column.getTeacherId());
    }

    /**
     * A substitute sees only its own columns whose access has not ended (§11.2); every other role sees all of them.
     */
    public boolean sees(JournalColumn column) {
        return role != GradebookRole.SUBSTITUTE
                || ownsAsSubstitute(column) && !column.date().isBefore(substituteSince);
    }

    /** Owner and ADMIN manage the gradebook (own columns, subgroups, labels); ADMIN with a reason. */
    public boolean manages() {
        return role == GradebookRole.OWNER || role == GradebookRole.ADMIN;
    }

    public boolean writeNeedsReason() {
        return role == GradebookRole.ADMIN;
    }

    public boolean semesterContains(LocalDate date) {
        return !date.isBefore(semesterStart) && !date.isAfter(semesterEnd);
    }
}
