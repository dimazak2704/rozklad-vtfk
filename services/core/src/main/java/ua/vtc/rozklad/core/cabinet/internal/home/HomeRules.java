package ua.vtc.rozklad.core.cabinet.internal.home;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.YearMonth;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.CuratedGroupHomeDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.NextPairDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.StudentAbsenceSummaryDto;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratedGroup;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.curator.ThresholdScope;
import ua.vtc.rozklad.core.journal.PendingAttendance;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.timetable.LessonView;
import ua.vtc.rozklad.core.timetable.LessonViewKind;
import ua.vtc.rozklad.core.timetable.ScheduleView;

/**
 * The rules of the role homes as pure functions over what the read APIs return, so they are tested without a
 * database. Times are Kyiv wall-clock times of the day asked about.
 */
final class HomeRules {

    /** Lesson kinds a substitution made or changed (a block is the calendar's, not a change). */
    static final Set<LessonViewKind> CHANGED = EnumSet.of(LessonViewKind.SUBSTITUTED, LessonViewKind.CANCELLED,
            LessonViewKind.ADDITIONAL, LessonViewKind.MOVED, LessonViewKind.ROOM_CHANGED);

    private HomeRules() {
    }

    /** What the teacher's schedule says about today. */
    record TeacherDay(int pairs, int changes, int unmarked, NextPairDto next, LocalDate lastDay) {
    }

    /**
     * @param view    the teacher's schedule from some days before {@code today} up to {@code today}
     * @param pending the teacher's journal columns of today without a cell
     */
    static TeacherDay teacherDay(ScheduleView view, LocalDate today, LocalTime now, List<PendingAttendance> pending) {
        List<LessonView> lessons = lessonsOn(view, today);
        List<LessonView> held = lessons.stream().filter(HomeRules::held).toList();
        int pairs = (int) held.stream().mapToInt(LessonView::pair).distinct().count();
        int changes = (int) lessons.stream().filter(lesson -> CHANGED.contains(lesson.kind())).count();
        Map<Integer, LocalTime> ends = new HashMap<>();
        for (LessonView lesson : lessons) {
            if (lesson.endsAt() != null) {
                ends.putIfAbsent(lesson.pair(), lesson.endsAt());
            }
        }
        int unmarked = (int) pending.stream()
                .filter(column -> today.equals(column.date()))
                .filter(column -> ends.containsKey(column.pair()) && !now.isBefore(ends.get(column.pair())))
                .mapToInt(PendingAttendance::pair).distinct().count();
        return new TeacherDay(pairs, changes, unmarked, next(held, now), lastDay(view, today));
    }

    /** The pair going on at {@code now}, otherwise the first one after it; the groups of a stream joined. */
    static NextPairDto next(List<LessonView> held, LocalTime now) {
        LessonView first = held.stream()
                .filter(lesson -> lesson.endsAt() != null && now.isBefore(lesson.endsAt()))
                .min(Comparator.comparingInt(LessonView::pair))
                .orElse(null);
        if (first == null) {
            return null;
        }
        List<String> groups = held.stream()
                .filter(lesson -> lesson.pair() == first.pair() && lesson.group() != null)
                .map(lesson -> lesson.group().code())
                .distinct().sorted().toList();
        boolean ongoing = first.startsAt() != null && !now.isBefore(first.startsAt());
        return new NextPairDto(first.pair(), first.startsAt(), first.endsAt(), ongoing,
                first.discipline() == null ? null : first.discipline().shortName(), groups,
                first.room() == null ? null : first.room().name());
    }

    /** The latest day before {@code today} in the view with a lesson that was held. */
    static LocalDate lastDay(ScheduleView view, LocalDate today) {
        return view.days().stream()
                .filter(day -> day.date().isBefore(today))
                .filter(day -> day.lessons().stream().anyMatch(HomeRules::held))
                .map(ScheduleView.Day::date)
                .max(Comparator.naturalOrder())
                .orElse(null);
    }

    private static List<LessonView> lessonsOn(ScheduleView view, LocalDate date) {
        return view.days().stream().filter(day -> day.date().equals(date))
                .flatMap(day -> day.lessons().stream()).toList();
    }

    private static boolean held(LessonView lesson) {
        return lesson.kind() != LessonViewKind.CANCELLED;
    }

    /** Today's absences of a curated group; an excuse range or an excused mark makes an absence excused. */
    static CuratedGroupHomeDto curatedGroup(CuratedGroup group, List<StudentAbsence> absences,
                                            List<ExcuseRange> excuses) {
        Set<UUID> absent = new HashSet<>();
        Set<UUID> unexcused = new HashSet<>();
        int hours = 0;
        for (StudentAbsence absence : absences) {
            absent.add(absence.studentId());
            hours += absence.hours();
            if (!excused(absence, excuses)) {
                unexcused.add(absence.studentId());
            }
        }
        return new CuratedGroupHomeDto(group.id(), group.code(), absent.size(), hours, unexcused.size());
    }

    static boolean excused(StudentAbsence absence, List<ExcuseRange> excuses) {
        return absence.excused() || excuses.stream().anyMatch(range -> range.covers(absence.studentId(),
                absence.date()));
    }

    /**
     * The student's hours of {@code [from, to]} and the level of the unexcused ones: the semester's sum or, when the
     * rule set counts months, the worst month's.
     */
    static StudentAbsenceSummaryDto absenceSummary(UUID studentId, LocalDate from, LocalDate to,
                                                   List<StudentAbsence> absences, List<ExcuseRange> excuses,
                                                   CuratorRules rules) {
        Objects.requireNonNull(rules, "rules");
        int hours = 0;
        int unexcused = 0;
        Map<YearMonth, Integer> byMonth = new TreeMap<>();
        for (StudentAbsence absence : absences) {
            hours += absence.hours();
            List<ExcuseRange> own = excuses.stream().filter(range -> range.studentId().equals(studentId)).toList();
            if (!excused(absence, own)) {
                unexcused += absence.hours();
                byMonth.merge(YearMonth.from(absence.date()), absence.hours(), Integer::sum);
            }
        }
        int measured = rules.thresholdScope() == ThresholdScope.MONTH
                ? byMonth.values().stream().mapToInt(Integer::intValue).max().orElse(0)
                : unexcused;
        AbsenceLevel level = rules.levelOf(measured);
        return new StudentAbsenceSummaryDto(from, to, hours, unexcused, level, rules.absenceWarnHours(),
                rules.absenceCriticalHours());
    }
}
