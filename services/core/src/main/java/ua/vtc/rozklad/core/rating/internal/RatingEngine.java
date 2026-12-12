package ua.vtc.rozklad.core.rating.internal;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalGradeScales;
import ua.vtc.rozklad.core.rating.RatingCalculator;
import ua.vtc.rozklad.core.rating.RatingCandidate;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;
import ua.vtc.rozklad.core.rating.RatingCandidate.Outcome;
import ua.vtc.rozklad.core.rating.RatingCoefficients;
import ua.vtc.rozklad.core.rating.RatingQueries;
import ua.vtc.rozklad.core.rating.RatingResult;

/**
 * Ranks a cohort from gradebook results with the stored formula: the scale of each result comes from its gradebook
 * ({@link JournalGradeScales#scalesOf}, OWNER-FEEDBACK D-F1), grades of other scales are converted by the journal's
 * table ({@link JournalGradeScales#ratingConversion()}), coefficients come from the cohort's semester × specialty ×
 * course. The snapshots of 4-1a and the forecast of 3-2a call it with the semester results they collect. Four
 * statements whatever the size of the cohort.
 */
@Service
@Transactional(readOnly = true)
public class RatingEngine {

    private final RatingQueries queries;
    private final JournalGradeScales scales;

    RatingEngine(RatingQueries queries, JournalGradeScales scales) {
        this.queries = queries;
        this.scales = scales;
    }

    /**
     * @throws IllegalArgumentException an unknown gradebook, a grade outside its gradebook's scale, a student or a
     *                                  discipline listed twice
     */
    public RatingResult rank(UUID semesterId, UUID specialtyId, int course, List<StudentResults> students) {
        Set<UUID> gradebooks = new HashSet<>();
        students.forEach(student -> student.results().forEach(result -> gradebooks.add(result.gradebookId())));
        Map<UUID, GradeScale> scaleOf = scales.scalesOf(gradebooks);
        RatingCoefficients coefficients = queries.coefficient(semesterId, specialtyId, course);
        List<RatingCandidate> candidates = new ArrayList<>();
        for (StudentResults student : students) {
            List<Outcome> outcomes = new ArrayList<>();
            for (GradebookResult result : student.results()) {
                GradeScale scale = scaleOf.get(result.gradebookId());
                if (scale == null) {
                    throw new IllegalArgumentException("unknown gradebook " + result.gradebookId());
                }
                BigDecimal coefficient = coefficients.of(result.disciplineId());
                outcomes.add(result.kind() == Kind.GRADE
                        ? Outcome.grade(result.disciplineId(), coefficient, result.grade(), scale)
                        : Outcome.of(result.disciplineId(), coefficient, result.kind()));
            }
            candidates.add(new RatingCandidate(student.studentId(), student.funding(), outcomes,
                    student.extraPoints()));
        }
        return RatingCalculator.rank(queries.scheme(), scales.ratingConversion(), candidates);
    }

    /** One student's semester results; {@code extraPoints} are approved ones before the cap. */
    public record StudentResults(UUID studentId, Funding funding, BigDecimal extraPoints,
                                 List<GradebookResult> results) {

        public StudentResults {
            Objects.requireNonNull(studentId, "studentId");
            results = List.copyOf(results);
        }
    }

    /**
     * The semester result of one gradebook.
     *
     * @param grade a whole grade in the gradebook's scale for {@link Kind#GRADE}, otherwise {@code null}
     */
    public record GradebookResult(UUID gradebookId, UUID disciplineId, Kind kind, Integer grade) {

        public GradebookResult {
            Objects.requireNonNull(gradebookId, "gradebookId");
            Objects.requireNonNull(disciplineId, "disciplineId");
            Objects.requireNonNull(kind, "kind");
            if (kind == Kind.GRADE) {
                Objects.requireNonNull(grade, "grade");
            }
        }
    }
}
