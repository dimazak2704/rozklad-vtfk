package ua.vtc.rozklad.core.cabinet.internal.ics;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.cabinet.internal.CabinetProblems;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Day;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Lesson;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleService;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.timetable.LessonViewKind;
import ua.vtc.rozklad.core.timetable.ScheduleQueries;

/**
 * The student's personal calendar feed ({@code GET /api/public/ics/{token}.ics}, S-04): the student's own lessons
 * (whole group and own subgroups, changes applied) from two weeks back to about two months ahead. Timetable only: no
 * grades, absences or names of students. Cancelled lessons are left out.
 */
@Service
@Transactional(readOnly = true)
public class StudentIcsService {

    static final int DAYS_BACK = 14;
    /** Three requests of {@link ScheduleQueries#MAX_DAYS} days. */
    static final int WINDOW_DAYS = 3 * ScheduleQueries.MAX_DAYS;

    private final CalendarTokenService tokens;
    private final StudentScheduleService schedules;
    private final Clock clock;

    StudentIcsService(CalendarTokenService tokens, StudentScheduleService schedules, Clock clock) {
        this.tokens = tokens;
        this.schedules = schedules;
        this.clock = clock;
    }

    /** @throws ua.vtc.rozklad.core.shared.error.NotFoundException the token does not open a calendar */
    public String feed(String token) {
        UUID studentId = tokens.resolve(token).orElseThrow(CabinetProblems::calendarNotFound);
        LocalDate start = LocalDate.now(clock).minusDays(DAYS_BACK);
        List<Day> days = new ArrayList<>();
        for (int offset = 0; offset < WINDOW_DAYS; offset += ScheduleQueries.MAX_DAYS) {
            LocalDate from = start.plusDays(offset);
            days.addAll(schedules.days(studentId, from, from.plusDays(ScheduleQueries.MAX_DAYS - 1L), null));
        }
        Instant stamp = clock.instant().truncatedTo(ChronoUnit.HOURS);
        List<IcsWriter.Event> events = new ArrayList<>();
        String groupCode = null;
        for (Day day : days) {
            if (day.group() != null && !day.date().isAfter(LocalDate.now(clock))) {
                groupCode = day.group().code();
            } else if (day.group() != null && groupCode == null) {
                groupCode = day.group().code();
            }
            for (Lesson lesson : day.lessons()) {
                if (lesson.kind() == LessonViewKind.CANCELLED || lesson.startsAt() == null
                        || lesson.endsAt() == null) {
                    continue;
                }
                events.add(event(day, lesson, stamp));
            }
        }
        String name = groupCode == null ? "Мій розклад — ВТФК" : "Мій розклад " + groupCode + " — ВТФК";
        return IcsWriter.write(name, events);
    }

    static IcsWriter.Event event(Day day, Lesson lesson, Instant stamp) {
        String subgroup = lesson.subgroup() > 0 ? " (підгр. " + lesson.subgroup() + ")" : "";
        String discipline = lesson.discipline() == null ? "Пара" : lesson.discipline().shortName();
        String teacher = lesson.teacher() == null ? null : lesson.teacher().shortName();
        String summary = (lesson.changed() ? "Зміна: " : "") + discipline + subgroup
                + (teacher == null ? "" : " — " + teacher);
        List<String> details = new ArrayList<>();
        if (lesson.discipline() != null) {
            details.add(lesson.discipline().name());
        }
        details.add("Група: " + day.group().code() + subgroup);
        if (teacher != null) {
            details.add("Викладач: " + teacher);
        }
        if (lesson.changed()) {
            details.add(kindText(lesson));
        }
        if (lesson.online()) {
            details.add("Дистанційно");
        }
        String location = lesson.room() == null ? (lesson.online() ? "Дистанційно" : null)
                : "ауд. " + lesson.room().name();
        return new IcsWriter.Event(lesson.id() + "@cabinet.rozklad.vtfk",
                day.date().atTime(lesson.startsAt()).atZone(TimeConfig.KYIV).toInstant(),
                day.date().atTime(lesson.endsAt()).atZone(TimeConfig.KYIV).toInstant(),
                stamp, summary, location, String.join("\n", details));
    }

    private static String kindText(Lesson lesson) {
        String reason = lesson.reasonText() == null ? "" : " (" + lesson.reasonText() + ")";
        return switch (lesson.kind()) {
            case SUBSTITUTED -> "Заміна" + reason;
            case MOVED -> "Перенесено" + reason;
            case ROOM_CHANGED -> "Інша аудиторія" + reason;
            case ADDITIONAL -> "Додаткова пара" + reason;
            case BLOCK -> "Блок пар" + reason;
            case CANCELLED, REGULAR -> "";
        };
    }
}
