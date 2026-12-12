package ua.vtc.rozklad.core.assist.internal.ask;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.core.shared.error.FieldErrorDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/** The whitelist of the DSL: Bean Validation for the parts, {@link QueryDslValidator} for their combinations. */
class QueryDslValidatorTest {

    private static final Validator BEANS = Validation.buildDefaultValidatorFactory().getValidator();
    private static final QueryDsl.Scope SCOPE = new QueryDsl.Scope(UUID.randomUUID(), null, null);
    private static final QueryDsl.Period OCTOBER = new QueryDsl.Period(LocalDate.of(2026, 10, 1),
            LocalDate.of(2026, 10, 31));

    private static QueryDsl dsl(QueryComparator comparator, BigDecimal threshold, QueryDsl.Period period,
                                QueryDsl.Scope scope, QueryGroupBy groupBy, Integer limit) {
        return new QueryDsl(QueryMetric.ABSENCE_HOURS, scope, period, comparator, threshold, groupBy, QueryOrder.DESC,
                limit);
    }

    @Test
    void aValidQueryPasses() {
        QueryDsl ok = dsl(QueryComparator.GT, new BigDecimal("20"), OCTOBER, SCOPE, QueryGroupBy.STUDENT, 100);
        assertThat(BEANS.validate(ok)).isEmpty();
        assertThatCode(() -> QueryDslValidator.validate(ok)).doesNotThrowAnyException();
        assertThatCode(() -> QueryDslValidator.validate(dsl(null, null, OCTOBER, SCOPE, QueryGroupBy.GROUP, 1)))
                .doesNotThrowAnyException();
    }

    @Test
    void partsOutsideTheWhitelistAreRefusedByBeanValidation() {
        assertThat(BEANS.validate(dsl(null, null, OCTOBER, SCOPE, QueryGroupBy.STUDENT, 101))).isNotEmpty();
        assertThat(BEANS.validate(dsl(null, null, OCTOBER, SCOPE, QueryGroupBy.STUDENT, 0))).isNotEmpty();
        assertThat(BEANS.validate(dsl(QueryComparator.GT, new BigDecimal("-1"), OCTOBER, SCOPE,
                QueryGroupBy.STUDENT, 10))).isNotEmpty();
        assertThat(BEANS.validate(dsl(QueryComparator.GT, new BigDecimal("10001"), OCTOBER, SCOPE,
                QueryGroupBy.STUDENT, 10))).isNotEmpty();
        assertThat(BEANS.validate(dsl(null, null, OCTOBER, new QueryDsl.Scope(null, null, null),
                QueryGroupBy.STUDENT, 10))).extracting(v -> v.getPropertyPath().toString())
                .containsExactly("scope.groupId");
        assertThat(BEANS.validate(dsl(null, null, null, SCOPE, null, 10))).hasSize(2);
        assertThat(BEANS.validate(new QueryDsl(null, SCOPE, OCTOBER, null, null, QueryGroupBy.STUDENT,
                QueryOrder.DESC, 10))).hasSize(1);
    }

    @Test
    void aComparatorNeedsAThreshold() {
        assertThatThrownBy(() -> QueryDslValidator.validate(dsl(QueryComparator.GT, null, OCTOBER, SCOPE,
                QueryGroupBy.STUDENT, 10))).isInstanceOfSatisfying(FieldValidationException.class,
                e -> assertThat(e.getErrors()).extracting(FieldErrorDto::field).containsExactly("threshold"));
        assertThatThrownBy(() -> QueryDslValidator.validate(dsl(null, BigDecimal.TEN, OCTOBER, SCOPE,
                QueryGroupBy.STUDENT, 10))).isInstanceOfSatisfying(FieldValidationException.class,
                e -> assertThat(e.getErrors()).extracting(FieldErrorDto::field).containsExactly("comparator"));
    }

    @Test
    void thePeriodRunsForwardForAtMostAYear() {
        assertThatThrownBy(() -> QueryDslValidator.validate(dsl(null, null, new QueryDsl.Period(
                LocalDate.of(2026, 10, 31), LocalDate.of(2026, 10, 1)), SCOPE, QueryGroupBy.STUDENT, 10)))
                .isInstanceOfSatisfying(FieldValidationException.class,
                        e -> assertThat(e.getErrors()).extracting(FieldErrorDto::field).containsExactly("period.to"));
        assertThatThrownBy(() -> QueryDslValidator.validate(dsl(null, null, new QueryDsl.Period(
                LocalDate.of(2025, 9, 1), LocalDate.of(2026, 9, 2)), SCOPE, QueryGroupBy.STUDENT, 10)))
                .isInstanceOf(FieldValidationException.class);
        assertThatCode(() -> QueryDslValidator.validate(dsl(null, null, new QueryDsl.Period(
                LocalDate.of(2025, 9, 1), LocalDate.of(2026, 8, 31)), SCOPE, QueryGroupBy.STUDENT, 10)))
                .doesNotThrowAnyException();
    }

    @Test
    void moreThanTwoDecimalsAndAStudentWithAGroupTotalAreRefused() {
        assertThatThrownBy(() -> QueryDslValidator.validate(dsl(QueryComparator.LT, new BigDecimal("3.333"),
                OCTOBER, SCOPE, QueryGroupBy.STUDENT, 10))).isInstanceOf(FieldValidationException.class);
        assertThatThrownBy(() -> QueryDslValidator.validate(dsl(null, null, OCTOBER,
                new QueryDsl.Scope(UUID.randomUUID(), null, UUID.randomUUID()), QueryGroupBy.GROUP, 10)))
                .isInstanceOfSatisfying(FieldValidationException.class,
                        e -> assertThat(e.getErrors()).extracting(FieldErrorDto::field).containsExactly("groupBy"));
    }
}
