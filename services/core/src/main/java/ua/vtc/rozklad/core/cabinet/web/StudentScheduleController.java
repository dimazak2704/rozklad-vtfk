package ua.vtc.rozklad.core.cabinet.web;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.cabinet.internal.CabinetProblems;
import ua.vtc.rozklad.core.cabinet.internal.ics.CalendarTokenService;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.StudentScheduleDto;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleService;
import ua.vtc.rozklad.core.cabinet.internal.seen.CabinetNewsService;
import ua.vtc.rozklad.core.cabinet.internal.seen.CabinetSeenStore;
import ua.vtc.rozklad.core.cabinet.internal.seen.SeenArea;
import ua.vtc.rozklad.core.calendar.SemesterCalendar;
import ua.vtc.rozklad.core.contingent.CurrentStudent;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.timetable.ScheduleQueries;

/**
 * The student's own schedule, «нове» badges and calendar address (S-04, lane 2-3b), under {@code /api/student/**}
 * (STUDENT, ROADMAP §5.3 row 7). Every call is scoped to {@link CurrentStudent#requireStudentId()}: a student never
 * names another student. Responses are private to the caller and never cached by shared caches.
 */
@RestController
class StudentScheduleController {

    private final CurrentStudent currentStudent;
    private final StudentScheduleService schedules;
    private final CabinetNewsService news;
    private final CabinetSeenStore seen;
    private final CalendarTokenService tokens;
    private final Clock clock;

    StudentScheduleController(CurrentStudent currentStudent, StudentScheduleService schedules,
                              CabinetNewsService news, CabinetSeenStore seen, CalendarTokenService tokens,
                              Clock clock) {
        this.currentStudent = currentStudent;
        this.schedules = schedules;
        this.news = news;
        this.seen = seen;
        this.tokens = tokens;
        this.clock = clock;
    }

    /**
     * {@code GET /api/student/me/schedule?from&to}: without dates the current week (Monday to Sunday); {@code to}
     * before {@code from} or more than {@link ScheduleQueries#MAX_DAYS} days → 400 on {@code to}.
     */
    @GetMapping("/api/student/me/schedule")
    ResponseEntity<StudentScheduleDto> schedule(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        LocalDate start = from != null ? from : SemesterCalendar.weekStartOf(LocalDate.now(clock));
        LocalDate end = to != null ? to : start.plusDays(6);
        if (end.isBefore(start)) {
            throw FieldValidationException.of("to", "Кінцева дата не може бути раніше початкової");
        }
        if (ChronoUnit.DAYS.between(start, end) + 1 > ScheduleQueries.MAX_DAYS) {
            throw FieldValidationException.of("to",
                    "Можна запитати не більше " + ScheduleQueries.MAX_DAYS + " днів за раз");
        }
        return privately(schedules.schedule(currentStudent.requireStudentId(), start, end));
    }

    /** {@code GET /api/student/me/news}: the «нове» badges of the schedule, grades and absences. */
    @GetMapping("/api/student/me/news")
    ResponseEntity<CabinetNewsService.NewsDto> news() {
        return privately(news.news(currentStudent.requireStudentId()));
    }

    /**
     * {@code POST /api/student/me/seen/{area}} ({@code schedule|grades|absences}): the student opened the area; its
     * badge starts counting from now. Idempotent; the mark never moves back.
     */
    @PostMapping("/api/student/me/seen/{area}")
    ResponseEntity<SeenDto> markSeen(@PathVariable String area) {
        SeenArea seenArea = SeenArea.fromPathSegment(area).orElseThrow(() -> new NotFoundException(
                "Невідомий розділ кабінету «%s»: очікується schedule, grades або absences".formatted(area)));
        CabinetSeenStore.Mark mark = seen.markSeen(currentStudent.requireStudentId(), seenArea);
        return privately(new SeenDto(seenArea, mark.seenAt(), mark.version()));
    }

    /** {@code GET /api/student/me/calendar-token}: whether a calendar address exists (the token is never shown). */
    @GetMapping("/api/student/me/calendar-token")
    ResponseEntity<CalendarTokenService.TokenState> calendarToken() {
        CalendarTokenService.TokenState state = tokens.state(currentStudent.requireStudentId());
        ResponseEntity.BodyBuilder response = ResponseEntity.ok().cacheControl(CacheControl.noStore());
        if (state.version() != null) {
            response.eTag("\"" + state.version() + "\"");
        }
        return response.body(state);
    }

    /**
     * {@code POST /api/student/me/calendar-token}: a new calendar address, replacing the old one (which stops working
     * at once). The token is in this answer only. Optional {@code If-Match} with the version; stale → 409.
     */
    @PostMapping("/api/student/me/calendar-token")
    ResponseEntity<CalendarTokenService.IssuedToken> issueCalendarToken(
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch) {
        CalendarTokenService.IssuedToken issued = tokens.issue(currentStudent.requireStudentId(),
                CabinetProblems.optionalVersion(ifMatch));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).eTag("\"" + issued.version() + "\"")
                .body(issued);
    }

    /** {@code DELETE /api/student/me/calendar-token}: switches the address off (204 also when there is none). */
    @DeleteMapping("/api/student/me/calendar-token")
    ResponseEntity<Void> revokeCalendarToken(
            @RequestHeader(name = HttpHeaders.IF_MATCH, required = false) String ifMatch) {
        tokens.revoke(currentStudent.requireStudentId(), CabinetProblems.optionalVersion(ifMatch));
        return ResponseEntity.noContent().build();
    }

    private static <T> ResponseEntity<T> privately(T body) {
        return ResponseEntity.ok().cacheControl(CacheControl.noCache().cachePrivate()).body(body);
    }

    /** {@code POST /api/student/me/seen/{area}}. */
    record SeenDto(SeenArea area, Instant seenAt, long version) {
    }
}
