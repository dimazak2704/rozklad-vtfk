package ua.vtc.rozklad.core.cabinet.internal.schedule;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.RoomRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.timetable.LessonView;
import ua.vtc.rozklad.core.timetable.LessonViewKind;
import ua.vtc.rozklad.core.timetable.ScheduleView;

/** DTOs of {@code GET /api/student/me/schedule} (S-04, lane 2-3b). */
public final class StudentScheduleDtos {

    private StudentScheduleDtos() {
    }

    /**
     * The student's own timetable for {@code [from, to]}: study days Monday–Friday, each in the group the student
     * was in that day, with the lessons of the whole group and of the student's own subgroups only.
     *
     * @param seenAt        when the student last opened the schedule ({@code null}: never)
     * @param unseenChanges changed lessons of the range applied after {@code seenAt} (at most 7 days back)
     */
    public record StudentScheduleDto(LocalDate from, LocalDate to, Instant seenAt, int unseenChanges,
                                     List<Day> days) {

        public StudentScheduleDto {
            days = List.copyOf(days);
        }
    }

    /**
     * One day.
     *
     * @param group     the student's group that day; {@code null} (with no lessons and {@code studyDay} false)
     *                  when the student studies in no group that day
     * @param practices blocks of the day for the group (practice, НС, сесія), as in the group's schedule
     */
    public record Day(LocalDate date, int weekday, String weekdayLabel, Parity parity, boolean studyDay,
                      String note, StudentGroupDto group, List<Lesson> lessons,
                      List<ScheduleView.Practice> practices) {

        public Day {
            lessons = List.copyOf(lessons);
            practices = List.copyOf(practices);
        }
    }

    public record StudentGroupDto(UUID id, String code) {
    }

    /**
     * A lesson of the student: the fields of {@code LessonView} (CONTRACTS.md §1) plus what the cabinet adds.
     *
     * @param subgroup        0 = the whole group, k = subgroup k
     * @param subgroupUnknown a subgroup lesson shown because the student has no subgroup for the discipline yet
     *                        (the student sees every subgroup's lesson rather than none)
     * @param changed         the lesson differs from the base timetable (заміна, перенесення, скасування …)
     * @param unseen          changed after the student last opened the schedule («нове»)
     */
    public record Lesson(UUID id, int pair, LocalTime startsAt, LocalTime endsAt, DisciplineRef discipline,
                         TeacherRef teacher, RoomRef room, int subgroup, boolean subgroupUnknown, Parity parity,
                         LessonViewKind kind, boolean online, LessonView.Original original, String reasonText,
                         UUID changeId, boolean changed, boolean unseen) {
    }
}
