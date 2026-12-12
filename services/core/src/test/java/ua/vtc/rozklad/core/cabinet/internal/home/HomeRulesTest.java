package ua.vtc.rozklad.core.cabinet.internal.home;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.CuratedGroupHomeDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.GroupFillDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.NextPairDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.StudentAbsenceSummaryDto;
import ua.vtc.rozklad.core.calendar.PairTime;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratedGroup;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.curator.ExcuseReason;
import ua.vtc.rozklad.core.curator.RiskParameters;
import ua.vtc.rozklad.core.curator.ThresholdScope;
import ua.vtc.rozklad.core.journal.FillStats;
import ua.vtc.rozklad.core.journal.PendingAttendance;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.timetable.LessonView;
import ua.vtc.rozklad.core.timetable.LessonViewKind;
import ua.vtc.rozklad.core.timetable.ScheduleOwnerType;
import ua.vtc.rozklad.core.timetable.ScheduleView;

/** The rules of the role homes without a database (ROADMAP 3-6b). */
class HomeRulesTest {

    private static final LocalDate FRIDAY = LocalDate.of(2026, 11, 20);
    private static final LocalDate THURSDAY = FRIDAY.minusDays(1);
    private static final GroupRef KI1 = new GroupRef(UUID.randomUUID(), "4КІ1", 4);
    private static final GroupRef KI2 = new GroupRef(UUID.randomUUID(), "4КІ2", 4);
    private static final DisciplineRef STP = new DisciplineRef(UUID.randomUUID(), "СТП", "Сучасні технології", null);
    private static final UUID STUDENT = UUID.randomUUID();
    private static final UUID OTHER = UUID.randomUUID();

    @Test
    void theTeacherDayCountsPairsChangesAndUnmarkedPairsThatAreOver() {
        ScheduleView view = view(
                day(THURSDAY, lesson(1, LessonViewKind.REGULAR, KI1)),
                day(FRIDAY,
                        lesson(1, LessonViewKind.REGULAR, KI1),
                        lesson(2, LessonViewKind.SUBSTITUTED, KI2),
                        lesson(2, LessonViewKind.REGULAR, KI1),
                        lesson(3, LessonViewKind.CANCELLED, KI1),
                        lesson(4, LessonViewKind.REGULAR, KI1)));
        List<PendingAttendance> pending = List.of(pending(1, KI1), pending(2, KI2), pending(2, KI1), pending(4, KI1));

        // 10:30 — друга пара ще йде: без відмітки лише перша
        HomeRules.TeacherDay day = HomeRules.teacherDay(view, FRIDAY, LocalTime.of(10, 30), pending);

        assertThat(day.pairs()).isEqualTo(3);
        assertThat(day.changes()).isEqualTo(2);
        assertThat(day.unmarked()).isEqualTo(1);
        assertThat(day.lastDay()).isEqualTo(THURSDAY);
        NextPairDto next = day.next();
        assertThat(next.pair()).isEqualTo(2);
        assertThat(next.ongoing()).isTrue();
        assertThat(next.groups()).containsExactly("4КІ1", "4КІ2");
        assertThat(next.discipline()).isEqualTo("СТП");

        // після другої пари: дві пари без відмітки (потік 2 пари — одна пара), далі четверта, ще не почалась
        HomeRules.TeacherDay later = HomeRules.teacherDay(view, FRIDAY, LocalTime.of(11, 50), pending);
        assertThat(later.unmarked()).isEqualTo(2);
        assertThat(later.next().pair()).isEqualTo(4);
        assertThat(later.next().ongoing()).isFalse();

        // увечері: «зараз» уже немає
        assertThat(HomeRules.teacherDay(view, FRIDAY, LocalTime.of(20, 0), pending).next()).isNull();
    }

    @Test
    void aDayWithOnlyCancelledPairsIsNotTheLastDay() {
        ScheduleView view = view(day(THURSDAY, lesson(1, LessonViewKind.CANCELLED, KI1)), day(FRIDAY));
        HomeRules.TeacherDay day = HomeRules.teacherDay(view, FRIDAY, LocalTime.NOON, List.of());
        assertThat(day.lastDay()).isNull();
        assertThat(day.pairs()).isZero();
        assertThat(day.next()).isNull();
    }

    @Test
    void aCuratedGroupCountsStudentsAndTheUnexcusedOnes() {
        CuratedGroup group = new CuratedGroup(KI1.id(), "4КІ1", 4);
        List<StudentAbsence> absences = List.of(
                absence(STUDENT, FRIDAY, 1, 2, false),
                absence(STUDENT, FRIDAY, 2, 2, false),
                absence(OTHER, FRIDAY, 1, 2, true));

        CuratedGroupHomeDto row = HomeRules.curatedGroup(group, absences, List.of());
        assertThat(row.absentStudents()).isEqualTo(2);
        assertThat(row.absentHours()).isEqualTo(6);
        assertThat(row.unexcusedStudents()).isEqualTo(1);

        ExcuseRange excuse = new ExcuseRange(UUID.randomUUID(), STUDENT, KI1.id(), FRIDAY, FRIDAY,
                ExcuseReason.MEDICAL);
        assertThat(HomeRules.curatedGroup(group, absences, List.of(excuse)).unexcusedStudents()).isZero();
        assertThat(HomeRules.curatedGroup(group, List.of(), List.of()).absentStudents()).isZero();
    }

