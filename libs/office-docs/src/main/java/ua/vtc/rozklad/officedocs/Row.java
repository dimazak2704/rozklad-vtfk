package ua.vtc.rozklad.officedocs;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Objects;

/** A table row: its cells and its style. A {@link RowStyle#SECTION} row has exactly one cell spanning the table. */
public record Row(List<Cell> cells, RowStyle style) {

    public Row {
        Objects.requireNonNull(cells, "cells");
        Objects.requireNonNull(style, "style");
        List<Cell> copy = new ArrayList<>(cells.size());
        for (Cell cell : cells) {
            copy.add(cell == null ? Cell.empty() : cell);
        }
        cells = Collections.unmodifiableList(copy);
        if (style == RowStyle.SECTION && cells.size() != 1) {
            throw new IllegalArgumentException("A section row has exactly one cell, got " + cells.size());
        }
    }

    /** A normal row; each value is a plain value or a {@link Cell}. */
    public static Row of(Object... values) {
        return styled(RowStyle.NORMAL, values);
    }

    /** A row of the given style; each value is a plain value or a {@link Cell}. */
    public static Row styled(RowStyle style, Object... values) {
        Objects.requireNonNull(values, "values");
        List<Cell> cells = new ArrayList<>(values.length);
        for (Object value : values) {
            cells.add(Cell.of(value));
        }
        return new Row(cells, style);
    }

    /** A heading row inside the table, spanning all columns. */
    public static Row section(String text) {
        return new Row(List.of(Cell.of(Texts.required(text, "A section row text"))), RowStyle.SECTION);
    }

    public boolean isSection() {
        return style == RowStyle.SECTION;
    }
}
