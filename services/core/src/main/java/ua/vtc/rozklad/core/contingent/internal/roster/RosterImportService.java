package ua.vtc.rozklad.core.contingent.internal.roster;

import java.time.Clock;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.contingent.internal.StudentBulkService;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkResult;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkRowDto;
import ua.vtc.rozklad.core.contingent.internal.StudentTsv;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.AiDto;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.AiFailureDto;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.AiMode;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ApplyRequest;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ColumnDto;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ColumnOverride;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.GroupBulk;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ImportPreview;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.IssueDto;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.MappingDto;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.MappingSource;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.PreviewParams;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * The group-list import (S-10): any Excel/CSV list or pasted rows → the same dry run and save as the Sheets paste
 * ({@link StudentBulkService}), one per group found in the file.
 * <ol>
 *   <li>Read the file ({@link RosterWorkbookReader}) and find the list by rules ({@link LayoutDetector}).</li>
 *   <li>When the rules are not sure and the AI is on, ask {@link RosterLayoutAdvisor} with masked cell shapes
 *       ({@link ShapeMasker}); an answer that does not fit the file, or any AI failure, leaves the rules' layout.
 *       That is the proposal.</li>
 *   <li>Apply the proposal and the admin's role changes to the real file ({@link RosterExtractor}) and dry-run every
 *       group. Every dry run answers with the next {@code version}.</li>
 *   <li>The save needs the version of the last dry run and saves only what that dry run showed: different roles,
 *       group, date or changed students → 409.</li>
 * </ol>
 * The parsed file stays in memory ({@link RosterImportSessions}); no AI call runs inside a database transaction;
 * logs carry counts only.
 */
@Service
public class RosterImportService {

    private static final Logger log = LoggerFactory.getLogger(RosterImportService.class);
    private static final String TSV_HEADER = "ПІБ\tНомер залікової книжки\tE-mail\tФінансування\tПідгрупа";
    private static final int SAMPLES = 3;
    static final double MANUAL = 1.0;

    private final RosterWorkbookReader reader;
    private final StudentBulkService bulk;
    private final StudentRepository students;
    private final CatalogQueries catalog;
    private final ObjectProvider<RosterLayoutAdvisor> advisors;
    private final RosterImportSessions<ImportState> sessions;
    private final TransactionTemplate transactions;

    public RosterImportService(RosterWorkbookReader reader, StudentBulkService bulk, StudentRepository students,
                               CatalogQueries catalog, ObjectProvider<RosterLayoutAdvisor> advisors,
                               PlatformTransactionManager transactionManager, Clock clock) {
        this.reader = reader;
        this.bulk = bulk;
        this.students = students;
        this.catalog = catalog;
        this.advisors = advisors;
        this.sessions = new RosterImportSessions<>(clock);
        this.transactions = new TransactionTemplate(transactionManager);
    }

    /** The server's layout before the admin's changes, with its source and confidence (overall and per column). */
    record Proposal(RosterLayout layout, Map<Integer, Double> columns, MappingSource source, double confidence,
                    List<String> warnings) {

        static Proposal rules(LayoutDetector.Detection detection) {
            return new Proposal(detection.layout(), detection.columns(), MappingSource.RULES, detection.confidence(),
                    detection.warnings());
        }
    }

    /**
     * One import between the preview and the save: the file, the proposal, what the AI said, the version of the
     * last answer and the fingerprint of what that answer showed.
     */
    record ImportState(RosterWorkbook workbook, Proposal proposal, AiOutcome ai, int version, String checked) {

        ImportState next(Proposal proposal, AiOutcome ai, String checked) {
            return new ImportState(workbook, proposal, ai, version + 1, checked);
        }
    }

