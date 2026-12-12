package ua.vtc.rozklad.core.reports.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.reports.internal.reconciliation.JournalHealth;
import ua.vtc.rozklad.core.reports.internal.reconciliation.ReconciliationService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * J-10 «Стан журналів»: the plan → timetable → journal reconciliation of a semester. {@code /api/me/...} (TEACHER,
 * ADMIN with a teacher record): the caller's own gradebooks; {@code /api/admin/...} (ADMIN): the college or one
 * group. The semester defaults to the current one.
 */
@RestController
@Tag(name = "Документи (викладач, куратор)")
class ReconciliationController {

    static final String MINE = MyReportsController.BASE + "/reconciliation";
    static final String ADMIN = AdminReportsController.BASE + "/reconciliation";

    private final ReconciliationService reconciliation;

    ReconciliationController(ReconciliationService reconciliation) {
        this.reconciliation = reconciliation;
    }

    @GetMapping(MINE)
    @Operation(summary = "Стан моїх журналів у семестрі: план, проведені пари, порожні пари, сироти, теми")
    ResponseEntity<JournalHealth> mine(@RequestParam(required = false) UUID semesterId, CurrentUser user) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(reconciliation.forTeacher(user.id(), semesterId));
    }

    @GetMapping(ADMIN)
    @Operation(summary = "Стан журналів коледжу або групи в семестрі")
    ResponseEntity<JournalHealth> college(@RequestParam(required = false) UUID semesterId,
                                          @RequestParam(required = false) UUID groupId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(reconciliation.forAdmin(semesterId, groupId));
    }
}
