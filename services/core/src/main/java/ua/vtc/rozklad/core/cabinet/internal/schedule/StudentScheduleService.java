package ua.vtc.rozklad.core.cabinet.internal.schedule;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Day;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.StudentScheduleDto;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentTimeline.GroupSpan;
import ua.vtc.rozklad.core.timetable.ScheduleOwnerType;
import ua.vtc.rozklad.core.timetable.ScheduleQueries;
import ua.vtc.rozklad.core.timetable.ScheduleView;

/**
 * The student's own timetable (S-04): the group schedule of every group the student was in during the range, cut to
 * the dates of each membership and to the student's subgroups ({@link StudentScheduleAssembler}). Statements: the
 * timeline with the change stamps and the seen mark (1, {@link StudentTimelineReader}) and
 * {@link ScheduleQueries#schedule} once per group of the range (usually one; a constant number each).
 */
@Service
@Transactional(readOnly = true)
public class StudentScheduleService {

    /** A change older than this is never «нове», even if the student has not opened the schedule since. */
    static final Duration UNSEEN_WINDOW = Duration.ofDays(7);

    private final StudentTimelineReader timelines;
    private final ScheduleQueries schedules;
    private final Clock clock;

    StudentScheduleService(StudentTimelineReader timelines, ScheduleQueries schedules, Clock clock) {
        this.timelines = timelines;
        this.schedules = schedules;
        this.clock = clock;
    }

    /**
     * {@code GET /api/student/me/schedule}: at most {@link ScheduleQueries#MAX_DAYS} days.
     *
     * @throws IllegalArgumentException an empty or too long range (the controller validates it first)
     */
    public StudentScheduleDto schedule(UUID studentId, LocalDate from, LocalDate to) {
        StudentTimeline timeline = timeline(studentId, from, to);
        Instant floor = clock.instant().minus(UNSEEN_WINDOW);
        Instant seenAt = timeline.scheduleSeenAt();
        Instant unseenAfter = seenAt != null && seenAt.isAfter(floor) ? seenAt : floor;
        List<Day> days = assemble(timeline, from, to, unseenAfter);
        return new StudentScheduleDto(from, to, seenAt, StudentScheduleAssembler.unseen(days), days);
    }

    /**
     * The student's days of {@code [from, to]} (at most {@link ScheduleQueries#MAX_DAYS} days).
     *
     * @param unseenAfter changes stamped after it are {@code unseen}; {@code null}: no lesson is {@code unseen}
     */
    public List<Day> days(UUID studentId, LocalDate from, LocalDate to, Instant unseenAfter) {
        return assemble(timeline(studentId, from, to), from, to, unseenAfter);
    }

    private StudentTimeline timeline(UUID studentId, LocalDate from, LocalDate to) {
        if (to.isBefore(from) || ChronoUnit.DAYS.between(from, to) + 1 > ScheduleQueries.MAX_DAYS) {
            throw new IllegalArgumentException("the range must have from <= to and at most "
                    + ScheduleQueries.MAX_DAYS + " days");
        }
        return timelines.read(studentId, from, to);
    }

    private List<Day> assemble(StudentTimeline timeline, LocalDate from, LocalDate to, Instant unseenAfter) {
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
        return StudentScheduleAssembler.days(timeline, views, from, to, timeline.changeStamps(),
                unseenAfter == null ? Instant.MAX : unseenAfter);
    }
}