    /** What the AI said: {@code layout} is set only when the answer fit the file. */
    record AiOutcome(AiMode mode, boolean asked, AiFailureDto failure, RosterLayout layout, boolean demo,
                     double confidence, List<String> warnings) {

        static AiOutcome notAsked(AiMode mode) {
            return new AiOutcome(mode, false, null, null, false, 0, List.of());
        }

        Proposal proposal() {
            Map<Integer, Double> columns = new HashMap<>();
            layout.columns().keySet().forEach(index -> columns.put(index, confidence));
            return new Proposal(layout, columns, demo ? MappingSource.DEMO : MappingSource.AI, confidence, warnings);
        }
    }

    /** The layout and the parameters one check runs with. */
    record Effective(RosterLayout layout, Map<Integer, Double> columns, GroupInfo chosen, PreviewParams params) {
    }

    /** The dry runs (or saves) of one check. */
    private record Evaluation(List<GroupBulk> runs, List<IssueDto> issues, List<String> warnings, String fingerprint,
                              boolean canApply, List<RosterExtractor.Section> sections) {
    }

    // --- preview ---------------------------------------------------------------------------------------------

    /**
     * Reads the file ({@code file}) or the pasted rows ({@code text}; one of the two), proposes a layout and
     * dry-runs it.
     */
    public ImportPreview preview(byte[] file, String text, PreviewParams params, UUID owner) {
        FieldErrors errors = new FieldErrors();
        boolean hasFile = file != null && file.length > 0;
        if (!hasFile && (text == null || text.isBlank())) {
            errors.add("file", "Додайте файл або вставте рядки з таблиці.");
        }
        GroupInfo chosen = validParams(params, errors, "");
        errors.throwIfAny();
        RosterWorkbook workbook = hasFile ? reader.read(file) : reader.readText(text);
        GroupCodes codes = codes();
        LayoutDetector.Detection rules = LayoutDetector.detect(workbook, codes);
        AiOutcome ai = rules.confident() ? AiOutcome.notAsked(aiMode())
                : ask(workbook, codes, chosen, params.enrolledOn());
        Proposal proposal = ai.layout() != null ? ai.proposal() : Proposal.rules(rules);
        Effective effective = new Effective(proposal.layout(), proposal.columns(), chosen, params);
        Evaluation evaluation = evaluate(workbook, effective, codes);
        ImportState state = new ImportState(workbook, proposal, ai, 1, evaluation.fingerprint());
        UUID id = sessions.put(owner, state);
        ImportPreview preview = response(id, state, effective, evaluation, true);
        log.info("Roster import {}: format {}, {} sheet(s), layout {} ({}), AI {} asked {}, {} group(s), can apply {}",
                id, workbook.format(), workbook.sheets().size(), proposal.source(), proposal.confidence(), ai.mode(),
                ai.asked(), preview.bulk().size(), preview.canApply());
        return preview;
    }

    // --- apply -----------------------------------------------------------------------------------------------

    /**
     * {@code dryRun}: checks the import with the admin's changes (and asks the AI again with {@code askAi}) and
     * answers with the next version. Otherwise saves exactly what the last check showed.
     *
     * @throws RosterImportException 404 expired, 409 a newer check or changed data, 422 contradicting roles or an
     *                               import with errors
     */
    public ImportPreview apply(ApplyRequest request, boolean dryRun, UUID owner) {
        ImportState state = sessions.get(request.suggestionId(), owner).orElseThrow(RosterImportException::expired);
        if (request.version() != state.version()) {
            throw RosterImportException.newerCheck();
        }
        GroupCodes codes = codes();
        FieldErrors errors = new FieldErrors();
        PreviewParams params = new PreviewParams(request.groupId(), request.enrolledOn(), request.semesterId(),
                blankToNull(request.orderRef()));
        GroupInfo chosen = validParams(params, errors, "");
        errors.throwIfAny();
        if (dryRun && request.askAi()) {
            AiOutcome ai = ask(state.workbook(), codes, chosen, params.enrolledOn());
            state = new ImportState(state.workbook(), ai.layout() != null ? ai.proposal() : state.proposal(), ai,
                    state.version(), state.checked());
        }
        Effective effective = effective(state, request, chosen, params, codes);
        return dryRun ? check(request, owner, state, effective, codes) : save(request, owner, state, effective, codes);
    }

