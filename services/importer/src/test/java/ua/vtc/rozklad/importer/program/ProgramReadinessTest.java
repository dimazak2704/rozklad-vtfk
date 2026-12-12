package ua.vtc.rozklad.importer.program;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.job.JobOptions;
import ua.vtc.rozklad.importer.normalize.EntityCandidate;
import ua.vtc.rozklad.importer.normalize.EntityType;
import ua.vtc.rozklad.importer.normalize.NormalizationEngine.NormalizationResult;
import ua.vtc.rozklad.importer.normalize.Resolution;
import ua.vtc.rozklad.importer.program.ProgramDraft.Hours;
import ua.vtc.rozklad.importer.report.ReportRow;
import ua.vtc.rozklad.importer.report.RowType;
import ua.vtc.rozklad.importer.report.ScoredRef;

/** r3-ai-imports-02, r4-ai-imports-53: what apply needs is checked while the job is in review. */
class ProgramReadinessTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Hours HOURS = new Hours(120, 40, 80, 20, null, 20, null, null, false, true);
    private static final NormalizationResult NOTHING = new NormalizationResult(List.of(), List.of());

    private final ProgramImportHandler handler = new ProgramImportHandler(null, null, null, null, JSON, null, null, null);

    @Test
    void missingGroupsAndWeeklyHoursAreBlockingParameterRows() {
        JsonNode draft = draft("Кібербезпека", HOURS, null);

        List<ReportRow> rows = handler.readiness(draft, JobOptions.none(), NOTHING);

        assertThat(rows).extracting(ReportRow::type).containsOnly(RowType.OPTIONS);
        assertThat(rows).allMatch(ReportRow::blocking).extracting(ReportRow::message).containsExactly(
                "Вкажіть групи, яким додати навантаження (параметри імпорту).",
                ProgramImportHandler.HOURS_PER_WEEK_REQUIRED);
        JobOptions fixed = new JobOptions(null, null, null, List.of("4КІ1"), BigDecimal.valueOf(2));
        assertThat(handler.readiness(draft, fixed, NOTHING)).isEmpty();
        // тижневі години з програми теж годяться
        assertThat(handler.readiness(draft("Кібербезпека", HOURS, 2.0), new JobOptions(null, null, null, List.of("4КІ1"),
                null), NOTHING)).isEmpty();
    }

    @Test
    void hoursWithoutClassroomHoursBlock() {
        Hours noClassroom = new Hours(120, null, 80, null, null, null, null, null, false, true);
        assertThat(handler.readiness(draft("Кібербезпека", noClassroom, 2.0),
                new JobOptions(null, null, null, List.of("4КІ1"), null), NOTHING))
                .extracting(ReportRow::message).containsExactly(ProgramImportHandler.CLASSROOM_REQUIRED);
    }

    @Test
    void aDisciplineIsNeverCreatedUnderTheFileName() {
        assertThat(handler.cannotCreate(new EntityCandidate(EntityType.DISCIPLINE, "program-x", List.of(), null, null)))
                .get().asString().contains("узято з назви файлу");
        assertThat(handler.cannotCreate(new EntityCandidate(EntityType.DISCIPLINE, "Кібербезпека", List.of(),
                "Кібербезпека", null))).isEmpty();
        assertThat(handler.cannotCreate(EntityCandidate.of(EntityType.GROUP, "4КІ9", null))).isPresent();
    }

    /**
     * Stand, program-business-communications-fragment.docx: no title. A file name found in the catalog gets one
     * DISCIPLINE remark; one that is not found is explained by the matching ERROR alone (no HOURS duplicate).
     */
    @Test
    void aMissingTitleIsOneDisciplineRow() {
        JsonNode draft = draft(null, HOURS, 2.0);
        JobOptions options = new JobOptions(null, null, null, List.of("4КІ1"), null);
        EntityCandidate fromFile = new EntityCandidate(EntityType.DISCIPLINE, "program-x", List.of(), null,
                "титульна сторінка");
        NormalizationResult matched = new NormalizationResult(List.of(new Resolution(fromFile,
                Resolution.Outcome.MATCHED, new ScoredRef(UUID.randomUUID(), "Program X", 1.0), List.of(), null)),
                List.of());
        NormalizationResult unknown = new NormalizationResult(List.of(new Resolution(fromFile,
                Resolution.Outcome.NEW, null, List.of(), null)), List.of());

        assertThat(handler.readiness(draft, options, matched)).singleElement().satisfies(row -> {
            assertThat(row.type()).isEqualTo(RowType.DISCIPLINE);
            assertThat(row.raw()).isEqualTo("program-x");
            assertThat(row.blocking()).isFalse();
        });
        assertThat(handler.readiness(draft, options, unknown)).isEmpty();
    }

    private static JsonNode draft(String name, Hours hours, Double hoursPerWeek) {
        return JSON.valueToTree(new ProgramDraft(name, name == null ? "program-x" : name, null, hours, null, hoursPerWeek,
                null, ProgramDraft.Source.AI, "текст"));
    }
}
