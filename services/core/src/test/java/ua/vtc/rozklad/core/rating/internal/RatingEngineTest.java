package ua.vtc.rozklad.core.rating.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalGradeScales;
import ua.vtc.rozklad.core.journal.RatingConversion;
import ua.vtc.rozklad.core.journal.RatingConversion.Band;
import ua.vtc.rozklad.core.rating.RatingCandidate.Kind;
import ua.vtc.rozklad.core.rating.RatingCoefficients;
import ua.vtc.rozklad.core.rating.RatingQueries;
import ua.vtc.rozklad.core.rating.RatingResult;
import ua.vtc.rozklad.core.rating.RatingResult.Note;
import ua.vtc.rozklad.core.rating.RatingResult.Score;
import ua.vtc.rozklad.core.rating.RatingResult.Term;
import ua.vtc.rozklad.core.rating.RatingScheme;
import ua.vtc.rozklad.core.rating.internal.RatingEngine.GradebookResult;
import ua.vtc.rozklad.core.rating.internal.RatingEngine.StudentResults;

/**
 * {@link RatingEngine}: each result takes its gradebook's own scale from {@link JournalGradeScales} (not a global
 * maximum), 12- and 100-point grades go through the journal's configurable table, coefficients come from the
 * cohort, and unknown gradebooks or grades outside their scale are refused.
 */
class RatingEngineTest {

    private static final UUID SEMESTER = UUID.fromString("5e000000-0000-4000-8000-000000000001");
    private static final UUID SPECIALTY = UUID.fromString("5c000000-0000-4000-8000-000000000001");
    private static final UUID FIVE_BOOK = UUID.fromString("9b000000-0000-4000-8000-000000000005");
    private static final UUID TWELVE_BOOK = UUID.fromString("9b000000-0000-4000-8000-000000000012");
    private static final UUID HUNDRED_BOOK = UUID.fromString("9b000000-0000-4000-8000-000000000100");
    private static final UUID MATH = UUID.fromString("d0000000-0000-4000-8000-000000000001");
    private static final UUID LANGUAGE = UUID.fromString("d0000000-0000-4000-8000-000000000002");
    private static final UUID PROGRAMMING = UUID.fromString("d0000000-0000-4000-8000-000000000003");
    private static final UUID STUDENT = new UUID(0, 1);

    private final RatingQueries queries = mock(RatingQueries.class);
    private final JournalGradeScales scales = mock(JournalGradeScales.class);
    private final RatingEngine engine = new RatingEngine(queries, scales);

    @BeforeEach
    void collegeSetUp() {
        when(queries.scheme()).thenReturn(RatingScheme.DEFAULT);
        when(queries.coefficient(SEMESTER, SPECIALTY, 4)).thenReturn(new RatingCoefficients(SEMESTER, SPECIALTY, 4,
                Map.of(MATH, new BigDecimal("0.6"), LANGUAGE, new BigDecimal("0.4"))));
        when(scales.scalesOf(anyCollection())).thenReturn(Map.of(FIVE_BOOK, GradeScale.FIVE,
                TWELVE_BOOK, GradeScale.TWELVE, HUNDRED_BOOK, GradeScale.HUNDRED));
        when(scales.ratingConversion()).thenReturn(RatingConversion.DEFAULT);
    }

    @Test
    void eachGradeIsReadInItsGradebooksScaleAndConvertedByTheJournalTable() {
        RatingResult result = engine.rank(SEMESTER, SPECIALTY, 4, List.of(student(BigDecimal.ZERO,
                new GradebookResult(FIVE_BOOK, MATH, Kind.GRADE, 4),
                new GradebookResult(TWELVE_BOOK, LANGUAGE, Kind.GRADE, 10),
                new GradebookResult(HUNDRED_BOOK, PROGRAMMING, Kind.GRADE, 76))));

        Score score = result.rows().getFirst().score();
        assertThat(score.terms()).extracting(Term::note).containsExactly(Note.GRADE, Note.CONVERTED, Note.CONVERTED);
        assertThat(score.terms()).extracting(Term::scale)
                .containsExactly(GradeScale.FIVE, GradeScale.TWELVE, GradeScale.HUNDRED);
        // 12-point 10 → 5, 100-point 76 → 4; coefficients 0.6, 0.4 and the default 1.0
        assertThat(score.terms()).extracting(Term::fivePoint).usingElementComparator(BigDecimal::compareTo)
                .containsExactly(new BigDecimal("4"), new BigDecimal("5"), new BigDecimal("4"));
        assertThat(score.terms()).extracting(Term::coefficient).usingElementComparator(BigDecimal::compareTo)
                .containsExactly(new BigDecimal("0.6"), new BigDecimal("0.4"), BigDecimal.ONE);
        // (2.4 + 2 + 4) / 2 = 4.2 → 4.2 / 5 × 90 = 75.6
        assertThat(score.average()).isEqualByComparingTo("4.2");
        assertThat(score.academic()).isEqualByComparingTo("75.6");
        verify(scales).scalesOf(Set.of(FIVE_BOOK, TWELVE_BOOK, HUNDRED_BOOK));
    }

