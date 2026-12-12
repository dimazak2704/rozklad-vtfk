package ua.vtc.rozklad.core.cabinet.web;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.cabinet.internal.notify.BotSummaryService;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotSummaryDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.StudentDigestDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.SubstitutionStudentsDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.StudentDigestService;
import ua.vtc.rozklad.core.cabinet.internal.notify.SubstitutionAudienceService;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * The cabinet's internals for notification (SERVICE_NOTIFICATION, ROADMAP §5.3 row 12; fixtures in
 * {@code testdata/contracts/notify/}): the student digest, the bot's menu summary and the audience of a published
 * change. Students are addressed by student id (the {@code JournalEntriesChanged} contract carries student ids); the
 * answers carry the account id the bot binds to.
 */
@RestController
class InternalNotifyCabinetController {

    private final StudentDigestService digests;
    private final BotSummaryService summaries;
    private final SubstitutionAudienceService audiences;
    private final Clock clock;

    InternalNotifyCabinetController(StudentDigestService digests, BotSummaryService summaries,
                                    SubstitutionAudienceService audiences, Clock clock) {
        this.digests = digests;
        this.summaries = summaries;
        this.audiences = audiences;
        this.clock = clock;
    }

    /**
     * {@code GET /api/internal/notify/students/{studentId}/digest?since=&gradebookId=…}: {@code since} (ISO instant)
     * at most {@value StudentDigestService#MAX_DAYS_BACK} days back; {@code gradebookId} (repeatable) narrows the
     * read to the changed gradebooks. 404 for an unknown student.
     */
    @GetMapping("/api/internal/notify/students/{studentId}/digest")
    StudentDigestDto digest(@PathVariable UUID studentId,
                            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant since,
                            @RequestParam(name = "gradebookId", required = false) List<UUID> gradebookIds) {
        if (since.isBefore(clock.instant().minus(Duration.ofDays(StudentDigestService.MAX_DAYS_BACK)))) {
            throw FieldValidationException.of("since",
                    "Не раніше ніж за " + StudentDigestService.MAX_DAYS_BACK + " днів до цього моменту");
        }
        return digests.digest(studentId, since, gradebookIds == null ? List.of() : gradebookIds);
    }

    /** {@code GET /api/internal/notify/students/{studentId}/bot-summary}; 404 for an unknown student. */
    @GetMapping("/api/internal/notify/students/{studentId}/bot-summary")
    BotSummaryDto botSummary(@PathVariable UUID studentId) {
        return summaries.summary(studentId);
    }

    /** {@code GET /api/internal/notify/substitutions/{changeId}/students}; 404 for an unknown change. */
    @GetMapping("/api/internal/notify/substitutions/{changeId}/students")
    SubstitutionStudentsDto substitutionStudents(@PathVariable UUID changeId) {
        return audiences.students(changeId);
    }
}
