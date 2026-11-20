package ua.vtc.rozklad.core.reports;

import java.util.List;
import java.util.Optional;

/**
 * Catalogue of the report kinds the module can build: one {@link ReportDefinition} per {@link ReportBuilder} bean.
 * The reports module is a leaf: nothing in core depends on it; the catalogue is read by its own controllers and by
 * the report finder (4-3a), which validates AI answers against it. Implementations live in {@code reports.internal}.
 */
public interface ReportCatalog {

    /** Every report kind, ordered by title. */
    List<ReportDefinition> all();

    /** The kinds listed and built through the channel, ordered by title. */
    List<ReportDefinition> availableIn(ReportChannel channel);

    Optional<ReportDefinition> find(ReportKind kind);
}
