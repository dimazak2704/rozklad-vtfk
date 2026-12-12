package ua.vtc.rozklad.core.reports.internal;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.journal.StudentAbsence;

/**
 * Pure arithmetic of the attendance reports (D-01): an absence is excused when the teacher's mark says so or a
 * curator's excuse of the student covers the date (DEC-14), whatever group the excuse was entered in. The journal
 * already dropped cancelled pairs and «в», and counts a pair once however many columns hold it.
 */
final class AbsenceTally {

    private AbsenceTally() {
    }

    /** Missed hours and how many of them are excused. */
    record Hours(int total, int excused) {

        static final Hours ZERO = new Hours(0, 0);

        Hours {
            if (total < 0 || excused < 0 || excused > total) {
                throw new IllegalArgumentException("Hours out of range: " + total + "/" + excused);
            }
        }

        int unexcused() {
            return total - excused;
        }

        Hours plus(Hours other) {
            return new Hours(total + other.total, excused + other.excused);
        }
    }

    /** One absence with its verdict. */
    record Counted(StudentAbsence absence, boolean excused) {

        Hours hours() {
            return new Hours(absence.hours(), excused ? absence.hours() : 0);
        }
    }

    /** Every absence in the given order with its verdict. */
    static List<Counted> classify(List<StudentAbsence> absences, Collection<ExcuseRange> excuses) {
        Map<UUID, List<ExcuseRange>> byStudent = new HashMap<>();
        for (ExcuseRange excuse : excuses) {
            byStudent.computeIfAbsent(excuse.studentId(), id -> new ArrayList<>()).add(excuse);
        }
        List<Counted> counted = new ArrayList<>(absences.size());
        for (StudentAbsence absence : absences) {
            boolean excused = absence.excused() || byStudent.getOrDefault(absence.studentId(), List.of()).stream()
                    .anyMatch(range -> range.covers(absence.studentId(), absence.date()));
            counted.add(new Counted(absence, excused));
        }
        return counted;
    }

    static Map<UUID, Hours> byStudent(Collection<Counted> counted) {
        Map<UUID, Hours> sums = new HashMap<>();
        counted.forEach(c -> sums.merge(c.absence().studentId(), c.hours(), Hours::plus));
        return sums;
    }

    static Map<UUID, Map<UUID, Hours>> byStudentAndDiscipline(Collection<Counted> counted) {
        Map<UUID, Map<UUID, Hours>> sums = new HashMap<>();
        counted.forEach(c -> sums.computeIfAbsent(c.absence().studentId(), id -> new HashMap<>())
                .merge(c.absence().disciplineId(), c.hours(), Hours::plus));
        return sums;
    }

    static Map<UUID, Hours> byDiscipline(Collection<Counted> counted) {
        Map<UUID, Hours> sums = new HashMap<>();
        counted.forEach(c -> sums.merge(c.absence().disciplineId(), c.hours(), Hours::plus));
        return sums;
    }

    static Hours total(Collection<Counted> counted) {
        Hours total = Hours.ZERO;
        for (Counted c : counted) {
            total = total.plus(c.hours());
        }
        return total;
    }
}
