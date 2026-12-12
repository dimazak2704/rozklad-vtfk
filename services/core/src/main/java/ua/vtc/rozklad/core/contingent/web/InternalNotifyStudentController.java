package ua.vtc.rozklad.core.contingent.web;

import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.contingent.internal.account.NotifyStudentService;
import ua.vtc.rozklad.core.contingent.internal.account.StudentAccountDtos.NotifyStudentDto;

/**
 * {@code GET /api/internal/notify/students/by-account/{accountId}} (SERVICE_NOTIFICATION, ROADMAP §5.3 row 12): the
 * student linked to a sign-in account; 404 when none is.
 */
@RestController
class InternalNotifyStudentController {

    private final NotifyStudentService students;

    InternalNotifyStudentController(NotifyStudentService students) {
        this.students = students;
    }

    @GetMapping("/api/internal/notify/students/by-account/{accountId}")
    NotifyStudentDto byAccount(@PathVariable UUID accountId) {
        return students.byAccount(accountId);
    }
}
