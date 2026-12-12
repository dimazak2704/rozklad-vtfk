package ua.vtc.rozklad.core.reports.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.Clock;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.core.reports.internal.ReportAccess;
import ua.vtc.rozklad.core.reports.internal.ReportProblems;
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheet;
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheetBuilder;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * D-04 «Мій табель» ({@code /api/me/reports/timesheet}, TEACHER and ADMIN): the hours a teacher taught in a month
 * from the accounting ledger. A teacher reads only their own timesheet; an admin may name any teacher with
 * {@code teacherId}. The document of the same data is the report {@code teacher-timesheet}
 * ({@code POST /api/me/reports/teacher-timesheet?format=}).
 */
@RestController
@RequestMapping(MyReportsController.BASE + "/timesheet")
@Tag(name = "Документи (викладач, куратор)")
class MyTimesheetController {

    private final TeacherTimesheetBuilder timesheets;
    private final ReportAccess access;
    private final CatalogQueries catalog;
    private final Clock clock;

    MyTimesheetController(TeacherTimesheetBuilder timesheets, ReportAccess access, CatalogQueries catalog,
                          Clock clock) {
        this.timesheets = timesheets;
        this.access = access;
        this.catalog = catalog;
        this.clock = clock;
    }

    @GetMapping
    @Operation(summary = "Табель викладача за місяць (за замовчуванням — свій і поточний)")
    ResponseEntity<TeacherTimesheet> timesheet(@RequestParam(required = false) String month,
                                               @RequestParam(required = false) UUID teacherId,
                                               CurrentUser user) {
        LocalDate today = LocalDate.now(clock);
        YearMonth period = month == null || month.isBlank() ? YearMonth.from(today) : parse(month);
        UUID teacher = teacherId != null ? teacherId : ownTeacher(user);
        access.check(ReportChannel.STAFF, user, null, ReportTarget.teacher(teacher));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(timesheets.timesheet(teacher, period, today));
    }

    private UUID ownTeacher(CurrentUser user) {
        if (user.id() == null) {
            throw ReportProblems.notLinkedToTeacher();
        }
        return catalog.teacherByAccount(user.id()).map(TeacherInfo::id)
                .orElseThrow(ReportProblems::notLinkedToTeacher);
    }

    private static YearMonth parse(String month) {
        try {
            YearMonth parsed = YearMonth.parse(month.strip());
            if (parsed.getYear() < 2000 || parsed.getYear() > 2100) {
                throw FieldValidationException.of("month", "Місяць поза допустимим діапазоном (2000–2100).");
            }
            return parsed;
        } catch (DateTimeParseException malformed) {
            throw FieldValidationException.of("month", "Очікується місяць у форматі РРРР-ММ.");
        }
    }
}
