package ua.vtc.rozklad.core.journal.web;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.ProgramTopicImportService;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.ProgramTopicsImportRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.ProgramTopicsImportResultDto;

/**
 * {@code POST /api/admin/import/journal/disciplines/{id}/topic-plan[?dryRun=true]} (ADMIN or the importer's SERVICE
 * account, matcher 3): the topics of a discipline's program read by the importer. {@code Idempotency-Key} is accepted
 * and ignored: the replacement itself is idempotent.
 */
@RestController
class AdminProgramTopicImportController {

    private final ProgramTopicImportService imports;

    AdminProgramTopicImportController(ProgramTopicImportService imports) {
        this.imports = imports;
    }

    @PostMapping("/api/admin/import/journal/disciplines/{id}/topic-plan")
    ProgramTopicsImportResultDto importTopics(@PathVariable UUID id, @RequestParam(defaultValue = "false") boolean dryRun,
                                              @Valid @RequestBody ProgramTopicsImportRequest request) {
        return imports.apply(id, request, dryRun);
    }
}
