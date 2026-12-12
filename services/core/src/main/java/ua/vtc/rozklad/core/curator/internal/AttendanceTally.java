package ua.vtc.rozklad.core.curator.internal;

import java.time.YearMonth;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.curator.ThresholdScope;
import ua.vtc.rozklad.core.journal.StudentAbsence;

/**
 * Pure arithmetic of attendance in hours (C-03): which absences are excused (DEC-14: the mark's own flag, otherwise
 * an excuse of the student covering the date) and the sums and levels against the curator rule set.
 */
final class AttendanceTally {

    private AttendanceTally() {
    }

    /** What made an absence excused. */
    enum ExcusedBy {
        /** The teacher's mark carries the excused flag. */
        MARK,
        /** A curator's excuse (довідка) covers the date. */
        EXCUSE
    }

    /** An absence with its verdict; {@code excuseId} is set when an excuse made it excused. */
    record Counted(StudentAbsence absence, ExcusedBy excusedBy, UUID excuseId) {

        boolean excused() {
            return excusedBy != null;
        }

        Hours hours() {
            return new Hours(absence.hours(), excused() ? absence.hours() : 0);
        }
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

    /** Every absence in the given order with its verdict. */
    static List<Counted> classify(List<StudentAbsence> absences, Collection<ExcuseRange> excuses) {
        Map<UUID, List<ExcuseRange>> byStudent = new HashMap<>();
        for (ExcuseRange excuse : excuses) {
            byStudent.computeIfAbsent(excuse.studentId(), id -> new ArrayList<>()).add(excuse);
        }
        List<Counted> counted = new ArrayList<>(absences.size());
        for (StudentAbsence absence : absences) {
            if (absence.excused()) {
                counted.add(new Counted(absence, ExcusedBy.MARK, null));
                continue;
            }
            ExcuseRange excuse = byStudent.getOrDefault(absence.studentId(), List.of()).stream()
                    .filter(range -> range.covers(absence.studentId(), absence.date()))
                    .findFirst().orElse(null);
            counted.add(excuse == null ? new Counted(absence, null, null)
                    : new Counted(absence, ExcusedBy.EXCUSE, excuse.id()));
        }
        return counted;
    }

    static Map<UUID, Hours> byStudent(Collection<Counted> counted) {
        Map<UUID, Hours> sums = new HashMap<>();
        for (Counted c : counted) {
            sums.merge(c.absence().studentId(), c.hours(), Hours::plus);
        }
        return sums;
    }

    static Map<UUID, Map<YearMonth, Hours>> byStudentAndMonth(Collection<Counted> counted) {
        Map<UUID, Map<YearMonth, Hours>> sums = new HashMap<>();
        for (Counted c : counted) {
            sums.computeIfAbsent(c.absence().studentId(), id -> new HashMap<>())
                    .merge(YearMonth.from(c.absence().date()), c.hours(), Hours::plus);
        }
        return sums;
    }

    static Map<UUID, Map<UUID, Hours>> byStudentAndDiscipline(Collection<Counted> counted) {
        Map<UUID, Map<UUID, Hours>> sums = new HashMap<>();
        for (Counted c : counted) {
            sums.computeIfAbsent(c.absence().studentId(), id -> new HashMap<>())
                    .merge(c.absence().disciplineId(), c.hours(), Hours::plus);
        }
        return sums;
    }

    static Hours sum(Collection<Hours> hours) {
        Hours total = Hours.ZERO;
        for (Hours h : hours) {
            total = total.plus(h);
        }
        return total;
    }

    /**
     * The student's level: SEMESTER scope compares the unexcused hours of the whole range, MONTH scope the worst
     * month's unexcused hours.
     */
    static AbsenceLevel level(CuratorRules rules, Hours whole, Collection<Hours> months) {
        if (rules.thresholdScope() == ThresholdScope.SEMESTER) {
            return rules.levelOf(whole.unexcused());
        }
        int worst = 0;
        for (Hours month : months) {
            worst = Math.max(worst, month.unexcused());
        }
        return rules.levelOf(worst);
    }

    /** Unexcused hours the level is measured on (the whole range or the worst month). */
    static int measured(CuratorRules rules, Hours whole, Collection<Hours> months) {
        if (rules.thresholdScope() == ThresholdScope.SEMESTER) {
            return whole.unexcused();
        }
        return months.stream().mapToInt(Hours::unexcused).max().orElse(0);
    }
}
