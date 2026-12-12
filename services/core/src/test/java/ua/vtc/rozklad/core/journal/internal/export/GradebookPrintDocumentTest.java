package ua.vtc.rozklad.core.journal.internal.export;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.apache.poi.xwpf.extractor.XWPFWordExtractor;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.journal.ColumnState;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookColumnDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookDto;
import ua.vtc.rozklad.officedocs.ReportDocument;
import ua.vtc.rozklad.officedocs.Table;

/** The archival print: landscape, the grid in pages of 18 columns, the topics, the legend and signatures. */
class GradebookPrintDocumentTest {

    @Test
    void aSmallGradebookIsOneGridTableAndTheTopicsWithSignatures() throws IOException {
        GradebookSheet sheet = ExportSamples.sheet();
        ReportDocument document = GradebookPrintDocument.document(sheet);

        assertThat(document.page().landscape()).isTrue();
        assertThat(document.sections()).hasSize(2);
        List<Table> tables = tables(document);
        assertThat(tables).hasSize(2);
        assertThat(tables.getFirst().columns()).hasSize(2 + sheet.columns().size());
        assertThat(tables.getFirst().columns().get(2).header()).isEqualTo("19.10 п.1");
        assertThat(tables.get(1).rows()).hasSize(2);
        assertThat(document.legend()).isNotEmpty();

        try (XWPFDocument docx = new XWPFDocument(new ByteArrayInputStream(GradebookPrintDocument.docx(sheet)));
             XWPFWordExtractor text = new XWPFWordExtractor(docx)) {
            assertThat(text.getText()).contains(GradebookPrintDocument.TITLE, "Сучасні технології проєктування",
                    "Тестенко Олег", "9,7", "Вступ до UML", "Вигаданий О.П.", "Зміст проведених занять");
        }
    }

    @Test
    void aWideGradebookIsSplitIntoPagesThatRepeatTheNames() {
        GradebookDto base = ExportSamples.gradebook();
        List<GradebookColumnDto> columns = new ArrayList<>();
        LocalDate day = LocalDate.of(2026, 9, 1);
        for (int i = 0; i < 40; i++) {
            columns.add(ExportSamples.lesson(UUID.randomUUID(), day.plusDays(i), 1, 0, ColumnState.ACTIVE, null,
                    null));
        }
        GradebookDto wide = new GradebookDto(base.gradebook(), base.students(), columns, List.of(), List.of(),
                base.marks(), base.labels(), List.of(), false, 1, 2, base.scale(), List.of(), List.of(), List.of(),
                "all");

        ReportDocument document = GradebookPrintDocument.document(GradebookSheet.of(wide, null,
                ExportSamples.GENERATED));

        // 40 пар + 2 підсумки = 42 стовпці: 18 + 18 + 6
        List<Table> grids = tables(document).stream().filter(table -> table.columns().getFirst().header()
                .equals("№")).toList();
        assertThat(grids).extracting(table -> table.columns().size()).containsExactly(20, 20, 8);
        assertThat(grids).allSatisfy(table -> {
            assertThat(table.columns().get(1).header()).isEqualTo("Студент");
            assertThat(table.rows()).hasSize(3);
            assertThat(table.widthMm()).isLessThanOrEqualTo(document.page().contentWidthMm() + 0.01);
        });
    }

    private static List<Table> tables(ReportDocument document) {
        return document.sections().stream().flatMap(section -> section.blocks().stream())
                .filter(Table.class::isInstance).map(Table.class::cast).toList();
    }
}
