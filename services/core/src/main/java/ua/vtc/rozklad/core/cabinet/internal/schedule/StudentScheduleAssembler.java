package ua.vtc.rozklad.core.cabinet.internal.schedule;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalInt;
import java.util.UUID;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Day;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Lesson;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.StudentGroupDto;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentTimeline.GroupSpan;
import ua.vtc.rozklad.core.timetable.LessonView;
import ua.vtc.rozklad.core.timetable.LessonViewKind;
import ua.vtc.rozklad.core.timetable.ScheduleView;

/**
 * Turns the schedules of the student's groups into the student's own days (pure, no I/O):
 * <ul>
 *   <li>each date is taken from the group the student was in that day (a transfer switches groups mid-range);</li>
 *   <li>a whole-group lesson is always kept; a subgroup lesson only when it is the student's subgroup for the
 *       discipline on that date. The subgroup of a changed lesson follows the discipline it replaced (the slot
 *       belonged to that split). A student without a subgroup for the discipline keeps every subgroup's lesson,
 *       flagged {@code subgroupUnknown};</li>
 *   <li>{@code unseen}: a changed lesson whose change was stamped after {@code unseenAfter}.</li>
 * </ul>
 */
public final class StudentScheduleAssembler {

    static final String[] WEEKDAYS = {"Понеділок", "Вівторок", "Середа", "Четвер", "П'ятниця"};

    private StudentScheduleAssembler() {
    }

    /**
     * @param views       the schedule of every group of the timeline over {@code [from, to]}, by group id
     * @param changeStamps when each change of the range was last written, by change id
     * @param unseenAfter changes stamped after this instant are {@code unseen}
     */
    public static List<Day> days(StudentTimeline timeline, Map<UUID, ScheduleView> views, LocalDate from,
                                 LocalDate to, Map<UUID, Instant> changeStamps, Instant unseenAfter) {
        Map<UUID, Map<LocalDate, ScheduleView.Day>> byGroup = new HashMap<>();
        views.forEach((groupId, view) -> {
            Map<LocalDate, ScheduleView.Day> dates = new HashMap<>();
            view.days().forEach(day -> dates.put(day.date(), day));
            byGroup.put(groupId, dates);
        });
        List<Day> days = new ArrayList<>();
        for (LocalDate date = from; !date.isAfter(to); date = date.plusDays(1)) {
            int weekday = date.getDayOfWeek().getValue();
            if (weekday > 5) {
                continue;
            }
            Optional<GroupSpan> span = timeline.groupOn(date);
            ScheduleView.Day groupDay = span.isEmpty() ? null
                    : byGroup.getOrDefault(span.get().groupId(), Map.of()).get(date);
            if (span.isEmpty() || groupDay == null) {
                days.add(new Day(date, weekday, WEEKDAYS[weekday - 1], null, false, null, null, List.of(),
                        List.of()));
                continue;
            }
            UUID groupId = span.get().groupId();
            List<Lesson> lessons = new ArrayList<>();
            for (LessonView view : groupDay.lessons()) {
                own(timeline, groupId, date, view, changeStamps, unseenAfter).ifPresent(lessons::add);
            }
            days.add(new Day(date, weekday, groupDay.weekdayLabel(), groupDay.parity(), groupDay.studyDay(),
                    groupDay.note(), new StudentGroupDto(groupId, span.get().groupCode()), lessons,
                    groupDay.practices()));
        }
        return days;
    }

    /** Count of {@code unseen} lessons. */
    public static int unseen(List<Day> days) {
        return (int) days.stream().flatMap(day -> day.lessons().stream()).filter(Lesson::unseen).count();
    }

    private static Optional<Lesson> own(StudentTimeline timeline, UUID groupId, LocalDate date, LessonView view,
                                        Map<UUID, Instant> changeStamps, Instant unseenAfter) {
        boolean unknown = false;
        if (view.subgroup() > 0) {
            UUID disciplineId = splitDiscipline(view);
            OptionalInt mine = disciplineId == null ? OptionalInt.empty()
                    : timeline.subgroupOn(groupId, disciplineId, date);
            if (mine.isPresent() && mine.getAsInt() != view.subgroup()) {
                return Optional.empty();
            }
            unknown = mine.isEmpty();
        }
        boolean changed = view.kind() != LessonViewKind.REGULAR;
        Instant stamp = view.changeId() == null ? null : changeStamps.get(view.changeId());
        boolean unseen = changed && stamp != null && stamp.isAfter(unseenAfter);
        return Optional.of(new Lesson(view.id(), view.pair(), view.startsAt(), view.endsAt(), view.discipline(),
                view.teacher(), view.room(), view.subgroup(), unknown, view.parity(), view.kind(), view.online(),
                view.original(), view.reasonText(), view.changeId(), changed, unseen));
    }

    /** The discipline whose split the slot belongs to: the replaced one for a changed lesson. */
    private static UUID splitDiscipline(LessonView view) {
        if (view.original() != null && view.original().discipline() != null) {
            return view.original().discipline().id();
        }
        return view.discipline() == null ? null : view.discipline().id();
    }
}
