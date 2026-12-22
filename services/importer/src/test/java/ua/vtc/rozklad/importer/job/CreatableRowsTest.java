package ua.vtc.rozklad.importer.job;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.catalog.CatalogSnapshot;
import ua.vtc.rozklad.importer.catalog.CatalogSnapshot.DisciplineItem;
import ua.vtc.rozklad.importer.normalize.NormalizationEngine;
import ua.vtc.rozklad.importer.program.ProgramDraft;
import ua.vtc.rozklad.importer.program.ProgramImportHandler;
import ua.vtc.rozklad.importer.report.ReportRow;
import ua.vtc.rozklad.importer.report.RowType;
import ua.vtc.rozklad.importer.report.Severity;

/**
 * {@code creatable: false} marks the rows for which PUT …/mappings refuses {@code createNew}, so the web does not
 * offer it (stand, program-business-communications-fragment.docx: a program without a title).
 */
class CreatableRowsTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final JobOptions OPTIONS = new JobOptions(null, null, null, List.of("4КІ9"), null);

    private final JobNormalizer normalizer = new JobNormalizer(handlers(), new NormalizationEngine());

    @Test
    void aDisciplineNamedAfterTheFileCannotBeCreated() {
        assertThat(row(RowType.DISCIPLINE, null, "program-x", List.of())).satisfies(row -> {
            assertThat(row.severity()).isEqualTo(Severity.ERROR);
            assertThat(row.message()).contains("Назви дисципліни в програмі не знайдено");
            assertThat(row.creatable()).isFalse();
        });
        assertThat(row(RowType.GROUP, null, "program-x", List.of()).creatable()).as("a program creates no groups")
                .isFalse();
    }

    @Test
    void aSimilarNameInTheCatalogDoesNotMakeItCreatable() {
        ReportRow undecided = row(RowType.DISCIPLINE, null, "Кібербезпека мереж",
                List.of(new DisciplineItem(UUID.randomUUID(), "КБМ", "Кібербезпека мережі", List.of())));

        assertThat(undecided.needsDecision()).isTrue();
        assertThat(undecided.creatable()).isFalse();
        assertThat(undecided.message()).as("does not offer what PUT …/mappings refuses")
                .contains("оберіть відповідник", "Назви дисципліни в програмі не знайдено")
                .doesNotContain("підтвердіть створення");
    }

    @Test
    void aDisciplineFromTheTitlePageHasNoFlag() {
        assertThat(row(RowType.DISCIPLINE, "Кібербезпека", "Кібербезпека", List.of()).creatable()).isNull();
    }

    private ReportRow row(RowType type, String name, String raw, List<DisciplineItem> disciplines) {
        ProgramDraft draft = new ProgramDraft(name, raw, null, null, null, 2.0, null, ProgramDraft.Source.AI, "текст");
        CatalogSnapshot catalog = new CatalogSnapshot(List.of(), List.of(), disciplines, List.of(), List.of());
        return normalizer.normalize(ImportKind.DISCIPLINE_PROGRAM, JSON.valueToTree(draft), OPTIONS, List.of(), catalog)
                .rows().stream().filter(row -> row.type() == type && row.mappable() == null).findFirst().orElseThrow();
    }

    private static ImportHandlers handlers() {
        List<ImportHandler> all = new ArrayList<>();
        all.add(new ProgramImportHandler(null, null, null, null, JSON));
        for (ImportKind kind : ImportKind.values()) {
            if (kind != ImportKind.DISCIPLINE_PROGRAM) {
                ImportHandler other = mock(ImportHandler.class);
                when(other.kind()).thenReturn(kind);
                all.add(other);
            }
        }
        return new ImportHandlers(all);
    }
}
