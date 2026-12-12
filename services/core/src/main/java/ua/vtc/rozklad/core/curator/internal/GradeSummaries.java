package ua.vtc.rozklad.core.curator.internal;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.curator.RiskRules;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.DisciplineDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.GradeCellDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.GradeDisciplineDto;
import ua.vtc.rozklad.core.journal.GradeAggregate;
import ua.vtc.rozklad.core.journal.GradeAverages;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradebookRef;
import ua.vtc.rozklad.core.journal.JournalGradeScales;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.RatingConversion;

/**
 * The group's grades of a semester for the curator (C-04, C-06): the journal's aggregates per student and gradebook,
 * the discipline names and the five-point averages after the college's rating conversion (OWNER-FEEDBACK D-F1).
 * The conversion table is read only when a gradebook is not on the five-point scale.
 */
@Component
class GradeSummaries {

    private final JournalQueries journal;
    private final JournalGradeScales scales;
    private final CatalogQueries catalog;

    GradeSummaries(JournalQueries journal, JournalGradeScales scales, CatalogQueries catalog) {
        this.journal = journal;
        this.scales = scales;
        this.catalog = catalog;
    }

    /**
     * The group's gradebooks and aggregates. {@code withEmptyGradebooks}: also gradebooks without a single cell (one
     * more statement); otherwise only those the aggregates name.
     */
    Summary of(UUID groupId, UUID semesterId, boolean withEmptyGradebooks) {
        return of(groupId, semesterId, withEmptyGradebooks, true);
    }

    /** {@link #of(UUID, UUID, boolean)}; without {@code withNames} the disciplines are «?» (one statement less). */
    Summary of(UUID groupId, UUID semesterId, boolean withEmptyGradebooks, boolean withNames) {
        List<GradeAggregate> aggregates = journal.gradeAggregates(groupId, semesterId);
        Map<UUID, Book> books = new LinkedHashMap<>();
        if (withEmptyGradebooks) {
            for (GradebookRef ref : journal.gradebooksOfGroup(groupId, semesterId)) {
                books.put(ref.id(), new Book(ref.id(), ref.disciplineId(), ref.gradeScale()));
            }
        }
        for (GradeAggregate aggregate : aggregates) {
            books.putIfAbsent(aggregate.gradebookId(),
                    new Book(aggregate.gradebookId(), aggregate.disciplineId(), aggregate.scale()));
        }
        Map<UUID, DisciplineRef> refs = books.isEmpty() || !withNames ? Map.of()
                : catalog.disciplineRefs(books.values().stream().map(Book::disciplineId).distinct().toList());
        List<GradeDisciplineDto> disciplines = books.values().stream()
                .map(book -> {
                    DisciplineRef ref = refs.get(book.disciplineId());
                    return new GradeDisciplineDto(book.gradebookId(), book.disciplineId(),
                            ref == null ? "?" : ref.shortName(), ref == null ? "?" : ref.name(), book.scale());
                })
                .sorted(Comparator.comparing(GradeDisciplineDto::shortName, UkrainianOrder.NATURAL)
                        .thenComparing(GradeDisciplineDto::gradebookId))
                .toList();
        boolean converts = disciplines.stream().anyMatch(d -> d.scale() != GradeScale.FIVE)
                || aggregates.stream().anyMatch(a -> a.scale() != GradeScale.FIVE);
        RatingConversion conversion = converts ? scales.ratingConversion() : null;
        Map<UUID, Map<UUID, GradeAggregate>> byStudent = new HashMap<>();
        aggregates.forEach(a -> byStudent.computeIfAbsent(a.studentId(), id -> new HashMap<>())
                .put(a.gradebookId(), a));
        return new Summary(disciplines, byStudent, conversion);
    }

    private record Book(UUID gradebookId, UUID disciplineId, GradeScale scale) {
    }

    /**
     * The gradebooks of the group (by short name) and each student's aggregate per gradebook.
     *
     * @param conversion {@code null} when every gradebook is on five points
     */
    record Summary(List<GradeDisciplineDto> disciplines, Map<UUID, Map<UUID, GradeAggregate>> byStudent,
                   RatingConversion conversion) {

        /** The student's aggregates by gradebook (empty without cells). */
        Map<UUID, GradeAggregate> of(UUID studentId) {
            return byStudent.getOrDefault(studentId, Map.of());
        }

        GradeCellDto cell(GradeAggregate aggregate) {
            return aggregate == null ? null : new GradeCellDto(aggregate.average(), averageFive(aggregate),
                    aggregate.gradedCount(), aggregate.lastControlPeriod(), aggregate.twos(),
                    aggregate.notCertified());
        }

        /** The aggregate's average on five points; {@code null} without one. */
        BigDecimal averageFive(GradeAggregate aggregate) {
            if (aggregate.average() == null) {
                return null;
            }
            if (aggregate.scale() == GradeScale.FIVE) {
                return aggregate.average();
            }
            return Objects.requireNonNull(conversion, "conversion")
                    .toFivePoint(aggregate.scale(), aggregate.average())
                    .setScale(GradeAverages.SCALE, RoundingMode.HALF_UP);
        }

        /** What the risk rules read about the student's gradebooks, in column order. */
        List<RiskRules.DisciplineResult> riskInput(UUID studentId) {
            Map<UUID, GradeAggregate> own = of(studentId);
            List<RiskRules.DisciplineResult> results = new ArrayList<>();
            for (GradeDisciplineDto discipline : disciplines) {
                GradeAggregate aggregate = own.get(discipline.gradebookId());
                if (aggregate != null) {
                    results.add(new RiskRules.DisciplineResult(aggregate.disciplineId(), aggregate.twos(),
                            aggregate.notCertified(), averageFive(aggregate)));
                }
            }
            return results;
        }

        DisciplineDto discipline(UUID disciplineId) {
            return disciplines.stream().filter(d -> d.disciplineId().equals(disciplineId)).findFirst()
                    .map(d -> new DisciplineDto(d.disciplineId(), d.shortName(), d.name()))
                    .orElse(new DisciplineDto(disciplineId, "?", "?"));
        }
    }

    /** The mean of the values, two decimals HALF_UP; {@code null} for none. */
    static BigDecimal mean(Collection<BigDecimal> values) {
        List<BigDecimal> present = values.stream().filter(Objects::nonNull).toList();
        if (present.isEmpty()) {
            return null;
        }
        return present.stream().reduce(BigDecimal.ZERO, BigDecimal::add)
                .divide(BigDecimal.valueOf(present.size()), GradeAverages.SCALE, RoundingMode.HALF_UP);
    }
}