    private ImportPreview check(ApplyRequest request, UUID owner, ImportState state, Effective effective,
                                GroupCodes codes) {
        Evaluation evaluation = evaluate(state.workbook(), effective, codes);
        ImportState checked = state;
        ImportState next = sessions.update(request.suggestionId(), owner, current -> {
            if (current.version() != request.version()) {
                // інша вкладка встигла перевірити першою
                throw RosterImportException.newerCheck();
            }
            return checked.next(checked.proposal(), checked.ai(), evaluation.fingerprint());
        }).orElseThrow(RosterImportException::expired);
        return response(request.suggestionId(), next, effective, evaluation, true);
    }

    private ImportPreview save(ApplyRequest request, UUID owner, ImportState state, Effective effective,
                               GroupCodes codes) {
        Evaluation saved = transactions.execute(status -> {
            Evaluation evaluation = evaluate(state.workbook(), effective, codes);
            if (!evaluation.fingerprint().equals(state.checked())) {
                throw RosterImportException.changed();
            }
            if (!evaluation.canApply()) {
                throw RosterImportException.invalid("У списку є помилки. Нічого не збережено.",
                        Map.of("issues", evaluation.issues().size()));
            }
            List<GroupBulk> runs = new ArrayList<>();
            for (RosterExtractor.Section section : evaluation.sections()) {
                try {
                    BulkResult result = remap(bulk.apply(bulkRequest(effective.params(), section)), section);
                    runs.add(new GroupBulk(section.label(), section.group().ref(), section.students().size(),
                            result, null));
                } catch (BusinessRuleException | FieldValidationException refused) {
                    throw RosterImportException.invalid("Група %s: %s".formatted(section.label(),
                            refused.getMessage()), Map.of("group", section.label()));
                }
            }
            return new Evaluation(runs, evaluation.issues(), evaluation.warnings(), evaluation.fingerprint(), true,
                    evaluation.sections());
        });
        sessions.remove(request.suggestionId(), owner);
        log.info("Roster import {} saved: {} group(s), created {}, updated {}, unchanged {}", request.suggestionId(),
                saved.runs().size(), sum(saved.runs(), BulkResult::created), sum(saved.runs(), BulkResult::updated),
                sum(saved.runs(), BulkResult::unchanged));
        return response(request.suggestionId(), state, effective, saved, false);
    }

    // --- AI --------------------------------------------------------------------------------------------------

    private AiMode aiMode() {
        RosterLayoutAdvisor advisor = advisors.getIfAvailable();
        return advisor == null ? AiMode.OFF : AiMode.valueOf(advisor.mode().name());
    }

    private AiOutcome ask(RosterWorkbook workbook, GroupCodes codes, GroupInfo chosen, LocalDate on) {
        RosterLayoutAdvisor advisor = advisors.getIfAvailable();
        if (advisor == null) {
            return AiOutcome.notAsked(AiMode.OFF);
        }
        AiMode mode = AiMode.valueOf(advisor.mode().name());
        if (mode == AiMode.OFF) {
            return AiOutcome.notAsked(mode);
        }
        Set<UUID> groupIds = new LinkedHashSet<>();
        if (chosen != null) {
            groupIds.add(chosen.id());
        }
        groupIds.addAll(mentionedGroups(workbook, codes));
        Set<String> roster = new HashSet<>();
        for (UUID groupId : groupIds) {
            for (Student student : students.findAllInGroupOn(groupId, on)) {
                roster.addAll(RosterText.tokens(student.ref().fullName()));
            }
        }
        ShapeMasker.Masked masked = new ShapeMasker(codes, roster).mask(workbook);
        RosterLayoutAdvisor.Advice advice;
        try {
            advice = advisor.advise(new RosterLayoutAdvisor.Request(masked.sheets(), groupIds, on));
        } catch (RosterLayoutAdvisor.AdviceFailedException failed) {
            log.info("Roster layout advice failed: {} (retryable {})", failed.code(), failed.retryable());
            return new AiOutcome(mode, true, new AiFailureDto(failed.code(), failed.getMessage(), failed.retryable()),
                    null, false, 0, List.of());
        }
        AiMode source = advice.demo() ? AiMode.DEMO : mode;
        RosterLayout layout = layout(advice, masked, workbook);
        if (layout == null) {
            log.info("Roster layout advice does not fit the file; rules used");
            return new AiOutcome(source, true, new AiFailureDto("AI_LAYOUT_UNUSABLE",
                    "Відповідь ШІ не підходить до цього файлу, тому структуру визначено за правилами.", true), null,
                    advice.demo(), 0, List.of());
        }
        return new AiOutcome(source, true, null, layout, advice.demo(), clamp(advice.confidence()),
                advice.warnings());
    }

