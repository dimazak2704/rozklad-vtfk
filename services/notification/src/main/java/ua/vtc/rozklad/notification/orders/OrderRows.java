package ua.vtc.rozklad.notification.orders;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.function.UnaryOperator;
import java.util.stream.Stream;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPayload.Item;

/**
 * Picks the rows of an order that concern one group or one teacher. Rows carry text snapshots
 * (no ids), so teachers are matched by name: same surname and compatible initials — «Поліщук Л.»
 * and «Поліщук М.» are different people (DOMAIN §10), «Непийвода» matches «Непийвода М.В.».
 */
public final class OrderRows {

    private static final Locale UK = Locale.forLanguageTag("uk");

    private OrderRows() {
    }

    /** Changes and room changes of one group. */
    public static List<Item> forGroup(OrderPayload order, String groupCode) {
        return ofGroup(Stream.concat(order.items().stream(), order.roomChanges().stream()), groupCode);
    }

    /** Rows where the teacher is the replaced or the replacing one, or whose lesson moves to another room. */
    public static List<Item> forTeacher(OrderPayload order, String teacherName) {
        return ofTeacher(Stream.concat(order.items().stream(), order.roomChanges().stream()), teacherName);
    }

    /**
     * The rows of a corrected order that concern one group or one teacher: what is new or changed and what no
     * longer holds. Only these are told, the rest of the order is as it was.
     */
    public record Corrected(List<Item> added, List<Item> removed) {

        public Corrected {
            added = List.copyOf(added);
            removed = List.copyOf(removed);
        }

        public boolean isEmpty() {
            return added.isEmpty() && removed.isEmpty();
        }
    }

    /** {@link Corrected} rows of one group; empty when the order is not a correction. */
    public static Corrected correctedForGroup(OrderPayload order, String groupCode) {
        if (!order.corrected()) {
            return new Corrected(List.of(), List.of());
        }
        return new Corrected(ofGroup(order.correction().added().stream(), groupCode),
                ofGroup(order.correction().removed().stream(), groupCode));
    }

    /** {@link Corrected} rows of one teacher; empty when the order is not a correction. */
    public static Corrected correctedForTeacher(OrderPayload order, String teacherName) {
        if (!order.corrected()) {
            return new Corrected(List.of(), List.of());
        }
        return new Corrected(ofTeacher(order.correction().added().stream(), teacherName),
                ofTeacher(order.correction().removed().stream(), teacherName));
    }

    /**
     * What one group or one teacher hears of an event: {@code added} are the rows to tell, {@code removed} the ones
     * that no longer hold; {@code correction}: told as «Виправлено розпорядження».
     */
    record News(List<Item> added, List<Item> removed, boolean correction) {

        News {
            added = List.copyOf(added);
            removed = List.copyOf(removed);
        }

        boolean isEmpty() {
            return added.isEmpty() && removed.isEmpty();
        }

        Corrected rows() {
            return new Corrected(added, removed);
        }
    }

    /**
     * What a group hears of {@code order}; {@code current} is the stored order: {@code order} itself, or a newer
     * revision when {@code order} came late.
     */
    static News newsForGroup(OrderPayload order, OrderPayload current, String groupCode) {
        return order == current
                ? news(order, forGroup(order, groupCode), correctedForGroup(order, groupCode))
                : lateNews(order, current, rows -> ofGroup(rows.stream(), groupCode));
    }

    /** As {@link #newsForGroup}, for a teacher. */
    static News newsForTeacher(OrderPayload order, OrderPayload current, String teacherName) {
        return order == current
                ? news(order, forTeacher(order, teacherName), correctedForTeacher(order, teacherName))
                : lateNews(order, current, rows -> ofTeacher(rows.stream(), teacherName));
    }

    private static News news(OrderPayload order, List<Item> rows, Corrected corrected) {
        return order.corrected() ? new News(corrected.added(), corrected.removed(), true)
                : new News(rows, List.of(), false);
    }

