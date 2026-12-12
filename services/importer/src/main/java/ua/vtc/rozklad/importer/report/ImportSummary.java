package ua.vtc.rozklad.importer.report;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/**
 * Report totals (CONTRACTS §5 {@code summary}): {@code recognized} — entities matched to the
 * catalog; {@code unknown} — entities not in the catalog (they will be created or need a
 * decision); {@code conflicts} — rows that block applying (errors, undecided possible duplicates);
 * {@code warnings} — other warnings; (additive) {@code nothingToApply} — {@code true} when core's last dry-run
 * says applying changes nothing (an academic calendar already in the database), absent when unknown or for other
 * kinds. It is in the summary so the job list (without drafts) can say «Змін немає».
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ImportSummary(int recognized, int unknown, int conflicts, int warnings, Boolean nothingToApply) {

    public ImportSummary(int recognized, int unknown, int conflicts, int warnings) {
        this(recognized, unknown, conflicts, warnings, null);
    }

    /** The same totals with the dry-run verdict ({@code null} = unknown). */
    public ImportSummary withNothingToApply(Boolean nothing) {
        return new ImportSummary(recognized, unknown, conflicts, warnings, Boolean.TRUE.equals(nothing) ? true : null);
    }

    /**
     * @param matchingRows rows of catalog matching (one per draft entity)
     * @param allRows      the whole report (matching rows and parse remarks)
     */
    public static ImportSummary of(List<ReportRow> matchingRows, List<ReportRow> allRows) {
        int recognized = 0;
        int unknown = 0;
        for (ReportRow row : matchingRows) {
            // зауваження (mappable: false) — не сутність чернетки: ні «знайдено», ні «нове»
            if (!row.type().isEntity() || Boolean.FALSE.equals(row.mappable())) {
                continue;
            }
            if (row.matched() != null) {
                recognized++;
            } else {
                unknown++;
            }
        }
        int conflicts = 0;
        int warnings = 0;
        for (ReportRow row : allRows) {
            if (row.blocking()) {
                conflicts++;
            } else if (row.severity() == Severity.WARN) {
                warnings++;
            }
        }
        return new ImportSummary(recognized, unknown, conflicts, warnings);
    }

    public boolean blocking() {
        return conflicts > 0;
    }
}
