package ua.vtc.rozklad.notification.orders;

import static ua.vtc.rozklad.notification.text.Html.b;
import static ua.vtc.rozklad.notification.text.Html.escape;
import static ua.vtc.rozklad.notification.text.Html.s;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPayload.Item;
import ua.vtc.rozklad.notification.text.Html;
import ua.vtc.rozklad.notification.text.Plurals;
import ua.vtc.rozklad.notification.text.Reasons;
import ua.vtc.rozklad.notification.text.UaDates;

/** Compact Telegram HTML for order rows: what changed for a group or a teacher, and the admin summary. */
public final class OrderTexts {

    private static final Locale UK = Locale.forLanguageTag("uk");
    /** Prefix of a row a correction took out of the order. */
    static final String NO_LONGER = "Більше не діє: ";

    private OrderTexts() {
    }

    /** Message to a group chat: only the group's rows; {@code picture}: the whole order follows as an image. */
    public static String forGroup(OrderPayload order, String groupCode, List<Item> rows, boolean picture) {
        StringBuilder text = new StringBuilder()
                .append("📢 ").append(b(groupCode)).append(" · зміни на ")
                .append(escape(UaDates.weekdayDayMonthAccusative(order.date())))
                .append('\n').append(escape(orderLabel(order))).append(parityPart(order))
                .append("\n\n");
        text.append(rows.stream().map(row -> describe(row, false)).collect(Collectors.joining("\n\n")));
        if (picture) {
            text.append("\n\n").append("<i>Повний текст розпорядження — на зображенні.</i>");
        }
        return text.toString();
    }

    /**
     * Message to a group chat about a corrected order: «Виправлено розпорядження №35», then only the group's rows
     * that are new or changed and, struck through, the ones that no longer hold; {@code picture} as in
     * {@link #forGroup}.
     */
    public static String correctionForGroup(OrderPayload order, String groupCode, OrderRows.Corrected rows,
                                            boolean picture) {
        StringBuilder text = new StringBuilder()
                .append("✏️ ").append(b(groupCode)).append(" · ").append(escape(correctedLabel(order)))
                .append("\nЗміни на ").append(escape(UaDates.weekdayDayMonthAccusative(order.date())))
                .append(parityPart(order)).append("\n\n");
        text.append(correctedRows(rows, false));
        if (picture) {
            text.append("\n\n").append("<i>Виправлене розпорядження повністю — на зображенні.</i>");
        }
        return text.toString();
    }

    /** Message to a teacher about a corrected order: only his rows that are new, changed or no longer hold. */
    public static String correctionForTeacher(OrderPayload order, OrderRows.Corrected rows) {
        return "✏️ " + b("Ваші зміни у виправленому розпорядженні" + (order.number() == null ? "" : " №" + order.number()))
                + "\nНа " + escape(UaDates.weekdayDayMonthAccusative(order.date())) + parityPart(order) + "\n\n"
                + correctedRows(rows, true);
    }

    /** Rows of a correction, one plain line each, for the teacher's letter («Більше не діє: …» for removed rows). */
    public static List<String> correctedPlain(OrderRows.Corrected rows) {
        List<String> lines = new ArrayList<>();
        rows.added().forEach(row -> lines.add(plain(row)));
        rows.removed().forEach(row -> lines.add(NO_LONGER + plain(row)));
        return lines;
    }

    private static String correctedRows(OrderRows.Corrected rows, boolean withGroup) {
        List<String> parts = new ArrayList<>();
        rows.added().forEach(row -> parts.add(describe(row, withGroup)));
        rows.removed().forEach(row -> parts.add("🚫 " + escape(NO_LONGER) + s(Html.toPlain(describe(row, withGroup))
                .replaceAll("\\s*\\n\\s*", " "))));
        return String.join("\n\n", parts);
    }

    /** «Виправлено розпорядження №35». */
    static String correctedLabel(OrderPayload order) {
        return "Виправлено розпорядження" + (order.number() == null ? "" : " №" + order.number());
    }

    /** Message to a teacher: the rows where the teacher is involved, with group codes. */
    public static String forTeacher(OrderPayload order, List<Item> rows) {
        StringBuilder text = new StringBuilder()
                .append("📢 ").append(b("Ваші зміни")).append(" на ")
                .append(escape(UaDates.weekdayDayMonthAccusative(order.date())))
                .append('\n').append(escape(orderLabel(order))).append(parityPart(order))
                .append("\n\n");
        text.append(rows.stream().map(row -> describe(row, true)).collect(Collectors.joining("\n\n")));
        return text.toString();
    }

    /** Summary for admin chats. */
    public static String adminSummary(OrderPayload order, int groupChats, int teachers, List<String> withoutTelegram,
                                      boolean picture, boolean beforePublicWindow, String link) {
        String published = order.corrected() ? "Опубліковано виправлене розпорядження №" + order.number()
                : "Опубліковано " + orderLabel(order).toLowerCase(UK);
        StringBuilder text = new StringBuilder()
                .append("📄 ").append(b(published))
                .append('\n').append(escape(UaDates.capitalize(UaDates.weekdayDayMonth(order.date()))))
                .append(' ').append(order.date().getYear()).append(parityPart(order))
                .append("\nЗмін: ").append(order.items().size())
                .append(" · заміна аудиторій: ").append(order.roomChanges().size())
                .append(" · приміток: ").append(order.notes().size())
                .append(order.corrected() ? "\nВиправлено рядків: нових чи змінених " + order.correction().added().size()
                        + ", вилучених " + order.correction().removed().size() : "")
                .append("\nНадіслано: ").append(groupChats).append(' ').append(plural(groupChats, "чату групи",
                        "чатам груп", "чатам груп"))
                .append(", ").append(teachers).append(' ').append(plural(teachers, "викладачу", "викладачам",
                        "викладачам"));
        if (beforePublicWindow) {
            text.append("\nℹ️ Чатам груп не надсилалося: цей день уже в архіві, його бачить лише персонал.");
        }
        if (!withoutTelegram.isEmpty()) {
            text.append("\n⚠️ Без Telegram: ").append(escape(String.join(", ", withoutTelegram)));
        }
        if (!picture) {
            text.append("\n⚠️ Зображення не надсилалося: конвертер PDF недоступний.");
        }
        return text.append(link).toString();
    }