    @Test
    void theStudentLevelFollowsTheSemesterSumOrTheWorstMonth() {
        LocalDate october = LocalDate.of(2026, 10, 5);
        List<StudentAbsence> absences = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            absences.add(absence(STUDENT, october.plusDays(i), 1, 2, false));
            absences.add(absence(STUDENT, FRIDAY.minusDays(i), 1, 2, false));
        }
        absences.add(absence(STUDENT, FRIDAY, 2, 2, true));
        // довідка іншого студента не діє
        ExcuseRange foreign = new ExcuseRange(UUID.randomUUID(), OTHER, KI1.id(), october, FRIDAY,
                ExcuseReason.FAMILY);
        LocalDate start = LocalDate.of(2026, 9, 1);

        StudentAbsenceSummaryDto semester = HomeRules.absenceSummary(STUDENT, start, FRIDAY, absences,
                List.of(foreign), rules(ThresholdScope.SEMESTER));
        assertThat(semester.hours()).isEqualTo(26);
        assertThat(semester.unexcusedHours()).isEqualTo(24);
        assertThat(semester.level()).isEqualTo(AbsenceLevel.WARN);
        assertThat(semester.warnHours()).isEqualTo(20);

        StudentAbsenceSummaryDto month = HomeRules.absenceSummary(STUDENT, start, FRIDAY, absences, List.of(),
                rules(ThresholdScope.MONTH));
        assertThat(month.unexcusedHours()).isEqualTo(24);
        assertThat(month.level()).isEqualTo(AbsenceLevel.NONE);

        ExcuseRange own = new ExcuseRange(UUID.randomUUID(), STUDENT, KI1.id(), october, october.plusDays(5),
                ExcuseReason.MEDICAL);
        assertThat(HomeRules.absenceSummary(STUDENT, start, FRIDAY, absences, List.of(own),
                rules(ThresholdScope.SEMESTER)).level()).isEqualTo(AbsenceLevel.NONE);
    }

    @Test
    void theOverviewCountsAPairOfTodayOnlyOnceItIsOver() {
        Map<Integer, PairTime> bells = Map.of(1, new PairTime(1, LocalTime.of(8, 30), LocalTime.of(9, 50)));
        PendingAttendance first = pending(1, KI1);
        PendingAttendance unknownBell = pending(7, KI1);

        assertThat(JournalOverviewService.isOver(first, FRIDAY, FRIDAY, LocalTime.of(9, 0), bells)).isFalse();
        assertThat(JournalOverviewService.isOver(first, FRIDAY, FRIDAY, LocalTime.of(9, 50), bells)).isTrue();
        assertThat(JournalOverviewService.isOver(unknownBell, FRIDAY, FRIDAY, LocalTime.MAX, bells)).isFalse();
        assertThat(JournalOverviewService.isOver(unknownBell, THURSDAY, FRIDAY, LocalTime.MIN, bells)).isTrue();
        assertThat(JournalOverviewService.isOver(first, FRIDAY.plusDays(1), FRIDAY, LocalTime.MAX, bells)).isFalse();
    }

    @Test
    void theLowestGroupsAreWorstFirstWithoutFullOnes() {
        List<FillStats> week = List.of(
                new FillStats(UUID.randomUUID(), KI1.id(), STP.id(), 10, 9, 90),
                new FillStats(UUID.randomUUID(), KI1.id(), UUID.randomUUID(), 10, 1, 10),
                new FillStats(UUID.randomUUID(), KI2.id(), STP.id(), 4, 4, 40));

        Map<UUID, GroupFillDto> lowest = JournalOverviewService.lowestGroups(week);
        assertThat(lowest).containsOnlyKeys(KI1.id());
        assertThat(lowest.get(KI1.id()).pairs()).isEqualTo(20);
        assertThat(lowest.get(KI1.id()).filledPairs()).isEqualTo(10);
        assertThat(JournalOverviewService.lowestGroups(List.of())).isEmpty();
    }

    private static CuratorRules rules(ThresholdScope scope) {
        return new CuratorRules(0, 20, 40, scope,
                new RiskParameters(2, 1, new BigDecimal("3.00"), AbsenceLevel.WARN, 1));
    }

    private static StudentAbsence absence(UUID student, LocalDate date, int pair, int hours, boolean excused) {
        return new StudentAbsence(student, date, pair, STP.id(), hours, excused);
    }

    private static PendingAttendance pending(int pair, GroupRef group) {
        return new PendingAttendance(UUID.randomUUID(), UUID.randomUUID(), group.id(), STP.id(), null, FRIDAY, pair,
                0, false);
    }

    private static ScheduleView view(ScheduleView.Day... days) {
        return new ScheduleView(new ScheduleView.Owner(ScheduleOwnerType.TEACHER, UUID.randomUUID(), "Кренцін М.Д."),
                days[0].date(), days[days.length - 1].date(), List.of(days));
    }

    private static ScheduleView.Day day(LocalDate date, LessonView... lessons) {
        return new ScheduleView.Day(date, date.getDayOfWeek().getValue(), "", null, true, null, List.of(lessons));
    }

    private static LessonView lesson(int pair, LessonViewKind kind, GroupRef group) {
        LocalTime start = LocalTime.of(8, 30).plusMinutes(100L * (pair - 1));
        return new LessonView(UUID.randomUUID(), pair, start, start.plusMinutes(80), STP, null, null, group, 0, null,
                kind, false, null, null, null);
    }
}
