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
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.DryRunRequest;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.GroupDryRun;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ImportPreview;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ImportResult;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.IssueDto;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.LayoutOverrides;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.MappingDto;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.MappingSource;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.PreviewParams;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.SheetDto;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * The group-list import (S-10): any Excel/CSV list → the same dry run and save as the Sheets paste
 * ({@link StudentBulkService}), one per group found in the file.
 * <ol>
 *   <li>Read the file ({@link RosterWorkbookReader}) and find the list by rules ({@link LayoutDetector}).</li>
 *   <li>When the rules are not sure and the AI is on, ask {@link RosterLayoutAdvisor} with masked cell shapes
 *       ({@link ShapeMasker}); an answer that does not fit the file, or any AI failure, leaves the rules' layout.</li>
 *   <li>Apply the layout to the real file ({@link RosterExtractor}) and dry-run every group.</li>
 *   <li>The admin may correct the layout (dry-run with overrides) and saves with the version of the dry run he saw;
 *       anything changed since → 409.</li>
 * </ol>
 * The parsed file stays in memory ({@link RosterImportSessions}); no AI call runs inside a database transaction;
 * logs carry counts only.
 */
@Service
public class RosterImportService {

    private static final Logger log = LoggerFactory.getLogger(RosterImportService.class);
    private static final String TSV_HEADER = "ПІБ\tНомер залікової книжки\tE-mail\tФінансування\tПідгрупа";
    private static final int SAMPLES = 3;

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

    /** One import between the preview and the apply. */
    record ImportState(RosterWorkbook workbook, PreviewParams params, GroupInfo chosen,
                       LayoutDetector.Detection rules, AiOutcome ai, RosterLayout layout, MappingSource source,
                       double confidence) {

        ImportState with(RosterLayout layout, GroupInfo chosen, MappingSource source, double confidence) {
            return new ImportState(workbook, params, chosen, rules, ai, layout, source, confidence);
        }
    }

    /** What the AI said: {@code layout} is set only when the answer fit the file. */
    record AiOutcome(AiMode mode, boolean asked, AiFailureDto failure, RosterLayout layout, boolean demo,
                     double confidence, List<String> warnings) {

        static AiOutcome notAsked(AiMode mode) {
            return new AiOutcome(mode, false, null, null, false, 0, List.of());
        }
    }

    /** The dry runs of a state. */
    private record Evaluation(List<GroupDryRun> runs, List<IssueDto> issues, List<String> warnings, String version,
                              boolean canApply, List<RosterExtractor.Section> sections) {
    }

    // --- preview ---------------------------------------------------------------------------------------------

    public ImportPreview preview(byte[] file, PreviewParams params, UUID owner) {
        FieldErrors errors = new FieldErrors();
        if (params.enrolledOn() == null) {
            errors.add("enrolledOn", "Вкажіть дату зарахування.");
        }
        if (params.orderRef() != null && params.orderRef().length() > 100) {
            errors.add("orderRef", "Номер наказу — до 100 символів.");
        }
        GroupInfo chosen = null;
        if (params.groupId() != null) {
            chosen = catalog.group(params.groupId()).orElse(null);
            if (chosen == null) {
                errors.add("groupId", "Групу не знайдено.");
            }
        }
        errors.throwIfAny();
        RosterWorkbook workbook = reader.read(file);
        GroupCodes codes = codes();
        LayoutDetector.Detection rules = LayoutDetector.detect(workbook, codes);
        AiOutcome ai = rules.confident() ? AiOutcome.notAsked(aiMode())
                : ask(workbook, codes, chosen, params.enrolledOn());
        ImportState state = ai.layout() != null
                ? new ImportState(workbook, params, chosen, rules, ai, ai.layout(),
                ai.demo() ? MappingSource.DEMO : MappingSource.AI, ai.confidence())
                : new ImportState(workbook, params, chosen, rules, ai, rules.layout(), MappingSource.RULES,
                rules.confidence());
        UUID id = sessions.put(owner, state);
        ImportPreview preview = response(id, state, evaluate(state, codes));
        log.info("Roster import {}: format {}, {} sheet(s), layout {} ({}), AI {} asked {}, {} group(s), can apply {}",
                id, workbook.format(), workbook.sheets().size(), state.source(), state.confidence(), ai.mode(),
                ai.asked(), preview.bulk().size(), preview.canApply());
        return preview;
    }