    public static String pictureCaption(OrderPayload order) {
        return escape(orderLabel(order) + (order.corrected() ? " (виправлене)" : "") + " на "
                + UaDates.fullDate(order.date()));
    }

    /** «Розпорядження №35», «Доповнення №36». */
    static String orderLabel(OrderPayload order) {
        String kind = order.kind() == OrderKind.AMENDMENT ? "Доповнення" : "Розпорядження";
        return order.number() == null ? kind : kind + " №" + order.number();
    }

    private static String parityPart(OrderPayload order) {
        return order.parityLabel() == null || order.parityLabel().isBlank()
                ? ""
                : " · " + escape(order.parityLabel().toLowerCase(UK));
    }

    /** One row as one or two lines; {@code withGroup} prefixes the group code (teacher messages). */
    static String describe(Item row, boolean withGroup) {
        String pair = pairTitle(row.pairLabel());
        String head = withGroup && notBlank(row.groupCode()) ? b(row.groupCode() + ", " + pair) : b(pair);
        String from = lesson(row.fromDiscipline(), row.fromTeacher());
        String to = lesson(row.toDiscipline(), row.toTeacher());
        String room = notBlank(row.roomText()) ? ", ауд. " + escape(row.roomText()) : "";
        // коди причин («Відп.», «Зв.зам.») лишаються в документі розпорядження, у чатах — словами
        String reason = notBlank(row.reasonText()) ? " · " + escape(Reasons.inWords(row.reasonText())) : "";
        return switch (row.rowType()) {
            case REPLACEMENT -> "🔁 " + head + ": " + boldLesson(to) + room
                    + (from.isEmpty() ? "" : "\n      замість " + s(from)) + reason;
            case CANCELLATION -> "❌ " + head + ": пари не буде"
                    + (from.isEmpty() ? "" : "\n      " + s(from)) + reason;
            case ADDITIONAL -> "➕ " + head + ": додатково " + boldLesson(to) + room;
            case BLOCK -> "📌 " + head + ": " + boldLesson(from.isEmpty() ? to : from) + room;
            case FINISHED -> to.isEmpty()
                    ? "🏁 " + head + ": пари не буде (вичитано)" + (from.isEmpty() ? "" : "\n      " + s(from))
                    : "🔁 " + head + ": " + boldLesson(to) + room
                            + (from.isEmpty() ? "" : "\n      замість " + s(from)) + " · вичитано";
            case AS_SCHEDULED -> "↩️ " + head + ": за розкладом" + (to.isEmpty() ? "" : " — " + boldLesson(to)) + room;
            // викладачеві — що змінилося саме для нього; групі рядок стоїть під «зміни на …»
            case ROOM_CHANGE -> "🚪 " + head + (withGroup ? ": нова аудиторія " : ": аудиторія ")
                    + b(nullToEmpty(row.roomText()))
                    + (from.isEmpty() ? "" : " (" + escape(from) + ")");
            case MERGE_SUBGROUPS -> "👥 " + head + ": обидві підгрупи разом — " + boldLesson(to) + room
                    + (from.isEmpty() ? "" : "\n      замість " + s(from)) + reason;
        };
    }

    /**
     * One row of a teacher's order letter as plain text (the same wording, without Telegram markup). A lesson the chat
     * shows struck through on a line of its own follows a dash: «пари не буде — НДКС · Непийвода».
     */
    public static String plain(Item row) {
        return Html.toPlain(describe(row, true).replaceAll("\\n\\s*<s>", " — <s>")).replaceAll("\\s*\\n\\s*", " ");
    }

    /** «2» → «2 пара», «1-4» → «1–4 пари». */
    static String pairTitle(String label) {
        if (!notBlank(label)) {
            return "пара";
        }
        String trimmed = label.strip();
        boolean several = trimmed.contains("-") || trimmed.contains(",") || trimmed.contains("–");
        return trimmed.replace('-', '–') + (several ? " пари" : " пара");
    }

    private static String lesson(String discipline, String teacher) {
        List<String> parts = new ArrayList<>(2);
        if (notBlank(discipline)) {
            parts.add(discipline.strip());
        }
        if (notBlank(teacher)) {
            parts.add(teacher.strip());
        }
        return String.join(" · ", parts);
    }

    private static String boldLesson(String lesson) {
        return lesson.isEmpty() ? "" : b(lesson);
    }

    private static String plural(int count, String one, String few, String many) {
        return Plurals.of(count, one, few, many);
    }

    private static boolean notBlank(String text) {
        return text != null && !text.isBlank();
    }

    private static String nullToEmpty(String text) {
        return text == null ? "" : text;
    }
}
