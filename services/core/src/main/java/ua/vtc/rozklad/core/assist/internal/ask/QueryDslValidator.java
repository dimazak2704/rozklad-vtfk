package ua.vtc.rozklad.core.assist.internal.ask;

import java.math.BigDecimal;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import ua.vtc.rozklad.core.shared.error.FieldErrorDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * The rules of {@link QueryDsl} that annotations cannot express: a comparator comes with a threshold, the period
 * runs forward and spans at most a year, a threshold has at most two decimals. Runs after Bean Validation, so the
 * required parts are present.
 */
final class QueryDslValidator {

    /** Longest period in days (inclusive): a question is about one semester, a year is the generous bound. */
    static final long MAX_PERIOD_DAYS = 366;

    private QueryDslValidator() {
    }

    /** @throws FieldValidationException 400 with every broken rule */
    static void validate(QueryDsl dsl) {
        List<FieldErrorDto> errors = new ArrayList<>();
        if ((dsl.comparator() == null) != (dsl.threshold() == null)) {
            errors.add(new FieldErrorDto(dsl.comparator() == null ? "comparator" : "threshold",
                    "Порівняння й поріг задаються разом."));
        }
        BigDecimal threshold = dsl.threshold();
        if (threshold != null && threshold.stripTrailingZeros().scale() > 2) {
            errors.add(new FieldErrorDto("threshold", "Поріг — число з не більше ніж двома знаками після коми."));
        }
        QueryDsl.Period period = dsl.period();
        if (period.to().isBefore(period.from())) {
            errors.add(new FieldErrorDto("period.to", "Кінець періоду не може бути раніше за початок."));
        } else if (ChronoUnit.DAYS.between(period.from(), period.to()) + 1 > MAX_PERIOD_DAYS) {
            errors.add(new FieldErrorDto("period", "Період — не довше року."));
        }
        if (dsl.scope().studentId() != null && dsl.groupBy() == QueryGroupBy.GROUP) {
            errors.add(new FieldErrorDto("groupBy", "Для одного студента оберіть групування по дисциплінах."));
        }
        if (!errors.isEmpty()) {
            throw new FieldValidationException(errors);
        }
    }
}