    /** The advice as a layout of the real file, or {@code null} when it does not fit or finds no student. */
    static RosterLayout layout(RosterLayoutAdvisor.Advice advice, ShapeMasker.Masked masked, RosterWorkbook workbook) {
        int sheetIndex = masked.index(advice.sheet());
        if (sheetIndex < 0) {
            return null;
        }
        RosterWorkbook.Sheet sheet = workbook.sheets().get(sheetIndex);
        int shown = Math.min(sheet.rows().size(), ShapeMasker.MAX_ROWS);
        Integer last = advice.lastDataRow();
        if (last != null && last >= shown && sheet.rows().size() > shown) {
            // ШІ бачило лише перші рядки: список триває далі
            last = null;
        }
        Map<Integer, ColumnRole> columns = new HashMap<>();
        for (RosterLayoutAdvisor.Column column : advice.columns()) {
            if (columns.put(column.index(), ColumnRole.of(column.role())) != null) {
                return null;
            }
        }
        boolean full = columns.containsValue(ColumnRole.FULL_NAME);
        NameOrder order = full && advice.nameOrder() == NameOrder.UNKNOWN ? NameOrder.LAST_FIRST_MIDDLE
                : full ? advice.nameOrder() : NameOrder.UNKNOWN;
        RosterLayout layout = new RosterLayout(sheetIndex, advice.headerRow(), advice.firstDataRow(), last, columns,
                order);
        if (!layout.hasName() || !layout.problems(workbook).isEmpty()) {
            return null;
        }
        int end = last == null ? sheet.rows().size() : last;
        for (int r = layout.firstDataRow(); r <= end; r++) {
            if (RosterExtractor.isStudentRow(sheet, r, layout)) {
                return layout;
            }
        }
        return null;
    }

    private static Set<UUID> mentionedGroups(RosterWorkbook workbook, GroupCodes codes) {
        Set<UUID> ids = new LinkedHashSet<>();
        for (RosterWorkbook.Sheet sheet : workbook.sheets()) {
            for (List<String> row : sheet.rows()) {
                for (String cell : row) {
                    if (!cell.isEmpty() && RosterText.hasDigit(cell)) {
                        codes.mentioned(cell).ifPresent(group -> ids.add(group.id()));
                    }
                }
            }
        }
        return ids;
    }

    // --- the admin's changes ---------------------------------------------------------------------------------

    private GroupInfo validParams(PreviewParams params, FieldErrors errors, String prefix) {
        if (params.enrolledOn() == null) {
            errors.add(prefix + "enrolledOn", "Вкажіть дату зарахування.");
        }
        if (params.orderRef() != null && params.orderRef().length() > 100) {
            errors.add(prefix + "orderRef", "Номер наказу — до 100 символів.");
        }
        if (params.groupId() == null) {
            return null;
        }
        Optional<GroupInfo> group = catalog.group(params.groupId());
        if (group.isEmpty()) {
            errors.add(prefix + "groupId", "Групу не знайдено.");
        }
        return group.orElse(null);
    }

