package ua.vtc.rozklad.officedocs;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;

/**
 * Cell values as printed text (DOCX and the length estimate of XLSX rows): Ukrainian conventions, a decimal
 * comma, {@code dd.MM.yyyy} dates.
 */
final class CellText {

    static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("dd.MM.yyyy");
    static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm");

    private CellText() {
    }

    static String of(Object value, Integer decimals) {
        return switch (value) {
            case null -> "";
            case String text -> text;
            case BigDecimal number -> number(number, decimals);
            case LocalDate date -> DATE.format(date);
            case LocalDateTime dateTime -> DATE_TIME.format(dateTime);
            case Boolean flag -> flag ? "так" : "ні";
            default -> throw new IllegalArgumentException("Unsupported cell value " + value.getClass().getName());
        };
    }

    /** {@code 4.5} → «4,5»; with decimals the number is rounded half-up to that scale. */
    static String number(BigDecimal number, Integer decimals) {
        BigDecimal scaled = decimals == null
                ? stripped(number)
                : number.setScale(decimals, RoundingMode.HALF_UP);
        return scaled.toPlainString().replace('.', ',');
    }

    private static BigDecimal stripped(BigDecimal number) {
        BigDecimal stripped = number.stripTrailingZeros();
        return stripped.scale() < 0 ? stripped.setScale(0, RoundingMode.UNNECESSARY) : stripped;
    }
}
