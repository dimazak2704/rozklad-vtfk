package ua.vtc.rozklad.core.assist.internal.ask;

import java.math.BigDecimal;

/** How a row's value is compared with the threshold of a question («більше 20 год»). */
public enum QueryComparator {

    GT("більше"),
    GTE("не менше"),
    LT("менше"),
    LTE("не більше"),
    EQ("рівно");

    private final String label;

    QueryComparator(String label) {
        this.label = label;
    }

    /** Ukrainian chip label without the number («більше»). */
    public String label() {
        return label;
    }

    public boolean test(BigDecimal value, BigDecimal threshold) {
        int compared = value.compareTo(threshold);
        return switch (this) {
            case GT -> compared > 0;
            case GTE -> compared >= 0;
            case LT -> compared < 0;
            case LTE -> compared <= 0;
            case EQ -> compared == 0;
        };
    }

    /** {@code true} for «менше» and «не більше»: such questions list the smallest values first by default. */
    public boolean upperBound() {
        return this == LT || this == LTE;
    }
}