    /** The proposal with the admin's changes; contradicting roles or rows → 422, an unknown column → 400. */
    private Effective effective(ImportState state, ApplyRequest request, GroupInfo chosen, PreviewParams params,
                                GroupCodes codes) {
        RosterWorkbook workbook = state.workbook();
        Proposal base = state.proposal();
        if (request.sheet() != null && workbook.format().hasSheets()
                && !request.sheet().equals(workbook.sheets().get(base.layout().sheet()).name())) {
            int index = sheetIndex(workbook, request.sheet());
            if (index < 0) {
                throw FieldValidationException.of("sheet", "У файлі немає такого аркуша.");
            }
            base = Proposal.rules(LayoutDetector.analyze(workbook, index, codes));
        }
        RosterLayout layout = base.layout();
        Integer header = request.headerRow() == null ? layout.headerRow()
                : request.headerRow() == 0 ? null : request.headerRow();
        int first = request.firstDataRow() == null ? layout.firstDataRow() : request.firstDataRow();
        Integer last = request.lastDataRow() == null ? layout.lastDataRow()
                : request.lastDataRow() == 0 ? null : request.lastDataRow();
        int width = workbook.sheets().get(layout.sheet()).width();
        Map<Integer, ColumnRole> columns = new HashMap<>(layout.columns());
        Map<Integer, Double> confidence = new HashMap<>(base.columns());
        FieldErrors errors = new FieldErrors();
        Set<Integer> seen = new HashSet<>();
        for (int i = 0; i < request.overrides().size(); i++) {
            ColumnOverride override = request.overrides().get(i);
            if (override.index() >= width) {
                errors.add("overrides[%d].index".formatted(i), "Такого стовпця в таблиці немає.");
            } else if (!seen.add(override.index())) {
                errors.add("overrides[%d].index".formatted(i), "Цей стовпець указано двічі.");
            } else {
                columns.put(override.index(), override.role());
                confidence.put(override.index(), MANUAL);
            }
        }
        errors.throwIfAny();
        boolean full = columns.containsValue(ColumnRole.FULL_NAME);
        NameOrder order = request.nameOrder() == null ? layout.nameOrder() : request.nameOrder();
        if (full && order == NameOrder.UNKNOWN) {
            order = NameOrder.LAST_FIRST_MIDDLE;
        } else if (!full) {
            order = NameOrder.UNKNOWN;
        }
        RosterLayout changed = new RosterLayout(layout.sheet(), header, first, last, columns, order);
        Map<String, String> problems = changed.problems(workbook);
        if (!problems.isEmpty()) {
            Map<String, String> fields = new java.util.LinkedHashMap<>();
            problems.forEach((field, message) -> fields.put("columns".equals(field) ? "overrides" : field, message));
            throw RosterImportException.layout(fields);
        }
        return new Effective(changed, confidence, chosen, params);
    }

    private static int sheetIndex(RosterWorkbook workbook, String name) {
        for (int i = 0; i < workbook.sheets().size(); i++) {
            if (workbook.sheets().get(i).name().equals(name)) {
                return i;
            }
        }
        return -1;
    }

    // --- evaluation ------------------------------------------------------------------------------------------

