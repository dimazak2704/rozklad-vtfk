package ua.vtc.rozklad.core.cabinet.internal.home;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.cabinet.internal.grades.CabinetSemesters;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.SemesterDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.CuratedGroupHomeDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.LastDayDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.StaffHomeDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.StudentAbsenceSummaryDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.StudentHomeDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.TeacherHomeDto;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Day;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.Lesson;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.StudentScheduleDto;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleService;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.contingent.CurrentStudent;
import ua.vtc.rozklad.core.curator.CuratedGroup;
import ua.vtc.rozklad.core.curator.CuratorQueries;
import ua.vtc.rozklad.core.curator.ExcuseRange;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.journal.FillScope;
import ua.vtc.rozklad.core.journal.FillStats;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.StudentAttendance;
import ua.vtc.rozklad.core.journal.StudentJournalQueries;
import ua.vtc.rozklad.core.journal.StudentAbsence;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.timetable.LessonViewKind;
import ua.vtc.rozklad.core.timetable.ScheduleOwnerType;
import ua.vtc.rozklad.core.timetable.ScheduleQueries;
import ua.vtc.rozklad.core.timetable.ScheduleView;

/**
 * The role homes (ROADMAP 3-6b, P-07): the facts behind the one-line summary of the teacher's «Сьогодні» with the
 * curator's groups, and of the student's «Сьогодні». Reads only public module APIs.
 *
 * <p>Statements of the staff home: the caller's teacher (1); the teacher section — the teacher's schedule of the
 * last week (owner, calendar, bells, lessons), today's unmarked columns and the journal fill of the last day with
 * pairs; the curator section — the curated groups, then per group today's absences and excuses. The student home:
 * the schedule of today (timeline, then the group schedule) and the absences of the active semester (semester,
 * absences, rule set, excuses when there are absences). The budgets are asserted in {@code CabinetHomeIT}.
 */
@Service
@Transactional(readOnly = true)
public class HomeService {

    /** How far back the teacher home looks for the last day with pairs (a holiday week included). */
    static final int LOOKBACK_DAYS = 7;

    private final CurrentUserService currentUser;
    private final CurrentStudent currentStudent;
    private final ScheduleQueries schedules;
    private final JournalQueries journal;
    private final StudentJournalQueries studentJournal;
    private final CuratorQueries curator;
    private final StudentScheduleService studentSchedules;
    private final CabinetSemesters semesters;
    private final Clock clock;

    HomeService(CurrentUserService currentUser, CurrentStudent currentStudent, ScheduleQueries schedules,
                JournalQueries journal, StudentJournalQueries studentJournal, CuratorQueries curator,
                StudentScheduleService studentSchedules, CabinetSemesters semesters, Clock clock) {
        this.currentUser = currentUser;
        this.currentStudent = currentStudent;
        this.schedules = schedules;
        this.journal = journal;
        this.studentJournal = studentJournal;
        this.curator = curator;
        this.studentSchedules = studentSchedules;
        this.semesters = semesters;
        this.clock = clock;
    }

    /** {@code GET /api/me/home}: an account without a teacher gets an empty home (no teacher, no groups). */
    public StaffHomeDto staffHome() {
        ZonedDateTime now = clock.instant().atZone(TimeConfig.KYIV);
        LocalDate today = now.toLocalDate();
        TeacherRef teacher = currentUser.currentTeacher().orElse(null);
        if (teacher == null) {
            return new StaffHomeDto(today, null, List.of());
        }
        return new StaffHomeDto(today, teacherSection(teacher.id(), today, now.toLocalTime()),
                curatorSection(teacher.id(), today));
    }

    public TeacherHomeDto teacherSection(UUID teacherId, LocalDate today, LocalTime now) {
        ScheduleView view = schedules.schedule(ScheduleOwnerType.TEACHER, teacherId,
                today.minusDays(LOOKBACK_DAYS), today);
        HomeRules.TeacherDay day = HomeRules.teacherDay(view, today, now, journal.pendingAttendance(teacherId,
                today));
        LastDayDto lastDay = null;
        if (day.lastDay() != null) {
            int pairs = 0;
            int filled = 0;
            for (FillStats stats : journal.fillStats(FillScope.teacher(teacherId), day.lastDay(), day.lastDay())) {
                pairs += stats.pairs();
                filled += stats.filledPairs();
            }
            // розклад казав, що пари були, але журнал їх не має (колонок ще немає): про заповнення нічого не кажемо
            lastDay = pairs == 0 ? null : new LastDayDto(day.lastDay(), pairs, filled);
        }
        return new TeacherHomeDto(teacherId, day.pairs(), day.changes(), day.unmarked(), day.next(), lastDay);
    }

    public List<CuratedGroupHomeDto> curatorSection(UUID teacherId, LocalDate today) {
        List<CuratedGroupHomeDto> groups = new ArrayList<>();
        for (CuratedGroup group : curator.curatedGroups(teacherId)) {
            List<StudentAbsence> absences = journal.absenceHours(group.id(), today, today);
            List<ExcuseRange> excuses = absences.isEmpty() ? List.of()
                    : curator.excuseRanges(group.id(), today, today);
            groups.add(HomeRules.curatedGroup(group, absences, excuses));
        }
        return List.copyOf(groups);
    }

    /** {@code GET /api/student/me/home}: 403 {@code ACCOUNT_NOT_LINKED_TO_STUDENT} without a linked student. */
    public StudentHomeDto studentHome() {
        UUID studentId = currentStudent.requireStudentId();
        LocalDate today = clock.instant().atZone(TimeConfig.KYIV).toLocalDate();
        StudentScheduleDto schedule = studentSchedules.schedule(studentId, today, today);
        Day day = schedule.days().stream().filter(d -> d.date().equals(today)).findFirst().orElse(null);
        List<Lesson> lessons = day == null ? List.of() : day.lessons();
        List<Lesson> held = lessons.stream().filter(lesson -> lesson.kind() != LessonViewKind.CANCELLED).toList();
        int pairs = (int) held.stream().mapToInt(Lesson::pair).distinct().count();
        int changes = (int) lessons.stream().filter(Lesson::changed).count();
        int unseen = (int) lessons.stream().filter(Lesson::unseen).count();
        var first = held.stream().map(Lesson::startsAt).filter(Objects::nonNull).min(Comparator.naturalOrder())
                .orElse(null);
        var last = held.stream().map(Lesson::endsAt).filter(Objects::nonNull).max(Comparator.naturalOrder())
                .orElse(null);
        return new StudentHomeDto(today, day != null && day.studyDay(), pairs, changes, unseen, first, last,
                absences(studentId, today));
    }

    private StudentAbsenceSummaryDto absences(UUID studentId, LocalDate today) {
        SemesterDto semester = semesters.active().orElse(null);
        if (semester == null || today.isBefore(semester.startsOn())) {
            return null;
        }
        LocalDate to = today.isAfter(semester.endsOn()) ? semester.endsOn() : today;
        StudentAttendance attendance = studentJournal.studentAttendance(studentId, semester.startsOn(), to);
        List<ExcuseRange> excuses = attendance.absences().isEmpty() || attendance.groupIds().isEmpty() ? List.of()
                : curator.excuseRanges(attendance.groupIds().getFirst(), semester.startsOn(), to);
        return HomeRules.absenceSummary(studentId, semester.startsOn(), to, attendance.absences(), excuses,
                curator.ruleSet());
    }
}
