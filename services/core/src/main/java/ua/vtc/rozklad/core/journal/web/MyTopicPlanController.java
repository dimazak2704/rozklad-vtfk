package ua.vtc.rozklad.core.journal.web;

import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.TopicPlanService;
import ua.vtc.rozklad.core.journal.internal.TopicSuggestionService;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.AcceptResultDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.AcceptSuggestionsRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.ProgramCopyRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicImportResultDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicPasteRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicPlanDto;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicPlanRequest;
import ua.vtc.rozklad.core.journal.internal.topics.TopicPlanDtos.TopicSuggestionsDto;

/**
 * {@code /api/me/journal/gradebooks/{id}/topic-plan} and {@code …/topic-suggestions} (J-02). Roles TEACHER and ADMIN
 * (matcher 6); the gradebook role is resolved per request: everyone with one reads, the owner writes, ADMIN with a
 * reason. {@code dryRun} of a paste or a program copy defaults to {@code true}: nothing changes unless asked.
 */
@RestController
@RequestMapping("/api/me/journal/gradebooks/{id}")
class MyTopicPlanController {

    private final TopicPlanService plans;
    private final TopicSuggestionService suggestions;

    MyTopicPlanController(TopicPlanService plans, TopicSuggestionService suggestions) {
        this.plans = plans;
        this.suggestions = suggestions;
    }

    @GetMapping("/topic-plan")
    TopicPlanDto plan(@PathVariable UUID id) {
        return plans.read(id);
    }

    @PutMapping("/topic-plan")
    TopicPlanDto replace(@PathVariable UUID id, @Valid @RequestBody TopicPlanRequest request) {
        return plans.replace(id, request);
    }

    @PostMapping("/topic-plan/paste")
    TopicImportResultDto paste(@PathVariable UUID id, @RequestParam(defaultValue = "true") boolean dryRun,
                               @Valid @RequestBody TopicPasteRequest request) {
        return plans.paste(id, request, dryRun);
    }

    @PostMapping("/topic-plan/import-program")
    TopicImportResultDto importProgram(@PathVariable UUID id, @RequestParam(defaultValue = "true") boolean dryRun,
                                       @Valid @RequestBody ProgramCopyRequest request) {
        return plans.copyProgram(id, request, dryRun);
    }

    @GetMapping("/topic-suggestions")
    TopicSuggestionsDto suggestions(@PathVariable UUID id) {
        return suggestions.suggestions(id);
    }

    @PostMapping("/topic-suggestions/accept")
    AcceptResultDto accept(@PathVariable UUID id, @Valid @RequestBody AcceptSuggestionsRequest request) {
        return suggestions.accept(id, request);
    }
}
