package ua.vtc.rozklad.core.reports.internal;

import java.time.Clock;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.reports.ReportKind;
import ua.vtc.rozklad.core.reports.ReportSignatorySet;
import ua.vtc.rozklad.core.reports.ReportSignatorySet.Line;
import ua.vtc.rozklad.core.reports.ReportSignatorySetRepository;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.SignatoriesDto;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.SignatoriesRequest;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.SignatoryDto;

/**
 * Signatories per report kind (V2_601). The list is replaced as a whole and guarded by its {@code version}: a set
 * that does not exist yet has {@code version: null} and is created only by a PUT with {@code version: null}; an
 * existing one is replaced only by a PUT with its current version; anything else is 409
 * {@code SIGNATORIES_CHANGED}.
 */
@Service
public class SignatoryService {

    private final ReportSignatorySetRepository sets;
    private final ReportCatalogService catalog;
    private final Clock clock;

    public SignatoryService(ReportSignatorySetRepository sets, ReportCatalogService catalog, Clock clock) {
        this.sets = sets;
        this.catalog = catalog;
        this.clock = clock;
    }

    /** The configured signatories of a kind in print order; empty when none were set. */
    @Transactional(readOnly = true)
    public List<Line> of(ReportKind kind) {
        return sets.findById(kind.code()).map(ReportSignatorySet::getLines).orElse(List.of());
    }

    @Transactional(readOnly = true)
    public SignatoriesDto get(String kind) {
        ReportKind known = known(kind);
        return sets.findById(known.code()).map(SignatoryService::dto)
                .orElseGet(() -> new SignatoriesDto(known, null, List.of()));
    }

    @Transactional
    public SignatoriesDto replace(String kind, SignatoriesRequest request, String actor) {
        ReportKind known = known(kind);
        List<Line> lines = request.signatories().stream()
                .map(signatory -> new Line(signatory.title(), signatory.fullName()))
                .toList();
        Optional<ReportSignatorySet> existing = sets.findById(known.code());
        ReportSignatorySet set;
        if (existing.isEmpty()) {
            if (request.version() != null) {
                throw ReportProblems.signatoriesChanged();
            }
            set = new ReportSignatorySet(known, clock.instant(), actor);
        } else {
            set = existing.get();
            if (request.version() == null || request.version() != set.getVersion()) {
                throw ReportProblems.signatoriesChanged();
            }
        }
        set.replace(lines, clock.instant(), actor);
        ReportSignatorySet saved = sets.saveAndFlush(set);
        return dto(saved);
    }

    private ReportKind known(String kind) {
        if (!ReportKind.isValid(kind) || catalog.find(ReportKind.of(kind)).isEmpty()) {
            throw ReportProblems.kindNotFound(kind);
        }
        return ReportKind.of(kind);
    }

    private static SignatoriesDto dto(ReportSignatorySet set) {
        return new SignatoriesDto(set.getKind(), set.getVersion(), set.getLines().stream()
                .map(line -> new SignatoryDto(line.getTitle(), line.getFullName()))
                .toList());
    }
}
