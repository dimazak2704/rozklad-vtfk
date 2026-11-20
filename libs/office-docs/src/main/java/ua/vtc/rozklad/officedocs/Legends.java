package ua.vtc.rozklad.officedocs;

import java.util.List;

/** The legend as a two-column table, written the same way as any other table by both writers. */
final class Legends {

    static final String SYMBOL_HEADER = "Позначення";
    static final String MEANING_HEADER = "Значення";

    private Legends() {
    }

    static Table table(List<LegendEntry> legend) {
        Table.Builder table = Table.builder()
                .column(Column.text(SYMBOL_HEADER, 30).aligned(Align.CENTER))
                .column(Column.text(MEANING_HEADER, 110));
        for (LegendEntry entry : legend) {
            Cell symbol = Cell.of(entry.symbol());
            table.row(Row.of(entry.fill() == null ? symbol : symbol.withFill(entry.fill()), entry.meaning()));
        }
        return table.build();
    }
}