    private Evaluation evaluate(RosterWorkbook workbook, Effective effective, GroupCodes codes) {
        RosterLayout layout = effective.layout();
        PreviewParams params = effective.params();
        if (!layout.hasName()) {
            return new Evaluation(List.of(), List.of(), notStored(workbook, layout),
                    fingerprint(effective, List.of(), Set.of()), false, List.of());
        }
        RosterExtractor.Extraction extraction = RosterExtractor.extract(workbook, layout, codes, effective.chosen());
        List<IssueDto> issues = new ArrayList<>(extraction.issues().stream()
                .map(issue -> new IssueDto(issue.row(), issue.message(), issue.blocking())).toList());
        issues.addAll(crossGroupDuplicates(extraction.sections()));
        issues.sort((a, b) -> Integer.compare(a.row(), b.row()));
        List<String> warnings = new ArrayList<>();
        GroupInfo chosen = effective.chosen();
        if (chosen != null && !extraction.sections().isEmpty() && extraction.sections().stream()
                .noneMatch(section -> section.group() != null && section.group().id().equals(chosen.id()))) {
            warnings.add("У файлі вказано групи %s, а обрано %s: студентів буде додано в групи з файлу."
                    .formatted(extraction.sections().stream().map(RosterExtractor.Section::label)
                            .collect(Collectors.joining(", ")), chosen.code()));
        }
        skippedRows(issues).ifPresent(warnings::add);
        issues.stream().filter(IssueDto::blocking).map(IssueDto::message).forEach(warnings::add);
        warnings.addAll(notStored(workbook, layout));
        if (extraction.sections().isEmpty() && issues.isEmpty()) {
            warnings.add("Не знайдено жодного студента: перевірте ролі стовпців і номери рядків.");
        }
        List<GroupBulk> runs = new ArrayList<>();
        Set<UUID> matched = new TreeSet<>();
        boolean clean = true;
        for (RosterExtractor.Section section : extraction.sections()) {
            int rows = section.students().size();
            if (section.group() == null) {
                runs.add(new GroupBulk(section.label(), null, rows, null, section.code() == null
                        ? "Оберіть групу: у файлі немає стовпця з кодом групи."
                        : "Групи «%s» немає в довіднику. Виправте код у файлі або додайте групу."
                        .formatted(section.code())));
                clean = false;
                continue;
            }
            if (rows > StudentTsv.MAX_ROWS) {
                runs.add(new GroupBulk(section.label(), section.group().ref(), rows, null,
                        "У групі %s понад %d студентів: розділіть список.".formatted(section.label(),
                                StudentTsv.MAX_ROWS)));
                clean = false;
                continue;
            }
            try {
                BulkResult result = remap(bulk.preview(bulkRequest(params, section)), section);
                result.rows().stream().map(BulkRowDto::studentId).filter(Objects::nonNull).forEach(matched::add);
                runs.add(new GroupBulk(section.label(), section.group().ref(), rows, result, null));
                clean &= result.canApply();
            } catch (FieldValidationException refused) {
                runs.add(new GroupBulk(section.label(), section.group().ref(), rows, null, refused.getErrors()
                        .stream().map(error -> error.message()).distinct().collect(Collectors.joining(" "))));
                clean = false;
            }
        }
        boolean canApply = clean && !runs.isEmpty() && issues.stream().noneMatch(IssueDto::blocking);
        List<RosterExtractor.Section> known = extraction.sections().stream()
                .filter(section -> section.group() != null).toList();
        return new Evaluation(runs, List.copyOf(issues), warnings, fingerprint(effective, known, matched), canApply,
                known);
    }

    /** «Рядки 20, 22–23 пропущено: у них немає ПІБ студента.» */
    static Optional<String> skippedRows(List<IssueDto> issues) {
        List<Integer> rows = issues.stream().filter(issue -> !issue.blocking()).map(IssueDto::row).sorted().toList();
        if (rows.isEmpty()) {
            return Optional.empty();
        }
        List<String> ranges = new ArrayList<>();
        int start = rows.getFirst();
        int previous = start;
        for (int i = 1; i <= rows.size(); i++) {
            Integer row = i < rows.size() ? rows.get(i) : null;
            if (row != null && row == previous + 1) {
                previous = row;
                continue;
            }
            ranges.add(start == previous ? Integer.toString(start) : start + "–" + previous);
            if (row != null) {
                start = row;
                previous = row;
            }
        }
        return Optional.of(rows.size() == 1
                ? "Рядок %s пропущено: у ньому немає ПІБ студента.".formatted(ranges.getFirst())
                : "Рядки %s пропущено: у них немає ПІБ студента.".formatted(String.join(", ", ranges)));
    }

