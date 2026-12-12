package ua.vtc.rozklad.core.cabinet.internal.schedule;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Day;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Lesson;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentTimeline.GroupSpan;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentTimeline.GroupSubgroupSpan;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.timetable.LessonView;
import ua.vtc.rozklad.core.timetable.LessonViewKind;
import ua.vtc.rozklad.core.timetable.ScheduleOwnerType;
import ua.vtc.rozklad.core.timetable.ScheduleView;

/** The student's own days: group by date, subgroup by date and discipline, changes and «нове». */
class StudentScheduleAssemblerTest {

    private static final UUID STUDENT = UUID.randomUUID();
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID OTHER_GROUP = UUID.randomUUID();
    private static final DisciplineRef LABS = new DisciplineRef(UUID.randomUUID(), "СТП", "Сучасні технології", null);
    private static final DisciplineRef NETS = new DisciplineRef(UUID.randomUUID(), "КМ", "Комп'ютерні мережі", null);
    private static final DisciplineRef MATH = new DisciplineRef(UUID.randomUUID(), "ВМ", "Вища математика", null);
    /** Monday 16.11.2026 … Friday 20.11.2026. */
    private static final LocalDate MONDAY = LocalDate.of(2026, 11, 16);
    private static final Instant SEEN = Instant.parse("2026-11-18T08:00:00Z");

    @Test
    void keepsWholeGroupLessonsAndOnlyTheOwnSubgroup() {
        StudentTimeline timeline = timeline(List.of(new GroupSpan(GROUP, "4КІ1", MONDAY.minusMonths(2), null)),
                List.of(new GroupSubgroupSpan(GROUP, null, 1, MONDAY.minusMonths(2), MONDAY.plusMonths(1))));
        ScheduleView view = view(GROUP, MONDAY, MONDAY, List.of(
                lesson(1, MATH, 0, LessonViewKind.REGULAR, null, null),
                lesson(2, LABS, 1, LessonViewKind.REGULAR, null, null),
                lesson(2, LABS, 2, LessonViewKind.REGULAR, null, null)));

        List<Day> days = StudentScheduleAssembler.days(timeline, Map.of(GROUP, view), MONDAY, MONDAY, Map.of(),
                SEEN);

        assertThat(days).singleElement().satisfies(day -> {
            assertThat(day.group().code()).isEqualTo("4КІ1");
            assertThat(day.lessons()).extracting(Lesson::pair, Lesson::subgroup, Lesson::subgroupUnknown)
                    .containsExactly(org.assertj.core.groups.Tuple.tuple(1, 0, false),
                            org.assertj.core.groups.Tuple.tuple(2, 1, false));
        });
    }

    @Test
    void theDisciplineAssignmentWinsAndTheSubgroupChangesByDate() {
        LocalDate wednesday = MONDAY.plusDays(2);
        StudentTimeline timeline = timeline(List.of(new GroupSpan(GROUP, "4КІ1", MONDAY.minusMonths(2), null)),
                List.of(new GroupSubgroupSpan(GROUP, null, 1, MONDAY.minusMonths(2), MONDAY.plusMonths(1)),
                        new GroupSubgroupSpan(GROUP, NETS.id(), 2, MONDAY.minusMonths(2), wednesday.minusDays(1)),
                        new GroupSubgroupSpan(GROUP, NETS.id(), 1, wednesday, MONDAY.plusMonths(1))));
        ScheduleView view = view(GROUP, MONDAY, wednesday, List.of(
                lesson(3, NETS, 1, LessonViewKind.REGULAR, null, null),
                lesson(3, NETS, 2, LessonViewKind.REGULAR, null, null)));

        List<Day> days = StudentScheduleAssembler.days(timeline, Map.of(GROUP, view), MONDAY, wednesday, Map.of(),
                SEEN);

        assertThat(days.get(0).lessons()).extracting(Lesson::subgroup).containsExactly(2);
        assertThat(days.get(2).lessons()).extracting(Lesson::subgroup).containsExactly(1);
    }

    @Test
    void withoutASubgroupEverySubgroupLessonStaysFlagged() {
        StudentTimeline timeline = timeline(List.of(new GroupSpan(GROUP, "4КІ1", MONDAY.minusMonths(2), null)),
                List.of());
        ScheduleView view = view(GROUP, MONDAY, MONDAY, List.of(
                lesson(2, LABS, 1, LessonViewKind.REGULAR, null, null),
                lesson(2, LABS, 2, LessonViewKind.REGULAR, null, null)));

        List<Day> days = StudentScheduleAssembler.days(timeline, Map.of(GROUP, view), MONDAY, MONDAY, Map.of(),
                SEEN);

        assertThat(days.getFirst().lessons()).hasSize(2).allMatch(Lesson::subgroupUnknown);
    }

