package ua.vtc.rozklad.core.journal;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * How the rating turns a grade of another scale into five points (OWNER-FEEDBACK D-F1): a college setting, not
 * code. Each scale other than {@link GradeScale#FIVE} has bands {@code from..to → value} that cover the whole scale
 * in order without gaps, with values on the five-point scale that never fall as the grade grows.
 *
 * @param twelve  bands of {@link GradeScale#TWELVE} (default 1–3 → 2, 4–6 → 3, 7–9 → 4, 10–12 → 5)
 * @param hundred bands of {@link GradeScale#HUNDRED} (default 0–59 → 2, 60–74 → 3, 75–89 → 4, 90–100 → 5)
 */
public record RatingConversion(List<Band> twelve, List<Band> hundred) {

    public static final RatingConversion DEFAULT = new RatingConversion(
            List.of(new Band(1, 3, 2), new Band(4, 6, 3), new Band(7, 9, 4), new Band(10, 12, 5)),
            List.of(new Band(0, 59, 2), new Band(60, 74, 3), new Band(75, 89, 4), new Band(90, 100, 5)));

    public RatingConversion {
        twelve = List.copyOf(twelve);
        hundred = List.copyOf(hundred);
    }

    /** The bands of the scale; empty for {@link GradeScale#FIVE} (no conversion). */
    public List<Band> bands(GradeScale scale) {
        return switch (scale) {
            case FIVE -> List.of();
            case TWELVE -> twelve;
            case HUNDRED -> hundred;
        };
    }

    /**
     * A grade of {@code scale} on the five-point scale.
     *
     * @throws IllegalArgumentException for a grade outside the scale
     */
    public int toFivePoint(GradeScale scale, int grade) {
        Objects.requireNonNull(scale, "scale");
        if (!scale.contains(grade)) {
            throw new IllegalArgumentException("grade " + grade + " is outside " + scale);
        }
        if (scale == GradeScale.FIVE) {
            return grade;
        }
        return bands(scale).stream().filter(band -> grade >= band.from() && grade <= band.to())
                .findFirst().orElseThrow().value();
    }

    /**
     * A value of {@code scale} between whole grades (an average) on the five-point scale: the band whose
     * {@code [from, next from)} holds it (9.5 of TWELVE is in 7..9 → 4, since 10–12 starts at 10). Values below the
     * scale take the first band, above it the last. FIVE values come back unchanged.
     */
    public BigDecimal toFivePoint(GradeScale scale, BigDecimal value) {
        Objects.requireNonNull(scale, "scale");
        Objects.requireNonNull(value, "value");
        if (scale == GradeScale.FIVE) {
            return value;
        }
        List<Band> bands = bands(scale);
        Band found = bands.getFirst();
        for (Band band : bands) {
            if (value.compareTo(BigDecimal.valueOf(band.from())) >= 0) {
                found = band;
            }
        }
        return BigDecimal.valueOf(found.value());
    }

    /** Why the table is not usable, as Ukrainian messages (empty: valid). */
    public List<String> problems() {
        List<String> problems = new ArrayList<>();
        check(GradeScale.TWELVE, twelve, "12-бальної", problems);
        check(GradeScale.HUNDRED, hundred, "100-бальної", problems);
        return problems;
    }

    private static void check(GradeScale scale, List<Band> bands, String name, List<String> problems) {
        if (bands.isEmpty()) {
            problems.add("Таблиця %s шкали порожня.".formatted(name));
            return;
        }
        int expected = scale.min();
        int lastValue = GradeScale.FIVE.min();
        for (Band band : bands) {
            if (band == null) {
                problems.add("Таблиця %s шкали має порожній рядок.".formatted(name));
                return;
            }
            if (band.from() != expected || band.to() < band.from()) {
                problems.add("Рядки %s шкали мають іти підряд від %d до %d без пропусків."
                        .formatted(name, scale.min(), scale.max()));
                return;
            }
            if (!GradeScale.FIVE.contains(band.value()) || band.value() < lastValue) {
                problems.add("Значення %s шкали — від 1 до 5 і не меншають зі зростанням оцінки.".formatted(name));
                return;
            }
            lastValue = band.value();
            expected = band.to() + 1;
        }
        if (expected != scale.max() + 1) {
            problems.add("Рядки %s шкали мають іти підряд від %d до %d без пропусків."
                    .formatted(name, scale.min(), scale.max()));
        }
    }

    /** Grades {@code from..to} (inclusive) count as {@code value} points of five. */
    public record Band(int from, int to, int value) {
    }
}