    // --- dry run ---------------------------------------------------------------------------------------------

    public ImportPreview dryRun(DryRunRequest request, UUID owner) {
        ImportState state = sessions.get(request.suggestionId(), owner).orElseThrow(RosterImportException::notFound);
        GroupCodes codes = codes();
        if (request.askAi()) {
            AiOutcome ai = ask(state.workbook(), codes, state.chosen(), state.params().enrolledOn());
            state = ai.layout() != null
                    ? new ImportState(state.workbook(), state.params(), state.chosen(), state.rules(), ai, ai.layout(),
                    ai.demo() ? MappingSource.DEMO : MappingSource.AI, ai.confidence())
                    : new ImportState(state.workbook(), state.params(), state.chosen(), state.rules(), ai,
                    state.layout(), state.source(), state.confidence());
        }
        ImportState next = withOverrides(state, request.overrides(), codes);
        sessions.update(request.suggestionId(), owner, current -> next);
        return response(request.suggestionId(), next, evaluate(next, codes));
    }

    // --- apply -----------------------------------------------------------------------------------------------

    public ImportResult apply(ApplyRequest request, UUID owner) {
        ImportState state = sessions.get(request.suggestionId(), owner).orElseThrow(RosterImportException::notFound);
        GroupCodes codes = codes();
        ImportState next = withOverrides(state, request.overrides(), codes);
        ImportResult result = transactions.execute(status -> {
            Evaluation evaluation = evaluate(next, codes);
            if (!evaluation.version().equals(request.version())) {
                throw RosterImportException.stale();
            }
            if (!evaluation.canApply()) {
                throw RosterImportException.invalid("У списку є помилки. Виправте їх і перегляньте результат ще раз.",
                        Map.of("issues", evaluation.issues().size()));
            }
            List<GroupDryRun> saved = new ArrayList<>();
            for (RosterExtractor.Section section : evaluation.sections()) {
                try {
                    saved.add(new GroupDryRun(section.group().ref(),
                            remap(bulk.apply(bulkRequest(next, section)), section), null));
                } catch (BusinessRuleException refused) {
                    throw RosterImportException.invalid("Група %s: %s".formatted(section.group().code(),
                            refused.getMessage()), Map.of("group", section.group().code()));
                }
            }
            return new ImportResult(saved, sum(saved, BulkResult::created), sum(saved, BulkResult::updated),
                    sum(saved, BulkResult::unchanged));
        });
        sessions.remove(request.suggestionId(), owner);
        log.info("Roster import {} applied: {} group(s), created {}, updated {}, unchanged {}",
                request.suggestionId(), result.groups().size(), result.created(), result.updated(),
                result.unchanged());
        return result;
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
        if (!layout.problems(workbook).isEmpty()) {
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

    // --- overrides -------------------------------------------------------------------------------------------

    private ImportState withOverrides(ImportState state, LayoutOverrides overrides, GroupCodes codes) {
        if (overrides == null) {
            return state;
        }
        GroupInfo chosen = state.chosen();
        if (overrides.groupId() != null) {
            chosen = catalog.group(overrides.groupId())
                    .orElseThrow(() -> FieldValidationException.of("overrides.groupId", "Групу не знайдено."));
        }
        RosterLayout base = state.layout();
        RosterWorkbook workbook = state.workbook();
        boolean sheetOnly = overrides.sheet() != null && overrides.sheet() != base.sheet()
                && overrides.headerRow() == null && overrides.firstDataRow() == null
                && overrides.lastDataRow() == null && overrides.nameOrder() == null && overrides.columns() == null;
        if (sheetOnly) {
            if (overrides.sheet() >= workbook.sheets().size()) {
                throw RosterImportException.layout(Map.of("sheet", "У файлі немає такого аркуша."));
            }
            LayoutDetector.Detection detection = LayoutDetector.analyze(workbook, overrides.sheet(), codes);
            return state.with(detection.layout(), chosen, MappingSource.MANUAL, detection.confidence());
        }
        int sheet = overrides.sheet() == null ? base.sheet() : overrides.sheet();
        Integer header = overrides.headerRow() == null ? base.headerRow()
                : overrides.headerRow() == 0 ? null : overrides.headerRow();
        int first = overrides.firstDataRow() == null ? base.firstDataRow() : overrides.firstDataRow();
        Integer last = overrides.lastDataRow() == null ? base.lastDataRow()
                : overrides.lastDataRow() == 0 ? null : overrides.lastDataRow();
        Map<Integer, ColumnRole> columns = base.columns();
        if (overrides.columns() != null) {
            columns = new HashMap<>();
            for (ColumnOverride column : overrides.columns()) {
                if (columns.put(column.index(), column.role()) != null) {
                    throw RosterImportException.layout(Map.of("columns",
                            "Стовпець %d указано двічі.".formatted(column.index() + 1)));
                }
            }
        }
        boolean full = columns.containsValue(ColumnRole.FULL_NAME);
        NameOrder order = overrides.nameOrder() == null ? base.nameOrder() : overrides.nameOrder();
        if (full && order == NameOrder.UNKNOWN) {
            order = NameOrder.LAST_FIRST_MIDDLE;
        } else if (!full) {
            order = NameOrder.UNKNOWN;
        }
        RosterLayout layout = new RosterLayout(sheet, header, first, last, columns, order);
        Map<String, String> problems = layout.problems(workbook);
        if (!problems.isEmpty()) {
            throw RosterImportException.layout(problems);
        }
        boolean changed = !layout.equals(base) || !Objects.equals(id(chosen), id(state.chosen()));
        return changed ? state.with(layout, chosen, MappingSource.MANUAL, 1.0) : state;
    }

    // --- evaluation ------------------------------------------------------------------------------------------

    private Evaluation evaluate(ImportState state, GroupCodes codes) {
        RosterLayout layout = state.layout();
        if (!layout.hasName()) {
            return new Evaluation(List.of(), List.of(), List.of(), version(state, List.of(), Set.of()), false,
                    List.of());
        }
        RosterExtractor.Extraction extraction = RosterExtractor.extract(state.workbook(), layout, codes,
                state.chosen());
        List<IssueDto> issues = new ArrayList<>(extraction.issues().stream()
                .map(issue -> new IssueDto(issue.row(), issue.message(), issue.blocking())).toList());
        issues.addAll(crossGroupDuplicates(extraction.sections()));
        issues.sort((a, b) -> Integer.compare(a.row(), b.row()));
        List<String> warnings = new ArrayList<>();
        if (state.chosen() != null && !extraction.sections().isEmpty() && extraction.sections().stream()
                .noneMatch(section -> section.group().id().equals(state.chosen().id()))) {
            warnings.add("У файлі вказано групи %s, а обрано %s: студентів буде додано в групи з файлу."
                    .formatted(extraction.sections().stream().map(section -> section.group().code())
                            .collect(Collectors.joining(", ")), state.chosen().code()));
        }
        if (extraction.sections().isEmpty() && issues.isEmpty()) {
            warnings.add("Не знайдено жодного студента: перевірте ролі стовпців і номери рядків.");
        }
        List<GroupDryRun> runs = new ArrayList<>();
        Set<UUID> matched = new TreeSet<>();
        boolean clean = true;
        for (RosterExtractor.Section section : extraction.sections()) {
            if (section.students().size() > StudentTsv.MAX_ROWS) {
                runs.add(new GroupDryRun(section.group().ref(), null, "У групі %s понад %d студентів: розділіть список."
                        .formatted(section.group().code(), StudentTsv.MAX_ROWS)));
                clean = false;
                continue;
            }
            try {
                BulkResult result = remap(bulk.preview(bulkRequest(state, section)), section);
                result.rows().stream().map(BulkRowDto::studentId).filter(Objects::nonNull).forEach(matched::add);
                runs.add(new GroupDryRun(section.group().ref(), result, null));
                clean &= result.canApply();
            } catch (FieldValidationException refused) {
                runs.add(new GroupDryRun(section.group().ref(), null, refused.getErrors().stream()
                        .map(error -> error.message()).distinct().collect(Collectors.joining(" "))));
                clean = false;
            }
        }
        boolean canApply = clean && !runs.isEmpty() && issues.stream().noneMatch(IssueDto::blocking);
        return new Evaluation(runs, List.copyOf(issues), warnings, version(state, extraction.sections(), matched),
                canApply, extraction.sections());
    }

    /** The same record book or e-mail in two groups of one file: saving would move the student twice. */
    private static List<IssueDto> crossGroupDuplicates(List<RosterExtractor.Section> sections) {
        List<IssueDto> issues = new ArrayList<>();
        Map<String, UUID> owners = new HashMap<>();
        for (RosterExtractor.Section section : sections) {
            for (RosterExtractor.Student student : section.students()) {
                for (String key : new String[] {student.recordBook(), student.email()}) {
                    if (key == null) {
                        continue;
                    }
                    UUID first = owners.putIfAbsent(key.toLowerCase(Locale.ROOT), section.group().id());
                    if (first != null && !first.equals(section.group().id())) {
                        issues.add(new IssueDto(student.row(),
                                "Цей студент (за номером залікової чи e-mail) уже є в іншій групі цього файлу.", true));
                    }
                }
            }
        }
        return issues;
    }

    private static BulkRequest bulkRequest(ImportState state, RosterExtractor.Section section) {
        StringBuilder tsv = new StringBuilder(TSV_HEADER);
        for (RosterExtractor.Student student : section.students()) {
            String name = student.middleName() == null ? student.lastName() + " " + student.firstName()
                    : student.lastName() + " " + student.firstName() + " " + student.middleName();
            tsv.append('\n').append(tsvCell(name)).append('\t').append(tsvCell(student.recordBook())).append('\t')
                    .append(tsvCell(student.email())).append('\t').append(tsvCell(student.funding())).append('\t')
                    .append(tsvCell(student.subgroup()));
        }
        PreviewParams params = state.params();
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
     * The layout, the chosen group and the state of the target groups (their students on the date and the matched
     * students, with entity versions): any change gives another version.
     */
    private String version(ImportState state, List<RosterExtractor.Section> sections, Set<UUID> matched) {
        StringBuilder text = new StringBuilder(state.layout().fingerprint()).append('|').append(id(state.chosen()));
        Map<UUID, Long> versions = new java.util.TreeMap<>();
        for (RosterExtractor.Section section : sections) {
            text.append('|').append(section.group().id());
            for (Student student : students.findAllInGroupOn(section.group().id(), state.params().enrolledOn())) {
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

    private ImportPreview response(UUID id, ImportState state, Evaluation evaluation) {
        RosterWorkbook workbook = state.workbook();
        List<SheetDto> sheets = new ArrayList<>();
        for (int i = 0; i < workbook.sheets().size(); i++) {
            RosterWorkbook.Sheet sheet = workbook.sheets().get(i);
            sheets.add(new SheetDto(i, sheet.name(), sheet.rows().size(), sheet.width()));
        }
        List<String> warnings = new ArrayList<>(state.source() == MappingSource.RULES
                ? state.rules().warnings() : List.of());
        if (state.ai().layout() != null && state.layout().equals(state.ai().layout())) {
            warnings.addAll(state.ai().warnings());
        }
        warnings.addAll(evaluation.warnings());
        AiOutcome ai = state.ai();
        return new ImportPreview(id, evaluation.version(), workbook.format(), sheets, mapping(state),
                state.source(), state.confidence(), !state.layout().hasName(),
                new AiDto(ai.mode(), ai.asked(), ai.failure()), List.copyOf(new LinkedHashSet<>(warnings)),
                evaluation.runs(), evaluation.issues(), evaluation.canApply());
    }

    private static MappingDto mapping(ImportState state) {
        RosterLayout layout = state.layout();
        RosterWorkbook.Sheet sheet = state.workbook().sheets().get(layout.sheet());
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
            columns.add(new ColumnDto(c, header, List.copyOf(samples),
                    layout.columns().getOrDefault(c, ColumnRole.IGNORE)));
        }
        return new MappingDto(layout.sheet(), layout.headerRow(), layout.firstDataRow(), layout.lastDataRow(),
                layout.nameOrder(), columns);
    }

    // --- helpers ---------------------------------------------------------------------------------------------

    private GroupCodes codes() {
        return new GroupCodes(catalog.activeGroups());
    }

    private static UUID id(GroupInfo group) {
        return group == null ? null : group.id();
    }

    private static double clamp(double confidence) {
        return Double.isNaN(confidence) ? 0 : Math.max(0, Math.min(1, confidence));
    }

    private static int sum(List<GroupDryRun> runs, java.util.function.ToIntFunction<BulkResult> count) {
        return runs.stream().map(GroupDryRun::result).filter(Objects::nonNull).mapToInt(count).sum();
    }

    /** For tests: how many imports are kept. */
    int kept() {
        return sessions.size();
    }

    Optional<ImportState> state(UUID id, UUID owner) {
        return sessions.get(id, owner);
    }
}
