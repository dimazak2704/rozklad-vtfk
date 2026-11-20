package ua.vtc.rozklad.officedocs;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * «Label: value» lines under the title: group, specialty, semester, curator. Written as bold labels with plain
 * values (DOCX paragraphs; XLSX label in the first column, value merged over the rest).
 */
public record KeyValueHeader(List<Entry> entries) implements Block {

    public KeyValueHeader {
        Objects.requireNonNull(entries, "entries");
        if (entries.isEmpty()) {
            throw new IllegalArgumentException("A key-value header needs at least one entry");
        }
        entries = List.copyOf(entries);
    }

    /** Entries in the map's iteration order (use a {@link LinkedHashMap}). */
    public static KeyValueHeader of(Map<String, String> values) {
        return new KeyValueHeader(values.entrySet().stream().map(e -> new Entry(e.getKey(), e.getValue())).toList());
    }

    public static KeyValueHeader of(String label, String value) {
        return new KeyValueHeader(List.of(new Entry(label, value)));
    }

    /** One line; an empty value prints the label alone. */
    public record Entry(String label, String value) {

        public Entry {
            label = Texts.required(label, "A header label");
            value = Texts.optional(value);
        }
    }
}
