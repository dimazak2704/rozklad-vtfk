package ua.vtc.rozklad.core.journal.internal;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradeScaleSource;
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
 * @param scale     the gradebook's effective grade scale and where it comes from (D-F1)
 * @param version   the gradebook row's version (the optimistic lock of its own scale)
 * @param ownSubgroups the subgroups an OWNER teaches here (load items and scheduled pairs, 0 = the whole group);
 *                  empty for every other role
 * @param closedAt  when the statement was closed ({@code null}: open; lane 3-1a): cells, columns, the formula,
 *                  the scale and the subgroups are locked
 * @param closedBy  who closed it ({@code null}: open)
 */
public record GradebookAccess(UUID gradebookId, UUID semesterId, LocalDate semesterStart, LocalDate semesterEnd,
                              UUID bellProfileId, GroupRef group, UUID curatorTeacherId, DisciplineRef discipline,
                              long revision, GradebookRole role, UUID accountId, UUID teacherId, String actor,
                              List<UUID> owners, boolean split, List<Integer> groupSubgroups, String stamp,
                              LocalDate substituteSince, EffectiveScale scale, long version,
                              Set<Integer> ownSubgroups, Instant closedAt, String closedBy) {

    public static final String ADMIN_ACTOR = "Адміністратор";

    public GradebookAccess {
        owners = List.copyOf(owners);
        groupSubgroups = List.copyOf(groupSubgroups);
        ownSubgroups = Set.copyOf(ownSubgroups);
    }

    /**
     * The role of a caller (design §11.2), most capable first: OWNER; ADMIN (reads everything, writes with a
     * reason); SUBSTITUTE (its own pairs); CURATOR (reads); VIEWER (a teacher of the group reads its other
     * gradebooks, D-F2). Empty: the gradebook is not the caller's.
     */
    public static Optional<GradebookRole> roleOf(boolean owner, boolean admin, boolean substitute, boolean curator,
                                                 boolean viewer) {
        if (owner) {
            return Optional.of(GradebookRole.OWNER);
        }
        if (admin) {
            return Optional.of(GradebookRole.ADMIN);
        }
        if (substitute) {
            return Optional.of(GradebookRole.SUBSTITUTE);
        }
        if (curator) {
            return Optional.of(GradebookRole.CURATOR);
        }
        return viewer ? Optional.of(GradebookRole.VIEWER) : Optional.empty();
    }

    /** The statement is closed (J-03): only lesson logs, topics, student labels and retakes are written. */
    public boolean closed() {
        return closedAt != null;
    }

    /** Roles that only read: the curator and a viewer. */
    public boolean readsOnly() {
        return role == GradebookRole.CURATOR || role == GradebookRole.VIEWER;
    }

    /**
     * The subgroups whose students the caller may write (D-F2); empty: no limit. Only an OWNER who teaches some
     * subgroups and not the whole group is limited; ADMIN and a substitute (on its own pairs) are not.
     */
    public Set<Integer> writeSubgroups() {
        if (role != GradebookRole.OWNER || ownSubgroups.isEmpty() || ownSubgroups.contains(0)) {
            return Set.of();
        }
        return ownSubgroups;
    }

    /**
     * The subgroup limit for writing in {@code column}: none in a pair the caller teaches as a substitute while its
     * access lasts (the substitute stands in for that pair's teacher, D-F2 «substitute on the own pair»), otherwise
     * {@link #writeSubgroups()}.
     */
    public Set<Integer> writeSubgroups(JournalColumn column) {
        return substitutesIn(column) ? Set.of() : writeSubgroups();
    }

    /** The caller may write {@code column} as far as subgroups go (a whole-group column: yes, students apart). */
    public boolean writesSubgroup(JournalColumn column) {
        Set<Integer> limit = writeSubgroups(column);
        int number = column.getSubgroupNumber();
        return limit.isEmpty() || number == 0 || limit.contains(number);
    }

    /** A pair the caller teaches as a substitute whose access has not ended (§11.2). */
    public boolean substitutesIn(JournalColumn column) {
        return ownsAsSubstitute(column) && !column.date().isBefore(substituteSince);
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
        return role != GradebookRole.SUBSTITUTE || substitutesIn(column);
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

    /** A gradebook's scale and where it comes from. */
    public record EffectiveScale(GradeScale scale, GradeScaleSource source) {

        public static EffectiveScale of(String own, String discipline, String college) {
            if (own != null) {
                return new EffectiveScale(GradeScale.valueOf(own), GradeScaleSource.GRADEBOOK);
            }
            if (discipline != null) {
                return new EffectiveScale(GradeScale.valueOf(discipline), GradeScaleSource.DISCIPLINE);
            }
            return new EffectiveScale(college == null ? GradeScale.FIVE : GradeScale.valueOf(college),
                    GradeScaleSource.COLLEGE);
        }
    }
}
