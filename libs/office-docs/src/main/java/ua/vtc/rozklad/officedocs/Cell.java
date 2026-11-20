package ua.vtc.rozklad.officedocs;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * One table cell. The value keeps its type so that XLSX gets real numbers and dates: {@code null} (empty),
 * {@link String}, {@link BigDecimal} (every {@link Number} is converted to it), {@link LocalDate},
 * {@link LocalDateTime} or {@link Boolean}. Bold and fill override the row style for this cell; the comment
 * becomes an Excel cell note (DOCX has no place for it and leaves it out).
 */
public record Cell(Object value, boolean bold, Fill fill, String comment) {

    public Cell {
        value = normalise(value);
        comment = comment == null || comment.isBlank() ? null : Texts.clean(comment).strip();
    }

    /** A plain cell; a {@link Cell} is returned unchanged. */
    public static Cell of(Object value) {
        return value instanceof Cell cell ? cell : new Cell(value, false, null, null);
    }

    public static Cell empty() {
        return new Cell(null, false, null, null);
    }

    public Cell withBold() {
        return new Cell(value, true, fill, comment);
    }

    public Cell withFill(Fill newFill) {
        return new Cell(value, bold, newFill, comment);
    }

    public Cell withComment(String text) {
        return new Cell(value, bold, fill, text);
    }

    public boolean isEmpty() {
        return value == null || value instanceof String text && text.isEmpty();
    }

    private static Object normalise(Object value) {
        return switch (value) {
            case null -> null;
            case Cell cell -> throw new IllegalArgumentException("A cell cannot hold another cell: " + cell);
            case String text -> Texts.clean(text);
            case BigDecimal decimal -> decimal;
            case BigInteger integer -> new BigDecimal(integer);
            case Integer number -> BigDecimal.valueOf(number);
            case Long number -> BigDecimal.valueOf(number);
            case Short number -> BigDecimal.valueOf(number);
            case Byte number -> BigDecimal.valueOf(number);
            case Double number -> finite(number);
            case Float number -> finite(number.doubleValue());
            case LocalDate date -> date;
            case LocalDateTime dateTime -> dateTime;
            case Boolean flag -> flag;
            default -> throw new IllegalArgumentException("Unsupported cell value type " + value.getClass().getName()
                    + " (use String, a number, LocalDate, LocalDateTime or Boolean)");
        };
    }

    private static BigDecimal finite(double number) {
        if (!Double.isFinite(number)) {
            throw new IllegalArgumentException("A cell number must be finite: " + number);
        }
        return BigDecimal.valueOf(number);
    }
}
