package ua.vtc.rozklad.core.reports.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.Clock;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.core.reports.internal.AbsenceMonthlyBuilder;
import ua.vtc.rozklad.core.reports.internal.AbsenceMonthlyBuilder.Period;
import ua.vtc.rozklad.core.reports.internal.GroupAbsenceReport;
import ua.vtc.rozklad.core.reports.internal.ReportAccess;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * D-01 «Пропуски групи» as JSON for the page: {@code GET /api/me/reports/absences} (the group's curator or an
 * admin) and its admin mirror {@code GET /api/admin/reports/absences}. {@code from}/{@code to} default to the month
 * of the other end or of today. The document of the same data is the report {@code group-absences}
 * ({@code POST …/reports/group-absences?format=}). Personal data: {@code no-store}.
 */
@RestController
@Tag(name = "Документи (викладач, куратор)")
class AbsenceReportController {

    static final String STAFF_PATH = MyReportsController.BASE + "/absences";
    static final String ADMIN_PATH = "/api/admin/reports/absences";

    private final AbsenceMonthlyBuilder absences;
    private final ReportAccess access;
    private final Clock clock;

    AbsenceReportController(AbsenceMonthlyBuilder absences, ReportAccess access, Clock clock) {
        this.absences = absences;
        this.access = access;
        this.clock = clock;
    }

    @GetMapping(STAFF_PATH)
    @Operation(summary = "Пропуски групи за період (за замовчуванням — поточний місяць): куратор або адміністрація")
    ResponseEntity<GroupAbsenceReport> staff(@RequestParam UUID groupId, @RequestParam(required = false) String from,
                                             @RequestParam(required = false) String to, CurrentUser user) {
        return report(ReportChannel.STAFF, groupId, from, to, user);
    }

    @GetMapping(ADMIN_PATH)
    @Operation(summary = "Пропуски групи за період (адміністрація)")
    ResponseEntity<GroupAbsenceReport> admin(@RequestParam UUID groupId, @RequestParam(required = false) String from,
                                             @RequestParam(required = false) String to, CurrentUser user) {
        return report(ReportChannel.ADMIN, groupId, from, to, user);
    }

    private ResponseEntity<GroupAbsenceReport> report(ReportChannel channel, UUID groupId, String from, String to,
                                                      CurrentUser user) {
        LocalDate today = LocalDate.now(clock);
        Period period = Period.parse(from, to, today);
        access.check(channel, user, null, ReportTarget.group(groupId));
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(absences.report(groupId, period, today));
    }
}