    @Test
    void aChangedLessonFollowsTheSplitOfTheDisciplineItReplaced() {
        // СТП підгрупи 2 замінили на ВМ: слот належить поділу СТП, тож студент підгрупи 1 його не бачить
        StudentTimeline timeline = timeline(List.of(new GroupSpan(GROUP, "4КІ1", MONDAY.minusMonths(2), null)),
                List.of(new GroupSubgroupSpan(GROUP, LABS.id(), 1, MONDAY.minusMonths(2), MONDAY.plusMonths(1)),
                        new GroupSubgroupSpan(GROUP, MATH.id(), 2, MONDAY.minusMonths(2), MONDAY.plusMonths(1))));
        UUID change = UUID.randomUUID();
        ScheduleView view = view(GROUP, MONDAY, MONDAY, List.of(
                lesson(2, MATH, 2, LessonViewKind.SUBSTITUTED, new LessonView.Original(LABS, null, null, null),
                        change)));

        List<Day> days = StudentScheduleAssembler.days(timeline, Map.of(GROUP, view), MONDAY, MONDAY, Map.of(),
                SEEN);

        assertThat(days.getFirst().lessons()).isEmpty();
    }

    @Test
    void changesAreMarkedAndNewOnesAreUnseen() {
        StudentTimeline timeline = timeline(List.of(new GroupSpan(GROUP, "4КІ1", MONDAY.minusMonths(2), null)),
                List.of());
        UUID fresh = UUID.randomUUID();
        UUID old = UUID.randomUUID();
        ScheduleView view = view(GROUP, MONDAY, MONDAY, List.of(
                lesson(1, MATH, 0, LessonViewKind.REGULAR, null, null),
                lesson(2, LABS, 0, LessonViewKind.SUBSTITUTED, null, fresh),
                lesson(3, NETS, 0, LessonViewKind.CANCELLED, null, old)));

        List<Day> days = StudentScheduleAssembler.days(timeline, Map.of(GROUP, view), MONDAY, MONDAY,
                Map.of(fresh, SEEN.plusSeconds(60), old, SEEN.minusSeconds(60)), SEEN);

        assertThat(days.getFirst().lessons()).extracting(Lesson::changed, Lesson::unseen).containsExactly(
                org.assertj.core.groups.Tuple.tuple(false, false), org.assertj.core.groups.Tuple.tuple(true, true),
                org.assertj.core.groups.Tuple.tuple(true, false));
        assertThat(StudentScheduleAssembler.unseen(days)).isEqualTo(1);
    }

    @Test
    void aTransferSwitchesGroupsAndDaysOutsideStudiesAreEmpty() {
        LocalDate wednesday = MONDAY.plusDays(2);
        StudentTimeline timeline = timeline(List.of(
                new GroupSpan(GROUP, "4КІ1", MONDAY.minusMonths(2), MONDAY.plusDays(1)),
                new GroupSpan(OTHER_GROUP, "4КІ2", wednesday, wednesday)), List.of());
        ScheduleView first = view(GROUP, MONDAY, MONDAY.plusDays(1), List.of(lesson(1, MATH, 0,
                LessonViewKind.REGULAR, null, null)));
        ScheduleView second = view(OTHER_GROUP, wednesday, wednesday, List.of(lesson(4, NETS, 0,
                LessonViewKind.REGULAR, null, null)));

        List<Day> days = StudentScheduleAssembler.days(timeline, Map.of(GROUP, first, OTHER_GROUP, second), MONDAY,
                MONDAY.plusDays(6), Map.of(), SEEN);

        assertThat(days).hasSize(5);
        assertThat(days).extracting(day -> day.group() == null ? null : day.group().code())
                .containsExactly("4КІ1", "4КІ1", "4КІ2", null, null);
        assertThat(days.get(2).lessons()).extracting(Lesson::pair).containsExactly(4);
        assertThat(days.get(3)).satisfies(day -> {
            assertThat(day.studyDay()).isFalse();
            assertThat(day.lessons()).isEmpty();
            assertThat(day.weekdayLabel()).isEqualTo("Четвер");
        });
    }

    private static StudentTimeline timeline(List<GroupSpan> groups, List<GroupSubgroupSpan> subgroups) {
        return new StudentTimeline(STUDENT, groups, subgroups);
    }

    private static ScheduleView view(UUID groupId, LocalDate from, LocalDate to, List<LessonView> everyDay) {
        List<ScheduleView.Day> days = new java.util.ArrayList<>();
        for (LocalDate date = from; !date.isAfter(to); date = date.plusDays(1)) {
            int weekday = date.getDayOfWeek().getValue();
            if (weekday <= 5) {
                days.add(new ScheduleView.Day(date, weekday, StudentScheduleAssembler.WEEKDAYS[weekday - 1],
                        Parity.NUMERATOR, true, null, everyDay));
            }
        }
        return new ScheduleView(new ScheduleView.Owner(ScheduleOwnerType.GROUP, groupId, "група"), from, to, days);
    }

    private static LessonView lesson(int pair, DisciplineRef discipline, int subgroup, LessonViewKind kind,
                                     LessonView.Original original, UUID changeId) {
        return new LessonView(UUID.randomUUID(), pair, LocalTime.of(8, 0).plusHours(pair), LocalTime.of(9, 0)
                .plusHours(pair), discipline, null, null, new GroupRef(GROUP, "4КІ1", 4), subgroup, Parity.BOTH,
                kind, false, original, null, changeId);
    }
}
