package ua.vtc.rozklad.core.reports.internal;

import java.util.List;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.reports.ReportKind;
import ua.vtc.rozklad.core.reports.ReportSignatorySet;
import ua.vtc.rozklad.core.reports.ReportSignatorySet.Line;
import ua.vtc.rozklad.core.reports.ReportSignatorySetRepository;

/**
 * The configured signatories of a report kind for builders. Kept apart from {@link SignatoryService}, which
 * validates kinds against the catalogue: the catalogue is made of the builders, so a builder cannot depend on it.
 */
@Component
public class SignatoryReader {

    private final ReportSignatorySetRepository sets;

    public SignatoryReader(ReportSignatorySetRepository sets) {
        this.sets = sets;
    }

    /** Signatories in print order; empty when none were set. */
    @Transactional(readOnly = true)
    public List<Line> of(ReportKind kind) {
        return sets.findById(kind.code()).map(ReportSignatorySet::getLines).orElse(List.of());
    }
}
