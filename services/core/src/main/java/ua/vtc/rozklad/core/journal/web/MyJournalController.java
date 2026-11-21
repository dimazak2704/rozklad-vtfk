package ua.vtc.rozklad.core.journal.web;

import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookSummaryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.LessonLogDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.LessonLogRequest;
import ua.vtc.rozklad.core.journal.internal.GradebookReadService;
import ua.vtc.rozklad.core.journal.internal.LessonLogService;

/**
 * {@code /api/me/journal}: the topic of a pair by its column (D-F3) and the gradebooks of a group the caller teaches
 * (D-F2, read-only for the others). Roles TEACHER and ADMIN (matcher 6); the gradebook role is resolved per request.
 */
@RestController
@RequestMapping("/api/me/journal")
class MyJournalController {

    private final LessonLogService logs;
    private final GradebookReadService reads;

    MyJournalController(LessonLogService logs, GradebookReadService reads) {
        this.logs = logs;
        this.reads = reads;
    }

    @PutMapping("/columns/{columnId}/log")
    LessonLogDto writeLog(@PathVariable UUID columnId, @Valid @RequestBody LessonLogRequest request) {
        return logs.write(columnId, request);
    }

    @GetMapping("/groups/{groupId}/gradebooks")
    List<GradebookSummaryDto> groupGradebooks(@PathVariable UUID groupId,
                                              @RequestParam(required = false) UUID semesterId) {
        return reads.ofGroup(groupId, semesterId);
    }
}