    /**
     * A late revision is told by the rows of the current order, never by its own outdated ones, and nobody hears
     * twice what the current correction already told him:
     * <ul>
     *   <li>a late first publication — all his rows of the current order, nothing when that correction named them
     *       all;</li>
     *   <li>a late correction — its rows that still stand and its removed rows that are still gone. The rest was
     *       changed again, and the later correction tells it.</li>
     * </ul>
     */
    private static News lateNews(OrderPayload order, OrderPayload current, UnaryOperator<List<Item>> mine) {
        List<Item> now = mine.apply(all(current));
        List<Item> told = current.corrected() ? current.correction().added() : List.of();
        List<Item> toldGone = current.corrected() ? current.correction().removed() : List.of();
        if (!order.corrected()) {
            boolean allTold = now.stream().allMatch(row -> contains(told, row));
            return new News(allTold ? List.of() : now, List.of(), false);
        }
        return new News(
                mine.apply(order.correction().added()).stream()
                        .filter(row -> contains(now, row) && !contains(told, row)).toList(),
                mine.apply(order.correction().removed()).stream()
                        .filter(row -> !contains(now, row) && !contains(toldGone, row)).toList(), true);
    }

    private static List<Item> all(OrderPayload order) {
        return Stream.concat(order.items().stream(), order.roomChanges().stream()).toList();
    }

    /** The same printed row; ids differ between revisions. */
    private static boolean contains(List<Item> rows, Item row) {
        return rows.stream().anyMatch(other -> printed(other).equals(printed(row)));
    }

    private static Item printed(Item row) {
        return new Item(null, row.groupCode(), row.pairLabel(), row.rowType(), row.fromDiscipline(), row.fromTeacher(),
                row.reasonText(), row.toDiscipline(), row.toTeacher(), row.roomText(), null);
    }

    private static List<Item> ofGroup(Stream<Item> rows, String groupCode) {
        String code = normalizeGroup(groupCode);
        return rows.filter(item -> code.equals(normalizeGroup(item.groupCode()))).toList();
    }

    private static List<Item> ofTeacher(Stream<Item> rows, String teacherName) {
        Name teacher = Name.parse(teacherName);
        if (teacher == null) {
            return List.of();
        }
        return rows.filter(item -> mentions(item.fromTeacher(), teacher) || mentions(item.toTeacher(), teacher)
                        || mentions(item.lessonTeacher(), teacher))
                .toList();
    }

    static boolean mentions(String cell, Name teacher) {
        if (cell == null || cell.isBlank()) {
            return false;
        }
        return Arrays.stream(cell.split("[/\\n]"))
                .map(Name::parse)
                .anyMatch(name -> name != null && name.sameAs(teacher));
    }

    static String normalizeGroup(String code) {
        return code == null ? "" : code.replaceAll("\\s+", "").toUpperCase(UK);
    }

    /** Surname plus initials, e.g. «Крисак Л. (п.)» → (крисак, л). */
    record Name(String surname, String initials) {

        static Name parse(String text) {
            if (text == null) {
                return null;
            }
            String cleaned = text.toLowerCase(UK)
                    .replaceAll("\\(п\\.?\\)", " ")
                    .replace('’', '\'')
                    .replace('ʼ', '\'')
                    .replace('.', ' ')
                    .strip();
            if (cleaned.isEmpty()) {
                return null;
            }
            List<String> tokens = new ArrayList<>(Arrays.asList(cleaned.split("\\s+")));
            String surname = tokens.removeFirst();
            return new Name(surname, String.join("", tokens));
        }

        boolean sameAs(Name other) {
            if (!surname.equals(other.surname)) {
                return false;
            }
            if (initials.isEmpty() || other.initials.isEmpty()) {
                return true;
            }
            return initials.startsWith(other.initials) || other.initials.startsWith(initials);
        }
    }
}
