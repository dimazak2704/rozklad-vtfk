package ua.vtc.rozklad.core.assist.internal.ask;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

/**
 * A question as a whitelisted query (A-02): what to measure, about whom, over which dates, which rows to keep and
 * how many. {@code GET /api/assist/query} answers with one (possibly incomplete: {@code null} metric or group while
 * the question is unclear); {@code POST /api/assist/query/run} takes one back, edited or not, and runs it after the
 * full validation and the caller's access check. Ids only: names are resolved by core for the caller.
 *
 * @param comparator {@code null} together with {@code threshold}: no filter on the value
 * @param threshold  0..10 000, compared with the row's value
 * @param limit      1..{@value #MAX_LIMIT} rows
 */
public record QueryDsl(
        @NotNull(message = "Оберіть, що порахувати.") QueryMetric metric,
        @NotNull(message = "Оберіть групу.") @Valid Scope scope,
        @NotNull(message = "Оберіть період.") @Valid Period period,
        QueryComparator comparator,
        @DecimalMin(value = "0", message = "Поріг не може бути відʼємним.")
        @DecimalMax(value = "10000", message = "Поріг завеликий.") BigDecimal threshold,
        @NotNull(message = "Оберіть, як групувати рядки.") QueryGroupBy groupBy,
        @NotNull(message = "Оберіть порядок рядків.") QueryOrder order,
        @NotNull(message = "Вкажіть кількість рядків.") @Min(value = 1, message = "Щонайменше один рядок.")
        @Max(value = MAX_LIMIT, message = "Не більше 100 рядків.") Integer limit) {

    public static final int MAX_LIMIT = 100;

    /**
     * Whom the question is about: one group, optionally one discipline and/or one student of it.
     *
     * @param disciplineId {@code null}: every discipline the caller reads in the group
     * @param studentId    {@code null}: every student of the group
     */
    public record Scope(@NotNull(message = "Оберіть групу.") UUID groupId, UUID disciplineId, UUID studentId) {
    }

    /** Inclusive dates; grades are read for the semester that holds {@code to}. */
    public record Period(@NotNull(message = "Вкажіть початок періоду.") LocalDate from,
                         @NotNull(message = "Вкажіть кінець періоду.") LocalDate to) {
    }

    public QueryDsl withPeriod(Period newPeriod) {
        return new QueryDsl(metric, scope, newPeriod, comparator, threshold, groupBy, order, limit);
    }

    /** All required parts are present (a parsed question may still lack the metric or the group). */
    public boolean complete() {
        return metric != null && scope != null && scope.groupId() != null && period != null
                && period.from() != null && period.to() != null && groupBy != null && order != null && limit != null;
    }
}
