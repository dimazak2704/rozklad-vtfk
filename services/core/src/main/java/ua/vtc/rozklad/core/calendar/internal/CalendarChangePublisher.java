package ua.vtc.rozklad.core.calendar.internal;

import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.SortedSet;
import java.util.TreeSet;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.ScheduleChangeReason;
import ua.vtc.rozklad.contracts.events.ScheduleChanged;
import ua.vtc.rozklad.core.calendar.CalendarEdited;
import ua.vtc.rozklad.core.calendar.CalendarPeriod;
import ua.vtc.rozklad.core.calendar.StudyCalendar;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.shared.sse.SseAfterCommit;
import ua.vtc.rozklad.core.shared.sse.SseEventTypes;

/**
 * Publishes {@code schedule.changed} (reason CALENDAR_CHANGED) when a calendar edit changes which
 * lessons happen or how they look: parity overrides and calendar periods. The event goes through
 * the outbox and, after the commit, over SSE to open pages, so it must be called inside the transaction of
 * the edit. Consumers (notification caches) get the Mon–Fri dates and the groups affected; a college-wide or
 * course-wide edit affects inactive groups too, because a publication materializes their lessons as well. Before
 * it, the in-process {@link CalendarEdited} carries the same dates and groups with the calendar as it was before
 * the edit, for the timetable module, which re-materializes the lessons or refuses the edit.
 */
@Component
class CalendarChangePublisher {

    private final ApplicationEventPublisher events;
    private final CatalogQueries catalog;
    private final StudyCalendarLoader studyCalendars;
    private final SseAfterCommit sse;
    private final Clock clock;

    CalendarChangePublisher(ApplicationEventPublisher events, CatalogQueries catalog,
                            StudyCalendarLoader studyCalendars, SseAfterCommit sse, Clock clock) {
        this.events = events;
        this.catalog = catalog;
        this.studyCalendars = studyCalendars;
        this.sse = sse;
        this.clock = clock;
    }

    /**
     * The calendar of {@code [from, to]} as it is now. Call it before the edit touches any entity:
     * the query would flush the edit first.
     */
    StudyCalendar before(LocalDate from, LocalDate to) {
        return studyCalendars.forRange(from, to);
    }

    /**
     * Dates of every period (before and after an edit) and the union of their groups: the in-process
     * {@link CalendarEdited} (lessons are re-materialized or the edit is refused with 409) and then
     * {@code schedule.changed}. Returns what the listeners did with the lessons.
     */
    CalendarEdited.Outcome periodsChanged(Collection<PeriodSnapshot> periods, LocalDate semesterStart,
                                          LocalDate semesterEnd, StudyCalendar before) {
        return periodsChanged(periods, semesterStart, semesterEnd, before, new CalendarEdited.Outcome());
    }

    /**
     * The same, with the caller's {@code outcome}: the listeners fill it before they may refuse the edit, so a dry
     * run that catches the 409 still reads how many lessons the edit would change.
     */
    CalendarEdited.Outcome periodsChanged(Collection<PeriodSnapshot> periods, LocalDate semesterStart,
                                          LocalDate semesterEnd, StudyCalendar before,
                                          CalendarEdited.Outcome outcome) {
        Affected affected = affected(periods, semesterStart, semesterEnd);
        return publish(affected.dates(), affected.groupIds(), before, outcome);
    }

    /**
     * Only texts of the periods changed (the name or colour of their kind): open pages and bot caches of those dates
     * and groups are told, lessons are not touched.
     */
    void textsChanged(Collection<PeriodSnapshot> periods, LocalDate from, LocalDate to) {
        Affected affected = affected(periods, from, to);
        if (!affected.dates().isEmpty()) {
            announce(List.copyOf(affected.dates()), List.copyOf(affected.groupIds()));
        }
    }