    /** Recognised columns the import does not keep (phone, birth date). */
    private static List<String> notStored(RosterWorkbook workbook, RosterLayout layout) {
        RosterWorkbook.Sheet sheet = workbook.sheets().get(layout.sheet());
        List<String> names = new ArrayList<>();
        layout.columns().forEach((index, role) -> {
            if (role == ColumnRole.PHONE || role == ColumnRole.BIRTH_DATE) {
                String header = layout.headerRow() == null ? "" : sheet.cell(layout.headerRow(), index);
                names.add(header.isEmpty() ? "стовпець " + (index + 1) : header.replaceAll("\\.$", ""));
            }
        });
        return names.isEmpty() ? List.of() : List.of("Не зберігаються: " + String.join(", ", names) + ".");
    }

    /** The same record book or e-mail in two groups of one file: saving would move the student twice. */
    private static List<IssueDto> crossGroupDuplicates(List<RosterExtractor.Section> sections) {
        List<IssueDto> issues = new ArrayList<>();
        Map<String, String> owners = new HashMap<>();
        for (RosterExtractor.Section section : sections) {
            for (RosterExtractor.Student student : section.students()) {
                for (String key : new String[] {student.recordBook(), student.email()}) {
                    if (key == null) {
                        continue;
                    }
                    String first = owners.putIfAbsent(key.toLowerCase(Locale.ROOT), section.label());
                    if (first != null && !first.equals(section.label())) {
                        issues.add(new IssueDto(student.row(), ("Рядок %d: цей студент (за номером залікової чи "
                                + "e-mail) уже є в іншій групі цього файлу.").formatted(student.row()), true));
                    }
                }
            }
        }
        return issues;
    }

    private static BulkRequest bulkRequest(PreviewParams params, RosterExtractor.Section section) {
        StringBuilder tsv = new StringBuilder(TSV_HEADER);
        for (RosterExtractor.Student student : section.students()) {
            String name = student.middleName() == null ? student.lastName() + " " + student.firstName()
                    : student.lastName() + " " + student.firstName() + " " + student.middleName();
            tsv.append('\n').append(tsvCell(name)).append('\t').append(tsvCell(student.recordBook())).append('\t')
                    .append(tsvCell(student.email())).append('\t').append(tsvCell(student.funding())).append('\t')
                    .append(tsvCell(student.subgroup()));
        }
        return new BulkRequest(section.group().id(), params.enrolledOn(), params.semesterId(), params.orderRef(),
                tsv.toString());
    }

    private static String tsvCell(String value) {
        // лапки на початку клітинки StudentTsv зняв би як CSV-лапки
        return value == null ? "" : value.replaceAll("[\\t\\r\\n]", " ").replace('"', '\'');
    }

    /** The paste's line numbers (header = line 1) → the file's row numbers. */
    private static BulkResult remap(BulkResult result, RosterExtractor.Section section) {
        List<BulkRowDto> rows = result.rows().stream().map(row -> {
            int index = row.line() - 2;
            int fileRow = index >= 0 && index < section.students().size() ? section.students().get(index).row()
                    : row.line();
            return new BulkRowDto(fileRow, row.action(), row.studentId(), row.lastName(), row.firstName(),
                    row.middleName(), row.recordBookNo(), row.email(), row.funding(), row.subgroup(), row.changes(),
                    row.errors());
        }).toList();
        return new BulkResult(result.dryRun(), result.canApply(), result.group(), result.enrolledOn(),
                result.created(), result.updated(), result.unchanged(), result.errors(), rows);
    }

