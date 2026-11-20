package ua.vtc.rozklad.core.journal.web;

import java.util.UUID;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.GradebookService;
import ua.vtc.rozklad.core.journal.internal.GradebookService.GradebookCreation;
import ua.vtc.rozklad.core.journal.internal.SyncSummary;

/**
 * {@code /api/admin/journal}: start the journal of a semester (gradebooks from the load and the lessons, then a full
 * column sync; repeatable) and re-run the sync of one gradebook's group.
 */
@RestController
@RequestMapping("/api/admin/journal")
class AdminGradebookController {

    private final GradebookService gradebooks;

    AdminGradebookController(GradebookService gradebooks) {
        this.gradebooks = gradebooks;
    }

    @PostMapping("/semesters/{semesterId}/gradebooks")
    GradebookCreation create(@PathVariable UUID semesterId) {
        return gradebooks.createForSemester(semesterId);
    }

    @PostMapping("/gradebooks/{id}/sync")
    SyncSummary sync(@PathVariable UUID id) {
        return gradebooks.resync(id);
    }
}
