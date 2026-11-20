package ua.vtc.rozklad.officedocs;

import java.util.Objects;

/**
 * A table column: header text, width in millimetres (the DOCX grid width and the XLSX column width), alignment
 * and, for numbers, a fixed count of decimals ({@code null} prints a number as it is, without trailing zeros).
 */
public record Column(String header, double widthMm, Align align, Integer decimals) {

    private static final double MAX_WIDTH_MM = 400;
    private static final int MAX_DECIMALS = 6;

    public Column {
        header = Texts.optional(header);
        if (!(widthMm > 0 && widthMm <= MAX_WIDTH_MM)) {
            throw new IllegalArgumentException("A column width must be in (0, " + MAX_WIDTH_MM + "] mm: " + widthMm);
        }
        Objects.requireNonNull(align, "align");
        if (decimals != null && (decimals < 0 || decimals > MAX_DECIMALS)) {
            throw new IllegalArgumentException("Decimals must be 0.." + MAX_DECIMALS + ": " + decimals);
        }
    }

    /** Text, left-aligned. */
    public static Column text(String header, double widthMm) {
        return new Column(header, widthMm, Align.LEFT, null);
    }

    /** Whole numbers or numbers printed as they are; centred. */
    public static Column number(String header, double widthMm) {
        return new Column(header, widthMm, Align.CENTER, null);
    }

    /** Numbers with a fixed count of decimals; centred. */
    public static Column decimal(String header, double widthMm, int decimals) {
        return new Column(header, widthMm, Align.CENTER, decimals);
    }

    /** Dates; centred. */
    public static Column date(String header, double widthMm) {
        return new Column(header, widthMm, Align.CENTER, null);
    }

    public Column aligned(Align newAlign) {
        return new Column(header, widthMm, newAlign, decimals);
    }
}