    /**
     * What a check would save: the layout, the parameters and the state of the target groups (their students on
     * the date and the matched students, with entity versions). Any change gives another fingerprint.
     */
    private String fingerprint(Effective effective, List<RosterExtractor.Section> sections, Set<UUID> matched) {
        PreviewParams params = effective.params();
        // номер наказу не змінює перевірки: його можна дописати перед збереженням
        StringBuilder text = new StringBuilder(effective.layout().fingerprint()).append('|')
                .append(id(effective.chosen())).append('|').append(params.enrolledOn()).append('|')
                .append(params.semesterId());
        Map<UUID, Long> versions = new TreeMap<>();
        for (RosterExtractor.Section section : sections) {
            text.append('|').append(section.group().id()).append(':').append(section.students().size());
            for (Student student : students.findAllInGroupOn(section.group().id(), params.enrolledOn())) {
                versions.put(student.getId(), student.getVersion());
            }
        }
        Set<UUID> missing = new HashSet<>(matched);
        missing.removeAll(versions.keySet());
        if (!missing.isEmpty()) {
            students.findAllById(missing).forEach(student -> versions.put(student.getId(), student.getVersion()));
        }
        versions.forEach((id, version) -> text.append('|').append(id).append(':').append(version));
        return RosterLayout.sha256(text.toString());
    }

    // --- response --------------------------------------------------------------------------------------------

    private ImportPreview response(UUID id, ImportState state, Effective effective, Evaluation evaluation,
                                   boolean dryRun) {
        RosterLayout layout = effective.layout();
        List<String> warnings = new ArrayList<>(state.proposal().warnings());
        warnings.addAll(evaluation.warnings());
        AiOutcome ai = state.ai();
        List<ColumnRole> missing = layout.missingRoles();
        return new ImportPreview(id, state.version(), dryRun, mapping(state.workbook(), effective),
                state.proposal().source(), state.proposal().confidence(), missing,
                List.copyOf(new LinkedHashSet<>(warnings)), evaluation.runs(),
                evaluation.canApply() && missing.isEmpty(), state.workbook().format(),
                new AiDto(ai.mode(), ai.asked(), ai.failure()), evaluation.issues());
    }

    private static MappingDto mapping(RosterWorkbook workbook, Effective effective) {
        RosterLayout layout = effective.layout();
        RosterWorkbook.Sheet sheet = workbook.sheets().get(layout.sheet());
        int end = layout.lastDataRow() == null ? sheet.rows().size() : layout.lastDataRow();
        List<ColumnDto> columns = new ArrayList<>();
        for (int c = 0; c < sheet.width(); c++) {
            List<String> samples = new ArrayList<>();
            for (int r = layout.firstDataRow(); r <= end && samples.size() < SAMPLES; r++) {
                String cell = sheet.cell(r, c);
                if (!cell.isEmpty() && (!layout.hasName() || RosterExtractor.isStudentRow(sheet, r, layout))) {
                    samples.add(cell);
                }
            }
            String header = layout.headerRow() == null ? "" : sheet.cell(layout.headerRow(), c);
            ColumnRole role = layout.columns().getOrDefault(c, ColumnRole.IGNORE);
            double confidence = effective.columns().getOrDefault(c, role == ColumnRole.IGNORE ? 0.0 : MANUAL);
            columns.add(new ColumnDto(c, header.isEmpty() ? null : header, List.copyOf(samples), role,
                    Math.round(confidence * 100) / 100.0));
        }
        boolean named = workbook.format().hasSheets();
        return new MappingDto(named ? sheet.name() : null,
                named ? workbook.sheets().stream().map(RosterWorkbook.Sheet::name).toList() : List.of(),
                layout.headerRow(), layout.firstDataRow(), end, layout.nameOrder(), columns);
    }

    // --- helpers ---------------------------------------------------------------------------------------------

    private GroupCodes codes() {
        return new GroupCodes(catalog.activeGroups());
    }

    private static UUID id(GroupInfo group) {
        return group == null ? null : group.id();
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }

    private static double clamp(double confidence) {
        return Double.isNaN(confidence) ? 0 : Math.max(0, Math.min(1, confidence));
    }

    private static int sum(List<GroupBulk> runs, java.util.function.ToIntFunction<BulkResult> count) {
        return runs.stream().map(GroupBulk::result).filter(Objects::nonNull).mapToInt(count).sum();
    }

    /** For tests: how many imports are kept. */
    int kept() {
        return sessions.size();
    }

    Optional<ImportState> state(UUID id, UUID owner) {
        return sessions.get(id, owner);
    }
}
