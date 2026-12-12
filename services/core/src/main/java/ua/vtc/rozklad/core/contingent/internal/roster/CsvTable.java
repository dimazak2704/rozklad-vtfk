package ua.vtc.rozklad.core.contingent.internal.roster;

import java.util.ArrayList;
import java.util.List;

/**
 * RFC 4180 CSV as Excel writes it: quoted cells with {@code ""} for a quote and line breaks inside quotes; the
 * delimiter is guessed ({@code ;} on Ukrainian Windows, {@code ,} elsewhere, tab from Sheets).
 */
final class CsvTable {

    private static final char[] CANDIDATES = {';', ',', '\t'};
    private static final int PROBE_LINES = 20;

    private CsvTable() {
    }

    /** The candidate found in most of the first lines (outside quotes); {@code ;} on a tie or without any. */
    static char delimiter(String text) {
        int[] score = new int[CANDIDATES.length];
        int lines = 0;
        int[] counts = new int[CANDIDATES.length];
        boolean quoted = false;
        for (int i = 0; i < text.length() && lines < PROBE_LINES; i++) {
            char c = text.charAt(i);
            if (c == '"') {
                quoted = !quoted;
            } else if (!quoted && (c == '\n' || c == '\r')) {
                if (c == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') {
                    i++;
                }
                lines++;
                for (int k = 0; k < counts.length; k++) {
                    if (counts[k] > 0) {
                        score[k]++;
                    }
                    counts[k] = 0;
                }
            } else if (!quoted) {
                for (int k = 0; k < CANDIDATES.length; k++) {
                    if (c == CANDIDATES[k]) {
                        counts[k]++;
                    }
                }
            }
        }
        for (int k = 0; k < counts.length; k++) {
            if (counts[k] > 0) {
                score[k]++;
            }
        }
        int best = 0;
        for (int k = 1; k < CANDIDATES.length; k++) {
            if (score[k] > score[best]) {
                best = k;
            }
        }
        return CANDIDATES[best];
    }

    /** Rows of raw cells (not trimmed); at most {@code maxRows} rows and {@code maxColumns} cells per row. */
    static List<List<String>> parse(String text, char delimiter, int maxRows, int maxColumns) {
        List<List<String>> rows = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder cell = new StringBuilder();
        boolean quoted = false;
        int i = 0;
        while (i < text.length() && rows.size() < maxRows) {
            char c = text.charAt(i);
            if (quoted) {
                if (c == '"') {
                    if (i + 1 < text.length() && text.charAt(i + 1) == '"') {
                        cell.append('"');
                        i++;
                    } else {
                        quoted = false;
                    }
                } else {
                    cell.append(c);
                }
            } else if (c == '"' && cell.isEmpty()) {
                quoted = true;
            } else if (c == delimiter) {
                add(row, cell, maxColumns);
            } else if (c == '\n' || c == '\r') {
                if (c == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') {
                    i++;
                }
                add(row, cell, maxColumns);
                rows.add(row);
                row = new ArrayList<>();
            } else {
                cell.append(c);
            }
            i++;
        }
        if (rows.size() < maxRows && (!cell.isEmpty() || !row.isEmpty())) {
            add(row, cell, maxColumns);
            rows.add(row);
        }
        return rows;
    }

    private static void add(List<String> row, StringBuilder cell, int maxColumns) {
        if (row.size() < maxColumns) {
            row.add(cell.toString());
        }
        cell.setLength(0);
    }
}
