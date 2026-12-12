package ua.vtc.rozklad.core.cabinet.internal.notify;

import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.cabinet.internal.CabinetProblems;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotAbsences;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotGrade;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotLesson;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotSummaryDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotToday;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.GroupDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.SemesterDto;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Day;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Lesson;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleService;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.journal.StudentGradebook;
import ua.vtc.rozklad.core.journal.StudentJournalQueries;

/**
 * The bot's private-menu summary of one student: today's own lessons, the semester's gradebooks with the student's
 * averages and the absence hours. Grades and absences come only from {@link StudentJournalQueries} (the student's
 * own view). Statements: the student (1), today's schedule (timeline + group schedule), the gradebooks (≤ 4), the
 * absences (≤ 4) and the discipline names (1).
 */
@Service
@Transactional(readOnly = true)
public class BotSummaryService {

    private final StudentDirectory students;
    private final StudentScheduleService schedules;
    private final StudentJournalQueries journal;
    private final CalendarQueries calendar;
    private final CatalogQueries catalog;
    private final Clock clock;

    BotSummaryService(StudentDirectory students, StudentScheduleService schedules, StudentJournalQueries journal,
                      CalendarQueries calendar, CatalogQueries catalog, Clock clock) {
        this.students = students;
        this.schedules = schedules;
        this.journal = journal;
        this.calendar = calendar;
        this.catalog = catalog;
        this.clock = clock;
    }

    /** @throws ua.vtc.rozklad.core.shared.error.NotFoundException an unknown student */
    public BotSummaryDto summary(UUID studentId) {
        StudentDirectory.Known student = students.find(studentId).orElseThrow(CabinetProblems::studentNotFound);
        LocalDate today = LocalDate.now(clock);
        List<Day> days = schedules.days(studentId, today, today, null);
        Day day = days.isEmpty() ? null : days.getFirst();
        BotToday todayLessons = day == null ? new BotToday(false, null, List.of())
                : new BotToday(day.studyDay(), day.note(), day.lessons().stream().map(BotSummaryService::lesson)
                .toList());
        GroupDto group = day == null || day.group() == null ? null
                : new GroupDto(day.group().id(), day.group().code());
        Optional<SemesterInfo> semester = calendar.activeSemester().or(() -> calendar.semesterOn(today));
        if (semester.isEmpty()) {
            return new BotSummaryDto(studentId, student.accountId(), today, group, todayLessons, null, List.of(),
                    new BotAbsences(0, 0, 0, 0));
        }
        UUID semesterId = semester.get().id();
        List<StudentGradebook> gradebooks = journal.studentGradebooks(studentId, semesterId);
        Map<UUID, DisciplineRef> disciplines = gradebooks.isEmpty() ? Map.of()
                : catalog.disciplineRefs(gradebooks.stream().map(book -> book.gradebook().disciplineId())
                .collect(Collectors.toSet()));
        List<BotGrade> grades = new ArrayList<>();
        for (StudentGradebook book : gradebooks) {
            DisciplineRef discipline = disciplines.get(book.gradebook().disciplineId());
            grades.add(new BotGrade(book.gradebook().id(), discipline == null ? null : discipline.shortName(),
                    book.gradebook().gradeScale(), book.average(), book.gradedCount(), book.lastControlPeriod(),
                    book.twos(), book.notCertified()));
        }
        grades.sort(Comparator.comparing((BotGrade grade) -> grade.discipline() == null ? "" : grade.discipline(),
                UkrainianOrder.NATURAL).thenComparing(BotGrade::gradebookId));
        return new BotSummaryDto(studentId, student.accountId(), today, group, todayLessons,
                new SemesterDto(semesterId, semester.get().name()), grades,
                absences(journal.studentAbsences(studentId, semesterId)));
    }

    static BotAbsences absences(List<StudentAbsence> absences) {
        int hours = 0;
        int excused = 0;
        for (StudentAbsence absence : absences) {
            hours += absence.hours();
            if (absence.excused()) {
                excused += absence.hours();
            }
        }
        return new BotAbsences(absences.size(), hours, excused, hours - excused);
    }

    private static BotLesson lesson(Lesson lesson) {
        return new BotLesson(lesson.pair(), lesson.startsAt(), lesson.endsAt(),
                lesson.discipline() == null ? null : lesson.discipline().shortName(),
                lesson.teacher() == null ? null : lesson.teacher().shortName(),
                lesson.room() == null ? null : lesson.room().name(), lesson.subgroup(), lesson.kind(),
                lesson.changed(), lesson.online());
    }
}