    @Test
    void aCustomConversionTableChangesTheScoreWithoutCode() {
        when(scales.ratingConversion()).thenReturn(new RatingConversion(
                List.of(new Band(1, 6, 2), new Band(7, 8, 3), new Band(9, 10, 4), new Band(11, 12, 5)),
                RatingConversion.DEFAULT.hundred()));

        Score score = engine.rank(SEMESTER, SPECIALTY, 4, List.of(student(BigDecimal.ZERO,
                new GradebookResult(TWELVE_BOOK, LANGUAGE, Kind.GRADE, 10)))).rows().getFirst().score();

        assertThat(score.terms().getFirst().fivePoint()).isEqualByComparingTo("4");
        assertThat(score.academic()).isEqualByComparingTo("72");
    }

    @Test
    void marksAndExtraPointsPassThroughAndTheStoredSchemeDecides() {
        RatingResult result = engine.rank(SEMESTER, SPECIALTY, 4, List.of(student(new BigDecimal("12"),
                new GradebookResult(FIVE_BOOK, MATH, Kind.GRADE, 5),
                new GradebookResult(TWELVE_BOOK, LANGUAGE, Kind.NOT_CERTIFIED, null))));

        Score score = result.rows().getFirst().score();
        assertThat(score.terms()).extracting(Term::note).containsExactly(Note.GRADE, Note.NOT_CERTIFIED_ZERO);
        // «на» = 0 with its coefficient: 3 / 1 = 3 → 54, extra 12 capped at 10
        assertThat(score.academic()).isEqualByComparingTo("54");
        assertThat(score.extraApplied()).isEqualByComparingTo("10");
        assertThat(score.extraRaw()).isEqualByComparingTo("12");
        assertThat(score.total()).isEqualByComparingTo("64");
        assertThat(result.rows().getFirst().place()).isNull();
    }

    @Test
    void refusesAnUnknownGradebookAndAGradeOutsideItsGradebooksScale() {
        UUID unknown = UUID.randomUUID();
        assertThatThrownBy(() -> engine.rank(SEMESTER, SPECIALTY, 4, List.of(student(BigDecimal.ZERO,
                new GradebookResult(unknown, MATH, Kind.GRADE, 5)))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("unknown gradebook " + unknown);
        // 9 fits TWELVE, not the five-point gradebook it is said to come from
        assertThatThrownBy(() -> engine.rank(SEMESTER, SPECIALTY, 4, List.of(student(BigDecimal.ZERO,
                new GradebookResult(FIVE_BOOK, MATH, Kind.GRADE, 9)))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("outside FIVE");
        assertThatThrownBy(() -> new GradebookResult(FIVE_BOOK, MATH, Kind.GRADE, null))
                .isInstanceOf(NullPointerException.class);
    }

    @Test
    void anEmptyCohortAsksForNoScales() {
        when(scales.scalesOf(Set.of())).thenReturn(Map.of());

        RatingResult result = engine.rank(SEMESTER, SPECIALTY, 4, List.of());

        assertThat(result.rows()).isEmpty();
        verify(scales).scalesOf(Set.of());
    }

    private static StudentResults student(BigDecimal extra, GradebookResult... results) {
        return new StudentResults(STUDENT, Funding.REGIONAL_ORDER, extra, List.of(results));
    }
}
