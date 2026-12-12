package ua.vtc.rozklad.core.assist.internal.ask;

import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.OptionalLong;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.assist.AssistAnswer;
import ua.vtc.rozklad.core.assist.AssistException;
import ua.vtc.rozklad.core.assist.AssistFacade;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.assist.AssistPurpose;
import ua.vtc.rozklad.core.assist.AssistRequest;
import ua.vtc.rozklad.core.assist.MaskingScope;
import ua.vtc.rozklad.core.assist.RosterEntry;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DraftDto;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DraftRequest;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DraftTone;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Drafts of comments and messages (A-03, {@code TEXT_DRAFT}). The author's text is masked against the roster of
 * every group they relate to (a teacher: owned, curated and substituted groups; an administrator: the chosen group),
 * so a name of any of their students becomes a pseudonym before the text leaves core; {@link AssistFacade} puts the
 * names back locally. The group and the student are authorized first. No rules path exists for writing, so AI
 * failures come back as their ProblemDetail (503, 429, 422, 502); the author writes the text by hand then.
 */
@Service
class AskDraftService {

    private static final Logger log = LoggerFactory.getLogger(AskDraftService.class);

    private final AskScopeResolver scopes;
    private final CatalogQueries catalog;
    private final ContingentQueries contingent;
    private final AssistFacade assist;
    private final AskRateLimiter limiter;
    private final AskProperties properties;
    private final JsonMapper json;
    private final Clock clock;

    AskDraftService(AskScopeResolver scopes, CatalogQueries catalog, ContingentQueries contingent,
                    AssistFacade assist, AskRateLimiter limiter, AskProperties properties, JsonMapper json,
                    Clock clock) {
        this.scopes = scopes;
        this.catalog = catalog;
        this.contingent = contingent;
        this.assist = assist;
        this.limiter = limiter;
        this.properties = properties;
        this.json = json;
        this.clock = clock;
    }

    DraftDto draft(DraftRequest request, CurrentUser user) {
        String context = request.context().strip();
        if (context.length() > properties.maxDraftChars()) {
            throw FieldValidationException.of("context",
                    "Опис задовгий: не більше %d символів.".formatted(properties.maxDraftChars()));
        }
        SemesterInfo semester = scopes.semesterOn(LocalDate.now(clock));
        AskScope scope = scopes.resolve(user, semester);

        Set<UUID> groups = new LinkedHashSet<>();
        if (request.groupId() != null) {
            GroupInfo group = catalog.group(request.groupId())
                    .orElseThrow(() -> new NotFoundException("Групу не знайдено."));
            if (!scope.admin() && !scope.maskingGroups().contains(group.id())) {
                throw AskProblems.groupForbidden(group.code());
            }
            groups.add(group.id());
        } else if (scope.admin()) {
            throw FieldValidationException.of("groupId", "Оберіть групу, про яку пишете.");
        }
        if (!scope.admin()) {
            // ширший список — надійніше маскування: усі групи, з якими викладач пов'язаний
            groups.addAll(scope.maskingGroups());
            if (groups.isEmpty()) {
                throw AskProblems.noGroups();
            }
        }
        ScopeRoster roster = ScopeRoster.load(contingent, groups, semester.startsOn(), semester.endsOn());
        RosterEntry student = null;
        if (request.studentId() != null) {
            student = roster.entries().stream().filter(entry -> entry.studentId().equals(request.studentId()))
                    .findFirst().orElseThrow(AskProblems::studentNotFound);
            if (request.groupId() != null && !request.groupId().equals(roster.groupOf().get(student.studentId()))
                    && !memberOf(request.groupId(), student.studentId(), semester)) {
                throw AskProblems.studentNotFound();
            }
        }

        // вимкнений ШІ не витрачає годинний ліміт: фасад сам відповість, чому (вимкнено чи провайдер недоступний)
        if (assist.mode(AssistPurpose.TEXT_DRAFT) != AssistMode.OFF) {
            OptionalLong wait = limiter.acquire(user.id());
            if (wait.isPresent()) {
                throw AskProblems.rateLimited(wait.getAsLong());
            }
        }
        ObjectNode input = json.createObjectNode();
        input.put("kind", request.kind().name());
        input.put("tone", (request.tone() == null ? DraftTone.NEUTRAL : request.tone()).name());
        input.put("author", scope.admin() ? "адміністратор" : "викладач");
        if (student != null) {
            input.put("student", student.displayName());
        }
        if (request.discipline() != null && !request.discipline().isBlank()) {
            input.put("discipline", request.discipline().strip());
        }
        input.put("context", context);

        AssistAnswer answer = assist.ask(AssistRequest.of(AssistPurpose.TEXT_DRAFT,
                MaskingScope.students(roster.entries()), input));
        JsonNode draft = answer.output().path("draft");
        if (!draft.isString() || draft.asString().isBlank()) {
            throw AssistException.answerInvalid();
        }
        List<String> alternatives = new ArrayList<>();
        answer.output().path("alternatives").forEach(item -> {
            if (item.isString() && !item.asString().isBlank() && alternatives.size() < 2) {
                alternatives.add(item.asString());
            }
        });
        log.info("Draft {} written ({}): roster {}, context {} chars", request.kind(), answer.source(),
                roster.entries().size(), context.length());
        return new DraftDto(draft.asString(), alternatives, answer.source());
    }

    /** The student was in the group in the semester (a student of several groups is listed once in the roster). */
    private boolean memberOf(UUID groupId, UUID studentId, SemesterInfo semester) {
        return contingent.members(groupId, semester.startsOn(), semester.endsOn()).stream()
                .anyMatch(member -> member.student().id().equals(studentId));
    }
}
