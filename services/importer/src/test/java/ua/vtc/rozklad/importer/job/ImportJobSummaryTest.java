package ua.vtc.rozklad.importer.job;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.config.ImportProperties;
import ua.vtc.rozklad.importer.report.ImportSummary;
import ua.vtc.rozklad.importer.report.ReportRow;
import ua.vtc.rozklad.importer.report.RowType;
import ua.vtc.rozklad.importer.report.Severity;

/**
 * Stand, academic-calendar-2026-27.xlsx already in the calendar: the job list (without drafts) said «Готово до
 * застосування» next to «Змін немає». The summary now carries core's dry-run verdict; parse remarks about entities
 * are not mappable.
 */
class ImportJobSummaryTest {

    private static final Instant NOW = Instant.parse("2026-12-03T10:00:00Z");
    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void anUnchangedCalendarSaysSoInTheSummary() {
        ImportJob job = parsedCalendar("""
                {"check":{"created":0,"updated":0,"deleted":0,"unchanged":76,
                          "lessons":{"added":0,"removed":0,"updated":0},"groupSemesters":{"created":0,"updated":0}}}
                """);

        assertThat(job.summary().nothingToApply()).isTrue();
        assertThat(json.valueToTree(job.summary()).get("nothingToApply").asBoolean()).isTrue();

        job.derivedDraft(json.readTree("""
                {"check":{"created":2,"updated":0,"deleted":0,"lessons":{"added":0,"removed":0,"updated":0}}}
                """));
        assertThat(job.summary().nothingToApply()).as("a new dry-run with changes").isNull();
    }

    @Test
    void otherKindsAndJobsWithoutACheckLeaveItOut() {
        assertThat(parsedCalendar("{}").summary().nothingToApply()).isNull();
        JsonNode plain = json.valueToTree(new ImportSummary(3, 1, 0, 2));
        assertThat(plain.has("nothingToApply")).isFalse();
        assertThat(json.treeToValue(plain, ImportSummary.class)).isEqualTo(new ImportSummary(3, 1, 0, 2));
    }

    @Test
    void entityRemarksOfParsingAreNotMappable() {
        ImportJob job = ImportJob.uploaded(UUID.randomUUID(), ImportKind.TIMETABLE_XLSX,
                new UploadedFile("schedule.xlsx", "application/octet-stream", FileType.XLSX, 10, "sha"),
                ImportProperties.Storage.DATABASE, null, null, null, "admin", NOW);
        job.startParsing(NOW);
        ReportRow remark = ReportRow.of(Severity.WARN, RowType.TEACHER, "Вернигорв", "Розклад!C10", "Описка.");
        ReportRow entity = ReportRow.of(Severity.INFO, RowType.TEACHER, "Вернигора", "Розклад!C10", "Новий.");

        ReportRow readinessRemark = ReportRow.of(Severity.ERROR, RowType.DISCIPLINE, "Вс.спц.", "рядок 3", "Помилка.")
                .asRemark();
        job.parsed(json.readTree("{}"), List.of(remark), List.of(entity, readinessRemark), null, NOW);

        assertThat(job.summary().unknown()).as("remarks are not new records").isEqualTo(1);

        assertThat(job.report()).filteredOn(row -> row.raw().equals("Вернигорв")).singleElement()
                .satisfies(row -> assertThat(row.mappable()).isFalse());
        assertThat(job.report()).filteredOn(row -> row.raw().equals("Вернигора")).singleElement()
                .satisfies(row -> assertThat(row.mappable()).isNull());
    }

    private ImportJob parsedCalendar(String draft) {
        ImportJob job = ImportJob.uploaded(UUID.randomUUID(), ImportKind.ACADEMIC_CALENDAR_XLSX,
                new UploadedFile("calendar.xlsx", "application/octet-stream", FileType.XLSX, 10, "sha"),
                ImportProperties.Storage.DATABASE, null, null, null, "admin", NOW);
        job.startParsing(NOW);
        job.parsed(json.readTree(draft), List.of(), List.of(), null, NOW);
        return job;
    }
}
