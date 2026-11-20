package ua.vtc.rozklad.core.journal.web;

import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookSummaryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookReadService;
import ua.vtc.rozklad.core.journal.internal.GradebookService;
import ua.vtc.rozklad.core.journal.internal.GradebookService.GradebookCreation;
import ua.vtc.rozklad.core.journal.internal.SyncSummary;

/**
 * {@code /api/admin/journal}: the list of gradebooks; start the journal of a semester (gradebooks from the load and
 * the lessons, then a full column sync; repeatable) and re-run the sync of one gradebook's group.
 */
@RestController
@RequestMapping("/api/admin/journal")
class AdminGradebookController {

    private final GradebookService gradebooks;
    private final GradebookReadService reads;

    AdminGradebookController(GradebookService gradebooks, GradebookReadService reads) {
        this.gradebooks = gradebooks;
        this.reads = reads;
    }

    /** Every gradebook of the semester (empty = the active one), optionally of one group; role ADMIN. */
    @GetMapping("/gradebooks")
    List<GradebookSummaryDto> list(@RequestParam(required = false) UUID semesterId,
                                   @RequestParam(required = false) UUID groupId) {
        return reads.all(semesterId, groupId);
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
