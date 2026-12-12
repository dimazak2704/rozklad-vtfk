package ua.vtc.rozklad.core.assist.internal.ask;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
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
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DisciplineOption;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.GroupOption;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.InterpretDto;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.Notice;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.Options;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.ResultDto;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.Source;
import ua.vtc.rozklad.core.assist.internal.masking.Diminutives;
import ua.vtc.rozklad.core.assist.internal.masking.PseudonymMap;
import ua.vtc.rozklad.core.assist.internal.masking.RosterMasker;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.SemesterInfo;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupCodes;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.journal.GradebookRef;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Natural-language questions (A-02): {@link #interpret} turns a question into a {@link QueryDsl} — the rule grammar
 * first, over the question masked locally against the caller's roster; the {@code NL_QUERY} LLM second, only when
 * the rules miss the metric or the group, through {@link AssistFacade} (masked again there, with the hashed
 * deny-list); {@link #run} executes a query after validating it and checking the caller's access. Authorization
 * comes before any read: a group outside the caller's scope is refused before its roster is loaded. Rules paths
 * always complete (DEC-10): when the AI is off, over a limit or failing, the answer carries a notice instead.
 * Logs never carry the question, names or results.
 */
@Service
class AskQueryService {

    private static final Logger log = LoggerFactory.getLogger(AskQueryService.class);

    static final String AI_SKIPPED = "AI_SKIPPED";
    static final String PERIOD_CLIPPED = "PERIOD_CLIPPED";
    static final String GRADES_WHOLE_SEMESTER = "GRADES_WHOLE_SEMESTER";
    static final String DISCIPLINE_AMBIGUOUS = "DISCIPLINE_AMBIGUOUS";
    static final String ONE_STUDENT = "ONE_STUDENT";

    private final AskScopeResolver scopes;
    private final CalendarQueries calendar;
    private final CatalogQueries catalog;
    private final JournalQueries journal;
    private final ContingentQueries contingent;
    private final AssistFacade assist;
    private final QueryExecutor executor;
    private final AskRateLimiter limiter;
    private final AskProperties properties;
    private final JsonMapper json;
    private final Clock clock;

    AskQueryService(AskScopeResolver scopes, CalendarQueries calendar, CatalogQueries catalog, JournalQueries journal,
                    ContingentQueries contingent, AssistFacade assist, QueryExecutor executor, AskRateLimiter limiter,
                    AskProperties properties, JsonMapper json, Clock clock) {
        this.scopes = scopes;
        this.calendar = calendar;
        this.catalog = catalog;
        this.journal = journal;
        this.contingent = contingent;
        this.assist = assist;
        this.executor = executor;
        this.limiter = limiter;
        this.properties = properties;
        this.json = json;
        this.clock = clock;
    }

    InterpretDto interpret(String question, CurrentUser user) {
        String q = question == null ? "" : question.strip();
        if (q.isEmpty()) {
            throw FieldValidationException.of("q", "Напишіть питання.");
        }
        if (q.length() > properties.maxQuestionChars()) {
            throw FieldValidationException.of("q",
                    "Питання задовге: не більше %d символів.".formatted(properties.maxQuestionChars()));
        }
        LocalDate today = LocalDate.now(clock);
        SemesterInfo semester = scopes.semesterOn(today);
        AskScope scope = scopes.resolve(user, semester);
        List<Notice> notices = new ArrayList<>();

        // група з питання: коди груп не персональні, а доступ перевіряємо до будь-якого читання її даних
        GroupInfo group = null;
        for (String code : RuleGrammar.groupCodes(q)) {
            Optional<GroupInfo> found = catalog.groupByCode(code);
            if (found.isPresent()) {
                group = found.get();
                break;
            }
        }
        if (group != null && !scope.readsGroup(group.id())) {
            throw AskProblems.groupForbidden(group.code());
        }

        Set<UUID> rosterGroups = group != null ? Set.of(group.id()) : scope.readableGroups();
        ScopeRoster roster = ScopeRoster.load(contingent, rosterGroups, semester.startsOn(), semester.endsOn());
        PseudonymMap pseudonyms = new PseudonymMap();
        String masked = new RosterMasker(roster.entries(), Diminutives.builtIn()).mask(q, pseudonyms);
        RuleGrammar.Parsed parsed = RuleGrammar.parse(masked, today, semester);

        Resolved r = new Resolved();
        r.metric = parsed.metric();
        r.topic = parsed.topic();
        r.group = group;
        r.period = parsed.period();
        r.comparator = parsed.comparator();
        r.threshold = parsed.threshold();
        if (!parsed.students().isEmpty()) {
            r.student = pseudonyms.studentFor(parsed.students().getFirst()).orElse(null);
            if (parsed.students().size() > 1) {
                notices.add(new Notice(ONE_STUDENT, "У питанні кілька студентів: показано першого. "
                        + "Спитайте про кожного окремо."));
            }
        }
        if (r.group == null && r.student != null) {
            r.group = catalog.group(roster.groupOf().get(r.student.studentId())).orElse(null);
        }
        if (r.group == null) {
            r.group = defaultGroup(scope, parsed.myGroup());
        }

        boolean metricMissing = r.metric == null && r.topic == null && !parsed.metricConflict();
        Source source = Source.RULES;
        String aiClarification = null;
        if (metricMissing || r.group == null) {
            Optional<AiHint> hint = askAi(q, today, semester, scope, r.group, rosterGroups, notices, user);
            if (hint.isPresent()) {
                AiHint ai = hint.get();
                source = ai.source();
                aiClarification = ai.clarification();
                merge(r, ai, parsed, roster);
            }
        }

        // семестр — той, що містить кінець періоду; оцінки рахуються за семестр цілком
        if (r.period != null && !semester.contains(r.period.to())) {
            Optional<SemesterInfo> other = semesterOf(r.period);
            if (other.isPresent() && !other.get().id().equals(semester.id())) {
                semester = other.get();
                scope = scopes.resolve(user, semester);
                if (r.group != null && !scope.readsGroup(r.group.id())) {
                    throw AskProblems.groupForbidden(r.group.code());
                }
            }
        }
        boolean grades = r.metric != null && r.metric.kind() == QueryMetric.Kind.GRADE;
        if (grades) {
            if (r.period != null && !parsed.wholeSemester()) {
                notices.add(new Notice(GRADES_WHOLE_SEMESTER, "Оцінки рахуються за весь семестр."));
            }
            r.period = new QueryDsl.Period(semester.startsOn(), semester.endsOn());
        } else if (r.period == null) {
            r.period = new QueryDsl.Period(semester.startsOn(), clampedToday(today, semester));
        } else {
            r.period = clip(r.period, semester, notices);
        }

        List<DisciplineRef> disciplines = r.group == null ? List.of()
                : readableDisciplines(r.group.id(), semester, scope);
        if (r.group != null && r.discipline == null) {
            DisciplineMatcher.Result match = DisciplineMatcher.match(parsed.residual(), disciplines);
            r.discipline = match.match();
            if (!match.ambiguous().isEmpty()) {
                notices.add(new Notice(DISCIPLINE_AMBIGUOUS, "Назва підходить до кількох дисциплін ("
                        + match.ambiguous().stream().map(DisciplineRef::name).collect(Collectors.joining(", "))
                        + "): оберіть потрібну."));
            }
        }

        QueryGroupBy groupBy = parsed.groupBy() != null ? parsed.groupBy()
                : r.student != null ? QueryGroupBy.DISCIPLINE : QueryGroupBy.STUDENT;
        if (r.student != null && groupBy == QueryGroupBy.GROUP) {
            groupBy = QueryGroupBy.STUDENT;
        }
        if (r.comparator == null && r.threshold == null && parsed.who() && r.metric != null
                && r.metric != QueryMetric.AVERAGE_GRADE) {
            // «хто пропускав…», «у кого двійки»: лише ті, у кого щось є
            r.comparator = QueryComparator.GT;
            r.threshold = BigDecimal.ZERO;
        }
        QueryOrder order = order(parsed, r);
        int limit = parsed.limit() != null ? parsed.limit() : QueryDsl.MAX_LIMIT;

        QueryDsl dsl = new QueryDsl(r.metric,
                new QueryDsl.Scope(r.group == null ? null : r.group.id(),
                        r.discipline == null ? null : r.discipline.id(),
                        r.student == null ? null : r.student.studentId()),
                r.period, r.comparator, r.threshold, groupBy, order, limit);
        String clarification = clarification(dsl, r, parsed, aiClarification, scope);
        boolean complete = clarification == null && dsl.complete();
        log.info("NL question interpreted: source {}, complete {}, metric {}, roster {}", source, complete,
                r.metric, roster.entries().size());
        return new AskDtos.InterpretDto(dsl,
                QueryLabels.interpretation(dsl, new QueryLabels.Names(r.group == null ? null : r.group.code(),
                        r.discipline == null ? null : r.discipline.name(),
                        r.student == null ? null : r.student.displayName())),
                source, complete, complete ? null : clarification, notices, options(scope, disciplines));
    }

    ResultDto run(QueryDsl dsl, CurrentUser user) {
        QueryDslValidator.validate(dsl);
        SemesterInfo semester = semesterOf(dsl.period()).orElseThrow(AskProblems::noSemester);
        AskScope scope = scopes.resolve(user, semester);
        GroupInfo group = catalog.group(dsl.scope().groupId())
                .orElseThrow(() -> new NotFoundException("Групу не знайдено."));
        if (!scope.readsGroup(group.id())) {
            throw AskProblems.groupForbidden(group.code());
        }
        UUID disciplineId = dsl.scope().disciplineId();
        if (disciplineId != null && !scope.reads(group.id(), disciplineId)) {
            throw AskProblems.disciplineForbidden();
        }
        List<Notice> notices = new ArrayList<>();
        QueryDsl clipped = dsl.withPeriod(clip(dsl.period(), semester, notices));
        QueryExecutor.Outcome outcome = executor.execute(clipped, group, semester.id(),
                discipline -> scope.reads(group.id(), discipline));
        notices.addAll(outcome.notices());
        log.info("NL query run: metric {}, groupBy {}, rows {} of {}", dsl.metric(), dsl.groupBy(),
                outcome.rows().size(), outcome.total());
        return new ResultDto(clipped, QueryLabels.interpretation(clipped, new QueryLabels.Names(group.code(),
                outcome.discipline() == null ? null : outcome.discipline().name(),
                outcome.student() == null ? null : outcome.student().lastName() + " " + outcome.student().firstName())),
                outcome.columns(), outcome.rows(), outcome.total(), outcome.truncated(), notices);
    }

    /** The LLM's reading of the question (masked filters; the clarification with names put back). */
    private record AiHint(Source source, JsonNode filters, String intent, String clarification,
                          Map<String, UUID> pseudonyms, Map<String, GroupInfo> groups,
                          List<DisciplineRef> disciplines) {
    }

    /**
     * Asks {@code NL_QUERY} when it is on, the caller has calls left this hour and the roster to mask against is
     * known and small; otherwise (and on any AI failure) adds a notice and lets the rules answer alone.
     */
    private Optional<AiHint> askAi(String question, LocalDate today, SemesterInfo semester, AskScope scope,
                                   GroupInfo group, Set<UUID> rosterGroups, List<Notice> notices, CurrentUser user) {
        if (assist.mode(AssistPurpose.NL_QUERY) == AssistMode.OFF) {
            notices.add(new Notice(AssistException.AI_DISABLED,
                    "ШІ для питань вимкнено: питання розібрано правилами."));
            return Optional.empty();
        }
        if (rosterGroups.isEmpty() || rosterGroups.size() > properties.llmGroupsMax()) {
            // без відомого списку студентів текст нема проти чого маскувати — ШІ його не отримує
            notices.add(new Notice(AI_SKIPPED, "Назвіть групу, щоб ШІ міг допомогти з питанням."));
            return Optional.empty();
        }
        OptionalLong wait = limiter.acquire(user.id());
        if (wait.isPresent()) {
            notices.add(new Notice(AskProblems.RATE_LIMITED,
                    "Забагато запитів до ШІ за останню годину: питання розібрано правилами."));
            return Optional.empty();
        }
        Map<String, GroupInfo> groups = new LinkedHashMap<>();
        if (group != null) {
            groups.put(group.code(), group);
        } else {
            catalog.groups(rosterGroups).values().stream().sorted(Comparator.comparing(GroupInfo::code))
                    .forEach(info -> groups.put(info.code(), info));
        }
        List<DisciplineRef> disciplines = group == null ? List.of()
                : readableDisciplines(group.id(), semester, scope);
        ObjectNode input = json.createObjectNode();
        input.put("question", question);
        input.put("today", today.toString());
        groups.keySet().forEach(input.putArray("groups")::add);
        var names = input.putArray("disciplines");
        disciplines.forEach(discipline -> names.add(discipline.name()));
        try {
            AssistAnswer answer = assist.ask(AssistRequest.of(AssistPurpose.NL_QUERY,
                    MaskingScope.groups(rosterGroups, semester.startsOn(), semester.endsOn()), input));
            JsonNode masked = answer.maskedOutput();
            JsonNode clarification = answer.output().path("clarification");
            return Optional.of(new AiHint(answer.source() == AssistMode.LIVE ? Source.LIVE : Source.DEMO,
                    masked.path("filters"), masked.path("intent").asString(""),
                    clarification.isString() && !clarification.asString().isBlank() ? clarification.asString() : null,
                    answer.pseudonyms(), groups, disciplines));
        } catch (AssistException failed) {
            String detail = failed.getBody().getDetail();
            notices.add(new Notice(failed.code(), (detail == null ? "ШІ не допоміг." : detail)
                    + " Питання розібрано правилами."));
            return Optional.empty();
        }
    }

    /** Fills what the rules left empty from the LLM's answer; what the rules found always stays. */
    private void merge(Resolved r, AiHint ai, RuleGrammar.Parsed parsed, ScopeRoster roster) {
        if (r.metric == null && r.topic == null && !parsed.metricConflict()) {
            switch (ai.intent()) {
                case "GRADES" -> r.metric = QueryMetric.AVERAGE_GRADE;
                case "ABSENCES" -> r.metric = QueryMetric.ABSENCE_HOURS;
                case "DEBTS" -> r.topic = RuleGrammar.Topic.DEBTS;
                case "RATING" -> r.topic = RuleGrammar.Topic.RATING;
                case "SCHEDULE" -> r.topic = RuleGrammar.Topic.SCHEDULE;
                default -> {
                    // UNKNOWN: лишаємо уточнення від ШІ
                }
            }
        }
        JsonNode filters = ai.filters();
        if (r.student == null && filters.path("student").isString()) {
            UUID studentId = ai.pseudonyms().get(filters.path("student").asString());
            if (studentId != null) {
                r.student = roster.entries().stream().filter(entry -> entry.studentId().equals(studentId))
                        .findFirst().orElse(null);
            }
        }
        if (r.group == null && filters.path("groupCode").isString()) {
            String code = GroupCodes.canonical(filters.path("groupCode").asString())
                    .orElse(filters.path("groupCode").asString());
            r.group = ai.groups().get(code);
        }
        if (r.group == null && r.student != null) {
            UUID groupId = roster.groupOf().get(r.student.studentId());
            r.group = ai.groups().values().stream().filter(info -> info.id().equals(groupId)).findFirst()
                    .orElse(null);
        }
        if (r.discipline == null && filters.path("discipline").isString()) {
            String name = filters.path("discipline").asString();
            r.discipline = ai.disciplines().stream().filter(discipline -> discipline.name().equals(name))
                    .findFirst().orElse(null);
        }
        if (r.period == null && filters.path("from").isString() && filters.path("to").isString()) {
            try {
                LocalDate from = LocalDate.parse(filters.path("from").asString());
                LocalDate to = LocalDate.parse(filters.path("to").asString());
                if (!to.isBefore(from)) {
                    r.period = new QueryDsl.Period(from, to);
                }
            } catch (DateTimeParseException invalid) {
                // ШІ повернув не дату — період лишається типовим
            }
        }
        if (r.threshold == null && filters.path("threshold").isNumber()) {
            BigDecimal threshold = filters.path("threshold").decimalValue();
            if (threshold.signum() >= 0 && threshold.compareTo(BigDecimal.valueOf(10_000)) <= 0) {
                r.threshold = threshold.setScale(Math.min(2, Math.max(0, threshold.scale())),
                        java.math.RoundingMode.HALF_UP);
                r.comparator = QueryComparator.GTE;
            }
        }
    }

    /** A teacher with one readable group, or the curator of one group asking about «моя група». */
    private GroupInfo defaultGroup(AskScope scope, boolean myGroup) {
        if (scope.admin()) {
            return null;
        }
        Set<UUID> readable = scope.readableGroups();
        UUID only = readable.size() == 1 ? readable.iterator().next()
                : myGroup && scope.curated().size() == 1 ? scope.curated().iterator().next() : null;
        return only == null ? null : catalog.group(only).orElse(null);
    }

    private static QueryOrder order(RuleGrammar.Parsed parsed, Resolved r) {
        if (parsed.order() != null) {
            return parsed.order();
        }
        boolean average = r.metric == QueryMetric.AVERAGE_GRADE;
        if (parsed.best()) {
            return average ? QueryOrder.DESC : QueryOrder.ASC;
        }
        if (parsed.worst()) {
            return average ? QueryOrder.ASC : QueryOrder.DESC;
        }
        return r.comparator != null && r.comparator.upperBound() ? QueryOrder.ASC : QueryOrder.DESC;
    }

    private static String clarification(QueryDsl dsl, Resolved r, RuleGrammar.Parsed parsed, String aiClarification,
                                        AskScope scope) {
        if (r.metric == null && r.topic != null) {
            return switch (r.topic) {
                case DEBTS -> "Питання про академборги тут поки не підтримуються: тут можна питати про пропуски "
                        + "й оцінки.";
                case RATING -> "Рейтинг дивіться на сторінці рейтингу: тут можна питати про пропуски й оцінки.";
                case SCHEDULE -> "Розклад дивіться на сторінці розкладу: тут можна питати про пропуски й оцінки.";
            };
        }
        if (parsed.metricConflict() && r.metric == null) {
            return "Спитайте окремо про пропуски й про оцінки.";
        }
        if (dsl.metric() == null) {
            return aiClarification != null ? aiClarification
                    : "Не вдалося зрозуміти, що порахувати. Спитайте, наприклад: «хто має більше 20 год пропусків "
                    + "у 4КІ1 за жовтень» або «середній бал 4КІ1 з БД».";
        }
        if (r.student == null && parsed.nameAmbiguous()) {
            return "Таке імʼя мають кілька студентів: додайте прізвище.";
        }
        if (r.student == null && parsed.outsider()) {
            return "Цієї людини немає серед студентів ваших груп: перевірте прізвище або назвіть групу.";
        }
        if (dsl.scope().groupId() == null) {
            if (!scope.admin() && scope.readableGroups().isEmpty()) {
                return "У цьому семестрі у вас немає груп, про які можна питати.";
            }
            return aiClarification != null ? aiClarification : "Назвіть групу, наприклад «4КІ1».";
        }
        return null;
    }

    /** The disciplines of the group's gradebooks in the semester that the caller reads, by name. */
    private List<DisciplineRef> readableDisciplines(UUID groupId, SemesterInfo semester, AskScope scope) {
        List<UUID> ids = journal.gradebooksOfGroup(groupId, semester.id()).stream().map(GradebookRef::disciplineId)
                .filter(id -> scope.reads(groupId, id)).distinct().toList();
        if (ids.isEmpty()) {
            return List.of();
        }
        return catalog.disciplineRefs(ids).values().stream()
                .sorted(Comparator.comparing(DisciplineRef::name, UkrainianOrder.NATURAL)).toList();
    }

    private Options options(AskScope scope, List<DisciplineRef> disciplines) {
        Collection<GroupInfo> groups = scope.admin() ? catalog.activeGroups()
                : scope.readableGroups().isEmpty() ? List.of() : catalog.groups(scope.readableGroups()).values();
        return new Options(groups.stream().sorted(Comparator.comparing(GroupInfo::code, UkrainianOrder.NATURAL))
                .map(info -> new GroupOption(info.id(), info.code())).toList(),
                disciplines.stream().map(ref -> new DisciplineOption(ref.id(), ref.shortName(), ref.name())).toList());
    }

    /** The semester that holds the period's end, otherwise its start. */
    private Optional<SemesterInfo> semesterOf(QueryDsl.Period period) {
        return calendar.semesterOn(period.to()).or(() -> calendar.semesterOn(period.from()));
    }

    /** The period inside the semester; a notice when it had to be cut. */
    private static QueryDsl.Period clip(QueryDsl.Period period, SemesterInfo semester, List<Notice> notices) {
        LocalDate from = period.from().isBefore(semester.startsOn()) ? semester.startsOn() : period.from();
        LocalDate to = period.to().isAfter(semester.endsOn()) ? semester.endsOn() : period.to();
        if (to.isBefore(from)) {
            from = semester.startsOn();
            to = semester.endsOn();
        }
        if (!from.equals(period.from()) || !to.equals(period.to())) {
            notices.add(new Notice(PERIOD_CLIPPED, "Період обмежено семестром: " + QueryLabels.period(from, to) + "."));
        }
        return new QueryDsl.Period(from, to);
    }

    private static LocalDate clampedToday(LocalDate today, SemesterInfo semester) {
        if (today.isAfter(semester.endsOn())) {
            return semester.endsOn();
        }
        return today.isBefore(semester.startsOn()) ? semester.startsOn() : today;
    }

    /** What the question resolves to so far (mutable while the rules and the LLM fill it). */
    private static final class Resolved {
        private QueryMetric metric;
        private RuleGrammar.Topic topic;
        private GroupInfo group;
        private DisciplineRef discipline;
        private RosterEntry student;
        private QueryDsl.Period period;
        private QueryComparator comparator;
        private BigDecimal threshold;
    }
}
