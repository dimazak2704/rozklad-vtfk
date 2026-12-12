package ua.vtc.rozklad.core.journal.internal;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.OptionalInt;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.SubgroupSpan;
import ua.vtc.rozklad.core.contingent.Subgroups;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.SubgroupPeriodDto;

/** Pure rules of who may write which cell when (design §4, §11.1, §11.2). */
final class CellRules {

    private CellRules() {
    }

    /**
     * Why the grade is off the gradebook's scale (D-F1), as the Ukrainian detail of {@code GRADE_OUT_OF_SCALE};
     * {@code null}: no grade or on the scale.
     */
    static String gradeOutOfScale(Integer grade, GradeScale scale) {
        if (grade == null || scale.contains(grade)) {
            return null;
        }
        return scale.outOfScaleDetail();
    }

    /**
     * Why the caller may not write the column now, or {@code null}: a curator and a viewer read only; nobody writes
     * while the statement is closed ({@code FINALS_LOCKED}, lane 3-1a); a substitute writes its own columns until
     * {@code substituteDays} after the pair; an owner of some subgroups does not write another subgroup's column
     * (D-F2) unless it substitutes in that pair; orphaned and hidden columns are read-only; a LESSON column opens at
     * the start of its pair ({@code startsAt} {@code null}: no bell time, the whole day is open).
     */
    static String readOnlyReason(GradebookAccess access, JournalColumn column, LocalDate today, LocalTime now,
                                 LocalTime startsAt, int substituteDays) {
        if (access.readsOnly()) {
            return JournalProblems.READ_ONLY_ROLE;
        }
        if (access.closed()) {
            // закрита відомість (3-1a): жодної клітинки до відкриття адміністратором
            return JournalProblems.FINALS_LOCKED;
        }
        if (!access.writesSubgroup(column)) {
            // власник однієї підгрупи, що заміняв пару іншої, після строку заміни бачить саме цю причину
            return access.ownsAsSubstitute(column) ? JournalProblems.SUBSTITUTE_EXPIRED
                    : JournalProblems.OTHER_SUBGROUP;
        }
        if (access.role() == GradebookRole.SUBSTITUTE) {
            if (!access.ownsAsSubstitute(column)) {
                return JournalProblems.READ_ONLY_ROLE;
            }
            if (today.isAfter(column.date().plusDays(substituteDays))) {
                return JournalProblems.SUBSTITUTE_EXPIRED;
            }
        }
        if (column.getState() == ColumnState.ORPHANED) {
            return JournalProblems.COLUMN_ORPHANED;
        }
        if (column.getState() == ColumnState.HIDDEN) {
            return JournalProblems.COLUMN_HIDDEN;
        }
        if (column.getKind() == ColumnKind.LESSON && !pairStarted(column.date(), startsAt, today, now)) {
            return JournalProblems.PAIR_NOT_STARTED;
        }
        return null;
    }

    static boolean pairStarted(LocalDate date, LocalTime startsAt, LocalDate today, LocalTime now) {
        if (!date.equals(today)) {
            return date.isBefore(today);
        }
        return startsAt == null || !now.isBefore(startsAt);
    }

    /**
     * Whether the student belongs to the column on its date: in the group then and, for a subgroup column, in that
     * subgroup of the discipline (§11.1).
     */
    static boolean inColumn(UUID studentId, JournalColumn column, UUID disciplineId, Collection<GroupMember> members,
                            Collection<SubgroupSpan> subgroups) {
        LocalDate date = column.date();
        boolean member = members.stream()
                .anyMatch(span -> span.student().id().equals(studentId) && span.covers(date));
        if (!member) {
            return false;
        }
        if (column.getSubgroupNumber() == 0) {
            return true;
        }
        return Subgroups.resolve(subgroups, studentId, disciplineId, date)
                .equals(OptionalInt.of(column.getSubgroupNumber()));
    }

    /**
     * Whether a caller limited to some subgroups (D-F2) may write the student in the column: the student's subgroup
     * of the discipline on the column's date is one the caller teaches. No limit: always.
     */
    static boolean inOwnSubgroups(UUID studentId, JournalColumn column, UUID disciplineId, Set<Integer> limit,
                                  Collection<SubgroupSpan> subgroups) {
        if (limit.isEmpty()) {
            return true;
        }
        OptionalInt number = Subgroups.resolve(subgroups, studentId, disciplineId, column.date());
        return number.isPresent() && limit.contains(number.getAsInt());
    }

    /**
     * The student's effective subgroup of the discipline over {@code [from, to]} as periods: the discipline's own
     * assignment wins over the default one on every day ({@link Subgroups#resolve}); days without one are left out.
     */
    static List<SubgroupPeriodDto> subgroupPeriods(Collection<SubgroupSpan> subgroups, UUID studentId,
                                                   UUID disciplineId, LocalDate from, LocalDate to) {
        TreeSet<LocalDate> starts = new TreeSet<>();
        starts.add(from);
        for (SubgroupSpan span : subgroups) {
            if (!span.studentId().equals(studentId)) {
                continue;
            }
            starts.add(span.validFrom());
            if (span.validTo() != null) {
                starts.add(span.validTo().plusDays(1));
            }
        }
        List<SubgroupPeriodDto> periods = new ArrayList<>();
        List<LocalDate> bounds = starts.stream().filter(day -> !day.isBefore(from) && !day.isAfter(to)).toList();
        for (int i = 0; i < bounds.size(); i++) {
            LocalDate start = bounds.get(i);
            LocalDate end = i + 1 < bounds.size() ? bounds.get(i + 1).minusDays(1) : to;
            OptionalInt number = Subgroups.resolve(subgroups, studentId, disciplineId, start);
            if (number.isEmpty()) {
                continue;
            }
            SubgroupPeriodDto last = periods.isEmpty() ? null : periods.getLast();
            if (last != null && last.number() == number.getAsInt() && last.validTo() != null
                    && last.validTo().plusDays(1).equals(start)) {
                periods.set(periods.size() - 1, new SubgroupPeriodDto(last.number(), last.validFrom(), end));
            } else {
                periods.add(new SubgroupPeriodDto(number.getAsInt(), start, end));
            }
        }
        return periods;
    }
}
