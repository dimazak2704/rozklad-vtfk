package ua.vtc.rozklad.core.reports.internal;

import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.stereotype.Service;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.reports.ReportBuilder;
import ua.vtc.rozklad.core.reports.ReportCatalog;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportDefinition;
import ua.vtc.rozklad.core.reports.ReportKind;

/** {@link ReportCatalog} over the {@link ReportBuilder} beans; two builders of one kind fail the startup. */
@Service
public class ReportCatalogService implements ReportCatalog {

    private final Map<ReportKind, ReportBuilder> builders;
    private final List<ReportDefinition> definitions;

    public ReportCatalogService(List<ReportBuilder> beans) {
        Map<ReportKind, ReportBuilder> byKind = new LinkedHashMap<>();
        for (ReportBuilder builder : beans) {
            ReportBuilder previous = byKind.putIfAbsent(builder.definition().kind(), builder);
            if (previous != null) {
                throw new IllegalStateException("Two report builders for the kind " + builder.definition().kind()
                        + ": " + previous.getClass().getName() + ", " + builder.getClass().getName());
            }
        }
        this.builders = Map.copyOf(byKind);
        this.definitions = byKind.values().stream().map(ReportBuilder::definition)
                .sorted(Comparator.comparing(ReportDefinition::title, UkrainianOrder.NATURAL)
                        .thenComparing(definition -> definition.kind().code()))
                .toList();
    }

    @Override
    public List<ReportDefinition> all() {
        return definitions;
    }

    @Override
    public List<ReportDefinition> availableIn(ReportChannel channel) {
        return definitions.stream().filter(definition -> definition.availableIn(channel)).toList();
    }

    @Override
    public Optional<ReportDefinition> find(ReportKind kind) {
        return Optional.ofNullable(builders.get(kind)).map(ReportBuilder::definition);
    }

    /** The builder of a kind listed in the channel, or 404 {@code REPORT_KIND_NOT_FOUND}. */
    ReportBuilder builder(String kind, ReportChannel channel) {
        ReportBuilder builder = ReportKind.isValid(kind) ? builders.get(ReportKind.of(kind)) : null;
        if (builder == null || !builder.definition().availableIn(channel)) {
            throw ReportProblems.kindNotFound(kind);
        }
        return builder;
    }

    /** The builder of a stored job's kind (it may have been removed since: then the job cannot run). */
    Optional<ReportBuilder> builder(ReportKind kind) {
        return Optional.ofNullable(builders.get(kind));
    }
}
