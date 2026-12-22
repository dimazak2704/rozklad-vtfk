package ua.vtc.rozklad.importer.report;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;

/**
 * One line of an import report (CONTRACTS §5 {@code ReportRow}) plus an additive Ukrainian
 * {@code message} that explains the row to the admin.
 *
 * @param raw      the value as found in the file (or the canonical in-file label for entities)
 * @param location where it was found, e.g. «Розклад друк!C10» or «таблиця 2, рядок 4»
 * @param mappable (additive) {@code false} on a remark about a teacher, discipline or group that is not a draft
 *                 entity (a spelling merged or corrected while parsing, a note): it takes no mapping decision;
 *                 absent ({@code null}) on the matching rows of draft entities and on other rows
 * @param creatable (additive) {@code false} when applying cannot create a catalog entry for the value, so
 *                  {@code createNew} is refused; otherwise absent ({@code null}), also in jobs stored before the field
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ReportRow(Severity severity, RowType type, String raw, ScoredRef matched, List<ScoredRef> suggestions,
                        String location, String message, Boolean mappable, Boolean creatable) {

    public ReportRow {
        suggestions = suggestions == null ? List.of() : List.copyOf(suggestions);
    }

    public ReportRow(Severity severity, RowType type, String raw, ScoredRef matched, List<ScoredRef> suggestions,
                     String location, String message) {
        this(severity, type, raw, matched, suggestions, location, message, null, null);
    }

    public static ReportRow of(Severity severity, RowType type, String raw, String location, String message) {
        return new ReportRow(severity, type, raw, null, List.of(), location, message);
    }

    /**
     * The same row as a remark: parse notes and readiness rows are not draft entities, so an entity-typed one is
     * marked {@code mappable: false} and the web does not offer a decision for it (PUT …/mappings would refuse it).
     */
    public ReportRow asRemark() {
        return type.isEntity() && mappable == null
                ? new ReportRow(severity, type, raw, matched, suggestions, location, message, false, creatable)
                : this;
    }

    /** The same row for a value the import cannot create in the catalog: the web offers only existing records. */
    public ReportRow notCreatable() {
        return new ReportRow(severity, type, raw, matched, suggestions, location, message, mappable, false);
    }

    /** An entity row that still waits for the admin: no match but similar catalog entries exist. */
    public boolean needsDecision() {
        return type.isEntity() && !Boolean.FALSE.equals(mappable) && severity == Severity.WARN && matched == null
                && !suggestions.isEmpty();
    }

    /** Blocks applying the import: an error or an undecided possible duplicate. */
    public boolean blocking() {
        return severity == Severity.ERROR || needsDecision();
    }
}
