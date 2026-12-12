package ua.vtc.rozklad.core.cabinet.internal.schedule;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Day;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.StudentScheduleDto;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentTimeline.GroupSpan;
import ua.vtc.rozklad.core.cabinet.internal.seen.CabinetSeenStore;
import ua.vtc.rozklad.core.cabinet.internal.seen.SeenArea;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.substitution.ChangeRepository;
import ua.vtc.rozklad.core.timetable.ScheduleOwnerType;
import ua.vtc.rozklad.core.timetable.ScheduleQueries;
import ua.vtc.rozklad.core.timetable.ScheduleView;

/**
 * The student's own timetable (S-04): the group schedule of every group the student was in during the range, cut to
 * the dates of each membership and to the student's subgroups ({@link StudentScheduleAssembler}). Statements: the
 * timeline (1), {@link ScheduleQueries#schedule} once per group of the range (usually one), the change stamps (1, only
 * when a lesson is changed) and, for the cabinet page, the seen marks (1).
 */
@Service
@Transactional(readOnly = true)
public class StudentScheduleService {

    /** A change older than this is never «нове», even if the student has not opened the schedule since. */
    static final Duration UNSEEN_WINDOW = Duration.ofDays(7);

    private final StudentTimelineReader timelines;
    private final ScheduleQueries schedules;
    private final ChangeRepository changes;
    private final CabinetSeenStore seen;
    private final Clock clock;

    StudentScheduleService(StudentTimelineReader timelines, ScheduleQueries schedules, ChangeRepository changes,
                           CabinetSeenStore seen, Clock clock) {
        this.timelines = timelines;
        this.schedules = schedules;
        this.changes = changes;
        this.seen = seen;
        this.clock = clock;
    }

    /**
     * {@code GET /api/student/me/schedule}: at most {@link ScheduleQueries#MAX_DAYS} days.
     *
     * @throws IllegalArgumentException an empty or too long range (the controller validates it first)
     */
    public StudentScheduleDto schedule(UUID studentId, LocalDate from, LocalDate to) {
        CabinetSeenStore.Mark mark = seen.marks(studentId).get(SeenArea.SCHEDULE);
        Instant floor = clock.instant().minus(UNSEEN_WINDOW);
        Instant seenAt = mark == null ? null : mark.seenAt();
        Instant unseenAfter = seenAt != null && seenAt.isAfter(floor) ? seenAt : floor;
        List<Day> days = days(studentId, from, to, unseenAfter);
        return new StudentScheduleDto(from, to, seenAt, StudentScheduleAssembler.unseen(days), days);
    }

    /**
     * The student's days of {@code [from, to]} (at most {@link ScheduleQueries#MAX_DAYS} days).
     *
     * @param unseenAfter changes stamped after it are {@code unseen}; {@code null} skips the change stamps (no
     *                    lesson is {@code unseen}, one statement fewer)
     */
    public List<Day> days(UUID studentId, LocalDate from, LocalDate to, Instant unseenAfter) {
        if (to.isBefore(from) || ChronoUnit.DAYS.between(from, to) + 1 > ScheduleQueries.MAX_DAYS) {
            throw new IllegalArgumentException("the range must have from <= to and at most "
                    + ScheduleQueries.MAX_DAYS + " days");
        }
        StudentTimeline timeline = timelines.read(studentId, from, to);
        Map<UUID, ScheduleView> views = new HashMap<>();
        for (UUID groupId : timeline.groupIds()) {
            LocalDate first = null;
            LocalDate last = null;
            for (GroupSpan span : timeline.groups()) {
                if (!span.groupId().equals(groupId)) {
                    continue;
                }
                LocalDate spanFrom = span.from().isBefore(from) ? from : span.from();
                LocalDate spanTo = span.to() == null || span.to().isAfter(to) ? to : span.to();
                first = first == null || spanFrom.isBefore(first) ? spanFrom : first;
                last = last == null || spanTo.isAfter(last) ? spanTo : last;
            }
            views.put(groupId, schedules.schedule(ScheduleOwnerType.GROUP, groupId, first, last));
        }
        Map<UUID, Instant> stamps = unseenAfter == null ? Map.of() : changeStamps(views.values());
        return StudentScheduleAssembler.days(timeline, views, from, to, stamps,
                unseenAfter == null ? Instant.MAX : unseenAfter);
    }

    private Map<UUID, Instant> changeStamps(Iterable<ScheduleView> views) {
        Set<UUID> ids = new LinkedHashSet<>();
        for (ScheduleView view : views) {
            view.days().forEach(day -> day.lessons().forEach(lesson -> {
                if (lesson.changeId() != null) {
                    ids.add(lesson.changeId());
                }
            }));
        }
        if (ids.isEmpty()) {
            return Map.of();
        }
        Map<UUID, Instant> stamps = new HashMap<>();
        for (Change change : changes.findAllById(ids)) {
            stamps.put(change.getId(), change.getUpdatedAt());
        }
        return stamps;
    }
}