    /** Mon–Fri dates of the periods inside {@code [from, to]} and every group in their scopes. */
    Affected affected(Collection<PeriodSnapshot> periods, LocalDate from, LocalDate to) {
        SortedSet<LocalDate> dates = new TreeSet<>();
        Set<UUID> groupIds = new java.util.LinkedHashSet<>();
        List<GroupInfo> allGroups = null;
        for (PeriodSnapshot period : periods) {
            dates.addAll(studyWeekdays(period.startsOn(), period.endsOn(), from, to));
            switch (period.scope()) {
                case GROUPS -> groupIds.addAll(period.groupIds());
                case COURSES -> {
                    allGroups = allGroups != null ? allGroups : catalog.allGroups();
                    allGroups.stream().filter(group -> period.courses().contains(group.course()))
                            .forEach(group -> groupIds.add(group.id()));
                }
                case ALL -> {
                    allGroups = allGroups != null ? allGroups : catalog.allGroups();
                    allGroups.forEach(group -> groupIds.add(group.id()));
                }
            }
        }
        return new Affected(dates, groupIds);
    }

    /** A parity override changes the lessons of every group in that week. */
    void weekChanged(LocalDate weekStart, LocalDate semesterStart, LocalDate semesterEnd, StudyCalendar before) {
        publish(new TreeSet<>(studyWeekdays(weekStart, weekStart.plusDays(4), semesterStart, semesterEnd)),
                everyGroup(), before, new CalendarEdited.Outcome());
    }

    /**
     * New dates or first-week parity of a semester change the parity of its weeks and which days
     * have lessons: every weekday of the old and the new range, every group.
     */
    void semesterChanged(LocalDate oldStart, LocalDate oldEnd, LocalDate newStart, LocalDate newEnd,
                         StudyCalendar before) {
        LocalDate from = oldStart.isBefore(newStart) ? oldStart : newStart;
        LocalDate to = oldEnd.isAfter(newEnd) ? oldEnd : newEnd;
        publish(new TreeSet<>(studyWeekdays(from, to, from, to)), everyGroup(), before, new CalendarEdited.Outcome());
    }

    private Set<UUID> everyGroup() {
        return catalog.allGroups().stream().map(GroupInfo::id)
                .collect(Collectors.toCollection(java.util.LinkedHashSet::new));
    }

    private CalendarEdited.Outcome publish(SortedSet<LocalDate> dates, Set<UUID> groupIds, StudyCalendar before,
                                           CalendarEdited.Outcome outcome) {
        if (dates.isEmpty()) {
            return outcome;
        }
        // спершу внутрішня подія: розклад може відхилити правку, і тоді нічого не піде в outbox
        CalendarEdited edited = new CalendarEdited(List.copyOf(dates), List.copyOf(groupIds), before, outcome);
        events.publishEvent(edited);
        announce(edited.dates(), edited.groupIds());
        return edited.outcome();
    }

    /** {@code schedule.changed} for the other services (outbox) and, after the commit, for open pages (SSE). */
    private void announce(List<LocalDate> dates, List<UUID> groupIds) {
        ScheduleChanged changed = new ScheduleChanged(EventEnvelope.create(clock), dates, groupIds, List.of(),
                ScheduleChangeReason.CALENDAR_CHANGED);
        events.publishEvent(changed);
        sse.broadcast(SseEventTypes.SCHEDULE_CHANGED, changed);
    }

    private static List<LocalDate> studyWeekdays(LocalDate from, LocalDate to, LocalDate semesterStart,
                                                 LocalDate semesterEnd) {
        LocalDate start = from.isBefore(semesterStart) ? semesterStart : from;
        LocalDate end = to.isAfter(semesterEnd) ? semesterEnd : to;
        List<LocalDate> dates = new ArrayList<>();
        for (LocalDate date = start; !date.isAfter(end); date = date.plusDays(1)) {
            if (PeriodRules.isWeekday(date)) {
                dates.add(date);
            }
        }
        return dates;
    }

    /** Dates and groups an edit reaches. */
    record Affected(SortedSet<LocalDate> dates, Set<UUID> groupIds) {
    }

    /** Values of a period at one moment (an edit publishes both the old and the new state). */
    record PeriodSnapshot(LocalDate startsOn, LocalDate endsOn, ua.vtc.rozklad.core.calendar.PeriodScope scope,
                          List<Integer> courses, Set<UUID> groupIds) {

        static PeriodSnapshot of(CalendarPeriod period) {
            return new PeriodSnapshot(period.getStartsOn(), period.getEndsOn(), period.getScope(),
                    List.copyOf(period.getCourses()), Set.copyOf(period.getGroupIds()));
        }
    }
}
