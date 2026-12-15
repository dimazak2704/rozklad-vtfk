package ua.vtc.rozklad.core.order.internal.view;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import ua.vtc.rozklad.core.order.OrderDocument;
import ua.vtc.rozklad.core.order.OrderItem;
import ua.vtc.rozklad.core.order.OrderItemContent;
import ua.vtc.rozklad.core.order.OrderSection;

/**
 * Which printed rows a correction changes (a pure function over two versions of an order). Rows are compared by
 * their printed text and change, section by section and counting repeats: a row of the new version without an
 * equal row in the previous one is added, a row of the previous version without an equal row in the new one is
 * removed, and a changed row is both. Row order does not matter (rows are always sorted the same way).
 */
public final class OrderCorrections {

    private OrderCorrections() {
    }

    /** A printed row of one version: its section and text. */
    public record Row(OrderSection section, OrderItemContent content) {

        public Row {
            Objects.requireNonNull(section, "section");
            Objects.requireNonNull(content, "content");
        }

        static Row of(OrderItem item) {
            return new Row(item.getSection(), item.content());
        }
    }

    /** {@code added}: rows only in the new version; {@code removed}: rows only in the previous one. */
    public record Difference(List<Row> added, List<Row> removed) {

        public Difference {
            added = List.copyOf(added);
            removed = List.copyOf(removed);
        }

        public boolean isEmpty() {
            return added.isEmpty() && removed.isEmpty();
        }

        /** Changes behind the added and removed rows (rows of paper orders have none). */
        public Set<UUID> changeIds() {
            return Stream.concat(added.stream(), removed.stream())
                    .map(row -> row.content().changeId())
                    .filter(Objects::nonNull)
                    .collect(Collectors.toSet());
        }
    }

    /** Rows of {@code corrected} that are not in {@code previous} and the other way round. */
    public static Difference between(OrderDocument previous, OrderDocument corrected) {
        return between(rows(previous), rows(corrected));
    }

    static Difference between(List<Row> previous, List<Row> corrected) {
        return new Difference(missingFrom(previous, corrected), missingFrom(corrected, previous));
    }

    /** Rows of {@code rows} that {@code other} does not have (each row of {@code other} matches one row). */
    private static List<Row> missingFrom(List<Row> other, List<Row> rows) {
        Map<Row, Integer> left = new HashMap<>();
        other.forEach(row -> left.merge(row, 1, Integer::sum));
        List<Row> missing = new ArrayList<>();
        for (Row row : rows) {
            Integer count = left.get(row);
            if (count == null || count == 0) {
                missing.add(row);
            } else {
                left.put(row, count - 1);
            }
        }
        return missing;
    }

    private static List<Row> rows(OrderDocument order) {
        return order.getItems().stream().map(Row::of).toList();
    }
}
