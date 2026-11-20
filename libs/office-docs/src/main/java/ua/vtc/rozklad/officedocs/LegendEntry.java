package ua.vtc.rozklad.officedocs;

/**
 * One line of the legend («н — відсутність», a yellow fill — «оцінку змінено»). XLSX writes the legend as its own
 * sheet; DOCX as a short list after the last section. The fill is optional.
 */
public record LegendEntry(String symbol, String meaning, Fill fill) {

    public LegendEntry {
        symbol = Texts.optional(symbol);
        meaning = Texts.required(meaning, "A legend meaning");
        if (symbol.isEmpty() && fill == null) {
            throw new IllegalArgumentException("A legend entry needs a symbol or a fill");
        }
    }

    public static LegendEntry symbol(String symbol, String meaning) {
        return new LegendEntry(symbol, meaning, null);
    }

    public static LegendEntry fill(Fill fill, String meaning) {
        return new LegendEntry("", meaning, fill);
    }
}
