package ua.vtc.rozklad.core.reports;

import java.util.Objects;
import ua.vtc.rozklad.officedocs.ReportDocument;

/**
 * What a {@link ReportBuilder} returns: the format-neutral document, the file name without extension
 * («Список групи 4КІ1 на 20.11.2026») and a short revision of the data it was built from (equal data → equal
 * revision), stored with the job.
 */
public record BuiltReport(ReportDocument document, String fileBaseName, String dataRevision) {

    public BuiltReport {
        Objects.requireNonNull(document, "document");
        if (fileBaseName == null || fileBaseName.isBlank()) {
            throw new IllegalArgumentException("A report needs a file name");
        }
        if (dataRevision == null || dataRevision.isBlank() || dataRevision.length() > 64) {
            throw new IllegalArgumentException("A data revision is 1..64 characters");
        }
    }
}
